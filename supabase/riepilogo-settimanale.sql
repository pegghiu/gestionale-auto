-- ============================================================
-- RIEPILOGO SETTIMANALE (Paghera Auto) — 27/12/2026. Rieseguibile senza danni.
--  • Sabato alle 10:00 ogni dipendente riceve sul telefono il proprio riepilogo (notifica web push,
--    funzione edge promemoria-ore v2, elenco da _push_settimanale()).
--  • Il riepilogo generale per la direzione è il testo di _riepilogo_generale_testo(dal, al):
--    lo legge l'attività programmata di Claude del sabato mattina (connettore Supabase) e lo spedisce per mail.
--  Settimana = dal lunedì al giorno della lettura. Ore SEGNATE: per lo stagista sono le ore intere, non il 30%.
-- ============================================================

-- ore segnate per persona e per giorno: veicoli (rapportini attivi), varie e ferie (maschera)
create or replace function public._ore_periodo(p_dal date, p_al date)
returns table(operatore text, giorno date, veicoli numeric, varie numeric, ferie numeric)
language sql security definer set search_path = public, extensions as $$
  select u.n, u.g, round(sum(u.v), 2), round(sum(u.va), 2), round(sum(u.f), 2) from (
    select e ->> 'operatore' n, g.data g,
           (e ->> 'ore')::numeric / case when e ->> 'operatore' = 'Stagista' then 0.3 else 1 end v, 0::numeric va, 0::numeric f
      from rapportini_giornalieri g, jsonb_array_elements(g.ore) e
     where g.stato_sync = 'attivo' and g.data between p_dal and p_al
    union all
    select e ->> 'operatore', (i.created_at at time zone 'Europe/Rome')::date, 0,
           case when i.tipo = 'varie' then (e ->> 'ore')::numeric else 0 end,
           case when i.tipo = 'ferie' then (e ->> 'ore')::numeric else 0 end
      from int_inserimenti i, jsonb_array_elements(i.ore) e
     where i.tipo in ('ferie', 'varie') and i.annullato_at is null
       and (i.created_at at time zone 'Europe/Rome')::date between p_dal and p_al
  ) u where coalesce(u.n, '') <> '' group by u.n, u.g;
$$;
revoke all on function public._ore_periodo(date, date) from public, anon, authenticated;

-- riepilogo personale: giorni, totali, ore in più attribuite (schede confermate nel periodo)
create or replace function public._riepilogo_persona(p_nome text, p_dal date, p_al date) returns jsonb
language sql security definer set search_path = public, extensions as $$
  select jsonb_build_object('dal', p_dal, 'al', p_al,
    'giorni', (select coalesce(jsonb_agg(jsonb_build_object('data', o.giorno, 'veicoli', o.veicoli, 'varie', o.varie, 'ferie', o.ferie) order by o.giorno), '[]'::jsonb)
                 from _ore_periodo(p_dal, p_al) o where o.operatore = p_nome),
    'veicoli', (select coalesce(sum(o.veicoli), 0) from _ore_periodo(p_dal, p_al) o where o.operatore = p_nome),
    'varie', (select coalesce(sum(o.varie), 0) from _ore_periodo(p_dal, p_al) o where o.operatore = p_nome),
    'ferie', (select coalesce(sum(o.ferie), 0) from _ore_periodo(p_dal, p_al) o where o.operatore = p_nome),
    'differenze', (select coalesce(jsonb_agg(jsonb_build_object('numero', s.numero, 'targa', s.targa, 'ore', (e ->> 'ore')::numeric,
                            'quota', (e ->> 'quota')::numeric, 'motivo', c.motivo) order by c.confermato_at), '[]'::jsonb)
                     from ore_conferme c join rapportini s on s.id = c.scheda_id, jsonb_array_elements(c.persone) e
                    where c.differenza > 0 and e ->> 'operatore' = p_nome and coalesce((e ->> 'quota')::numeric, 0) > 0
                      and (c.confermato_at at time zone 'Europe/Rome')::date between p_dal and p_al))
    || jsonb_build_object(
    'attese', (select m.attese from _ore_mancanti(p_nome, p_dal, p_al) m),
    'mancanti', (select m.mancanti from _ore_mancanti(p_nome, p_dal, p_al) m));
$$;
revoke all on function public._riepilogo_persona(text, date, date) from public, anon, authenticated;

-- la maschera mostra "La mia settimana" (dal lunedì a oggi)
create or replace function public.int_settimana(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori; v_oggi date := (now() at time zone 'Europe/Rome')::date;
begin
  o := _op_da_token(p_token);
  return _riepilogo_persona(o.nome, date_trunc('week', v_oggi)::date, v_oggi);
end $$;
grant execute on function public.int_settimana(uuid) to anon, authenticated;

-- chi avvisare il sabato alle 10:00 (entro le 10:30, una volta sola): chi ha un telefono iscritto
create or replace function public._push_settimanale() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_ora time := (now() at time zone 'Europe/Rome')::time; v_oggi date := (now() at time zone 'Europe/Rome')::date;
  v_dal date := date_trunc('week', (now() at time zone 'Europe/Rome')::date)::date; r jsonb;
begin
  if extract(isodow from v_oggi) <> 6 or v_ora < time '10:00' or v_ora >= time '10:30' then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('operatore', o.nome, 'riepilogo', _riepilogo_persona(o.nome, v_dal, v_oggi),
           'iscrizioni', (select jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'keys', jsonb_build_object('p256dh', p.p256dh, 'auth', p.auth)))
                            from push_iscrizioni p where p.operatore = o.nome))), '[]'::jsonb) into r
    from operatori o
   where o.attivo and exists (select 1 from push_iscrizioni p where p.operatore = o.nome)
     and not exists (select 1 from push_inviati x where x.operatore = 'settimana:' || o.nome and x.giorno = v_oggi);
  return r;
end $$;
revoke all on function public._push_settimanale() from public, anon, authenticated;
grant execute on function public._push_settimanale() to service_role;

-- ---------- riepilogo generale in testo, per la mail alla direzione ----------
create or replace function public._hh(n numeric) returns text language sql immutable as $$
  select regexp_replace(replace(to_char(round(coalesce(n, 0), 2), 'FM999990D00'), '.', ','), ',?0+$', '');
$$;

create or replace function public._riepilogo_generale_testo(p_dal date, p_al date) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  t text; x record; n int := 0;
  h text;
begin
  t := 'RIEPILOGO SETTIMANALE OFFICINA — dal ' || to_char(p_dal, 'DD/MM') || ' al ' || to_char(p_al, 'DD/MM/YYYY') || E'\n\n';
  t := t || E'ORE SEGNATE PER PERSONA (veicoli + varie + ferie = totale)\n';
  for x in select o.operatore, sum(o.veicoli) v, sum(o.varie) va, sum(o.ferie) fe,
                  coalesce((select sum((e ->> 'quota')::numeric) from ore_conferme c, jsonb_array_elements(c.persone) e
                             where c.differenza > 0 and e ->> 'operatore' = o.operatore
                               and (c.confermato_at at time zone 'Europe/Rome')::date between p_dal and p_al), 0) ecc
             from _ore_periodo(p_dal, p_al) o group by o.operatore order by o.operatore loop
    n := n + 1;
    t := t || '- ' || x.operatore || ': ' || _hh(x.v) || ' + ' || _hh(x.va) || ' + ' || _hh(x.fe)
           || ' = ' || _hh(x.v + x.va + x.fe) || ' h'
           || case when x.ecc > 0 then ' — ' || _hh(x.ecc) || ' h in più rispetto al fatturato' else '' end || E'\n';
  end loop;
  if n = 0 then t := t || E'- Nessuna ora segnata nella settimana.\n'; end if;

  t := t || E'\nORE GIORNO PER GIORNO (lun-ven, tutte le voci)\n'; n := 0;
  for x in select p.operatore,
                  string_agg(to_char(d::date, 'DD/MM') || ' ' || _hh(coalesce((select q.veicoli + q.varie + q.ferie from _ore_periodo(p_dal, p_al) q
                               where q.operatore = p.operatore and q.giorno = d::date), 0)), ' · ' order by d) giorni
             from (select distinct operatore from _ore_periodo(p_dal, p_al)) p
            cross join generate_series(p_dal, least(p_al, p_dal + 4), interval '1 day') d
            group by p.operatore order by p.operatore loop
    n := n + 1; t := t || '- ' || x.operatore || ': ' || x.giorni || E'\n';
  end loop;
  if n = 0 then t := t || E'- Nessuna ora segnata.\n'; end if;
  select string_agg(o.nome, ', ' order by o.nome) into h from operatori o
   where o.attivo and exists (select 1 from _ore_periodo(p_dal - 28, p_dal - 1) q where q.operatore = o.nome)
     and not exists (select 1 from _ore_periodo(p_dal, p_al) q where q.operatore = o.nome);
  if h is not null then t := t || 'Nessuna ora in settimana: ' || h || E'.\n'; end if;

  t := t || E'\nORE CHE MANCANO ALL''APPELLO (ore attese nei giorni lavorativi lun-ven, tolti festivi e ferie)\n'; n := 0;
  for x in select o.nome, m.attese, m.ferie, m.segnate, m.mancanti
             from operatori o cross join lateral _ore_mancanti(o.nome, p_dal, p_al) m
            where o.attivo and m.mancanti > 0 and exists (select 1 from _ore_periodo(p_dal - 28, p_al) q where q.operatore = o.nome)
            order by o.nome loop
    n := n + 1; t := t || '- ' || x.nome || ': mancano ' || _hh(x.mancanti) || ' h (attese ' || _hh(x.attese)
           || case when x.ferie > 0 then ', ferie ' || _hh(x.ferie) else '' end || ', segnate ' || _hh(x.segnate) || E')\n';
  end loop;
  if n = 0 then t := t || E'- Nessuna: tutte le ore attese sono coperte.\n'; end if;

  t := t || E'\nORE SEGNATE IN PIÙ RISPETTO ALLE FATTURATE (schede confermate nella settimana)\n'; n := 0;
  for x in select s.numero, s.targa, c.segnate, c.fatturate, c.differenza, c.motivo,
                  (select string_agg((e ->> 'operatore') || ' ' || _hh((e ->> 'quota')::numeric) || ' h', ', ')
                     from jsonb_array_elements(c.persone) e where coalesce((e ->> 'quota')::numeric, 0) > 0) chi
             from ore_conferme c join rapportini s on s.id = c.scheda_id
            where c.differenza > 0 and (c.confermato_at at time zone 'Europe/Rome')::date between p_dal and p_al order by c.confermato_at loop
    n := n + 1;
    t := t || '- Scheda ' || x.numero || ' ' || coalesce(x.targa, '') || ': segnate ' || _hh(x.segnate) || ', fatturate ' || _hh(x.fatturate)
           || ', in più ' || _hh(x.differenza) || ' h (' || coalesce(x.chi, '') || '). Motivo: ' || coalesce(nullif(x.motivo, ''), 'non indicato') || E'\n';
  end loop;
  if n = 0 then t := t || E'- Nessuna.\n'; end if;

  t := t || E'\nVOCI VARIE DA GIUSTIFICARE\n'; n := 0;
  for x in select (i.created_at at time zone 'Europe/Rome')::date g, e ->> 'operatore' chi, (e ->> 'ore')::numeric ore, coalesce(i.note, '') motivo
             from int_inserimenti i, jsonb_array_elements(i.ore) e
            where i.tipo = 'varie' and i.annullato_at is null and (i.created_at at time zone 'Europe/Rome')::date between p_dal and p_al order by i.created_at loop
    n := n + 1; t := t || '- ' || to_char(x.g, 'DD/MM') || ' ' || x.chi || ' ' || _hh(x.ore) || ' h: ' || x.motivo || E'\n';
  end loop;
  if n = 0 then t := t || E'- Nessuna.\n'; end if;

  select count(*) n1, count(distinct g.scheda_id) n2 into x from rapportini_giornalieri g where g.stato_sync = 'attivo' and g.data between p_dal and p_al;
  t := t || E'\nINTERVENTI: ' || x.n1 || ' registrazioni su ' || x.n2 || E' schede.\n';
  t := t || E'\nDettaglio: https://pegghiu.github.io/gestionale-auto/interventi-lista.html — Rendimento: https://pegghiu.github.io/gestionale-auto/rendimento.html\n';
  return t;
end $$;
revoke all on function public._riepilogo_generale_testo(date, date) from public, anon, authenticated;

-- La mail alla direzione la manda l'attività programmata di Claude del sabato mattina, che legge il testo con
--   select public._riepilogo_generale_testo(date_trunc('week', (now() at time zone 'Europe/Rome')::date)::date, (now() at time zone 'Europe/Rome')::date);
-- tramite il connettore Supabase di Claude. Nessuna lettura pubblica: la versione con chiave è stata tolta.
drop function if exists public.riepilogo_settimana_testo(text);
delete from public.int_impostazioni where chiave = 'riepilogo_chiave';

-- pg_cron: sabato alle 8:00, 8:15, 9:00 e 9:15 UTC (le 10:00 italiane cadono in una delle due ore; l'ora la controlla _push_settimanale)
select cron.unschedule(jobid) from cron.job where jobname = 'riepilogo-settimanale';
select cron.schedule('riepilogo-settimanale', '0,15 8,9 * * 6', $c$select net.http_post(
  url := 'https://iztrrgqkzsovorcmixum.supabase.co/functions/v1/promemoria-ore',
  headers := '{"Content-Type":"application/json","Authorization":"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml6dHJyZ3FrenNvdm9yY21peHVtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQyMDI3NzMsImV4cCI6MjA4OTc3ODc3M30.3IyUCDpFs9x_iSi5C4asodt5_O3F_cwgdb3eBkoQh3U"}'::jsonb,
  body := '{}'::jsonb)$c$);
