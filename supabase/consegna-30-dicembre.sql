-- 30/12/2026: nome del veicolo all'ingresso, storico per l'officina, ore a mezz'ora con arrotondamento sul foglio,
-- scheda di lavoro mandata al cliente (WhatsApp dell'officina o mail), data di chiusura.

-- 1. Nome del veicolo
create or replace function public._veicolo_nome(p_targa text, p_modello text) returns text
language sql stable security definer set search_path to 'public' as $f$
  select coalesce(nullif(trim(p_modello), ''),
                  (select nullif(trim(concat_ws(' ', v.marca, v.modello)), '') from veicoli_anagrafica v where v.targa = p_targa limit 1), '');
$f$;
revoke all on function public._veicolo_nome(text, text) from public, anon, authenticated;

-- ing_dati e lav_dati: cambia solo il modello (si parte dalla definizione che c'e' adesso)
do $do$
declare d text; n int;
begin
  d := pg_get_functiondef('public.ing_dati(uuid)'::regprocedure);
  n := (length(d) - length(replace(d, $s$'modello', coalesce(s.modello, '')$s$, ''))) / length($s$'modello', coalesce(s.modello, '')$s$);
  if n <> 1 then raise exception 'ing_dati: trovate % occorrenze del modello, attesa 1', n; end if;
  execute replace(d, $s$'modello', coalesce(s.modello, '')$s$, $s$'modello', _veicolo_nome(i.targa, s.modello)$s$);
  d := pg_get_functiondef('public.lav_dati(uuid,uuid,uuid)'::regprocedure);
  n := (length(d) - length(replace(d, $s$'modello', coalesce(s.modello, '')$s$, ''))) / length($s$'modello', coalesce(s.modello, '')$s$);
  if n <> 1 then raise exception 'lav_dati: trovate % occorrenze del modello, attesa 1', n; end if;
  execute replace(d, $s$'modello', coalesce(s.modello, '')$s$, $s$'modello', _veicolo_nome(s.targa, s.modello)$s$);
end $do$;

create or replace function public.veicolo_modello(p_token uuid, p_targa text, p_modello text default ''::text)
 returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_mod text := left(regexp_replace(trim(coalesce(p_modello, '')), '\s+', ' ', 'g'), 60);
  v_id uuid; v_ora text;
begin
  perform _ing_chi(p_token);
  if length(v_targa) < 4 then return jsonb_build_object('ok', false, 'errore', 'Controlla la targa: non sembra completa.'); end if;
  select id, modello into v_id, v_ora from rapportini where targa = v_targa and stato = 'bozza' and coalesce(tipo, '') = '' order by created_at desc limit 1;
  if v_mod = '' then
    if coalesce(v_ora, '') = '' then
      select modello into v_ora from rapportini where targa = v_targa and coalesce(modello, '') <> '' and stato <> 'eliminata' order by created_at desc limit 1;
    end if;
    return jsonb_build_object('ok', true, 'modello', _veicolo_nome(v_targa, v_ora));
  end if;
  if v_id is null then return jsonb_build_object('ok', false, 'errore', 'Nessuna scheda aperta per ' || v_targa || '.'); end if;
  v_mod := upper(left(v_mod, 1)) || substr(v_mod, 2);
  update rapportini set modello = v_mod where id = v_id and modello is distinct from v_mod;
  return jsonb_build_object('ok', true, 'modello', v_mod);
end $function$;

-- 2. Storico del veicolo per l'officina
create or replace function public.sto_veicolo(p_token uuid, p_targa text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  perform _ing_chi(p_token);
  if length(v_targa) < 4 then return jsonb_build_object('ok', false, 'errore', 'Scrivi la targa (almeno 4 caratteri).'); end if;
  return jsonb_build_object('ok', true, 'targa', v_targa,
    'modello', _veicolo_nome(v_targa, (select s.modello from rapportini s where s.targa = v_targa and s.stato not in ('prova', 'eliminata') and coalesce(s.modello, '') <> '' order by s.created_at desc limit 1)),
    'in_officina', (select i.id from ingressi i where i.targa = v_targa and i.uscito_at is null order by i.entrato_at desc limit 1),
    'ore_tot', (select coalesce(round(sum((e ->> 'ore')::numeric / case when e ->> 'operatore' = 'Stagista' then 0.3 else 1 end), 2), 0)
                  from rapportini s join rapportini_giornalieri g on g.scheda_id = s.id and g.stato_sync = 'attivo', jsonb_array_elements(coalesce(g.ore, '[]')) e
                 where s.targa = v_targa and s.stato not in ('prova', 'eliminata')),
    'schede', (select coalesce(jsonb_agg(x.j order by x.d desc nulls last, x.c desc), '[]') from (
      select s.data as d, s.created_at as c, jsonb_build_object(
        'numero', s.numero, 'data', to_char(s.data, 'DD/MM/YYYY'), 'km', nullif(s.km, 0), 'aperta', coalesce(s.tipo, '') = '',
        'richiesti', coalesce(s.problema, ''),
        'lavori', (select coalesce(jsonb_agg(jsonb_build_object('testo', l.testo, 'fatto', l.fatto_at is not null, 'da', l.fatto_da, 'aggiunto', l.origine = 'aggiunto')
                     order by l.origine = 'aggiunto', l.ordine, l.created_at), '[]') from lavori l where l.scheda_id = s.id),
        'giorni', (select coalesce(jsonb_agg(jsonb_build_object('quando', to_char(g.data, 'DD/MM/YYYY'), 'km', nullif(g.km, 0),
                     'note', regexp_replace(coalesce(g.note, ''), '\s*#M-[0-9A-F]{8}', '', 'g'),
                     'ore', (select jsonb_agg(jsonb_build_object('chi', e ->> 'operatore', 'ore', round((e ->> 'ore')::numeric / case when e ->> 'operatore' = 'Stagista' then 0.3 else 1 end, 2))) from jsonb_array_elements(g.ore) e))
                     order by g.data desc, g.created_at desc), '[]')
                     from rapportini_giornalieri g where g.scheda_id = s.id and g.stato_sync = 'attivo' and jsonb_array_length(coalesce(g.ore, '[]')) > 0),
        'persone', (select coalesce(jsonb_agg(jsonb_build_object('chi', p.chi, 'ore', p.ore) order by p.ore desc, p.chi), '[]') from (
                      select e ->> 'operatore' as chi, round(sum((e ->> 'ore')::numeric / case when e ->> 'operatore' = 'Stagista' then 0.3 else 1 end), 2) as ore
                        from rapportini_giornalieri g, jsonb_array_elements(coalesce(g.ore, '[]')) e
                       where g.scheda_id = s.id and g.stato_sync = 'attivo' group by 1) p),
        'ricambi', (select coalesce(jsonb_agg(jsonb_build_object('descrizione', e ->> 'descrizione',
                      'codice', case when e ->> 'codice' ~ '^(USATO|INT|LIQ)[-_]' then '' else coalesce(e ->> 'codice', '') end,
                      'qty', coalesce(e ->> 'qty', '1'), 'quando', to_char(g.data, 'DD/MM')) order by g.data, g.created_at), '[]')
                      from rapportini_giornalieri g, jsonb_array_elements(coalesce(g.elementi, '[]')) e
                     where g.scheda_id = s.id and g.stato_sync = 'attivo' and coalesce(e ->> 'tipo', 'ricambio') = 'ricambio')
      ) as j
      from rapportini s where s.targa = v_targa and s.stato not in ('prova', 'eliminata')
      order by s.data desc nulls last, s.created_at desc limit 30) x));
end $f$;

-- 3. Ore a mezz'ora: sul foglio va il valore ammesso piu' vicino, nel gestionale restano quelle vere
create or replace function public._ore_scala(v numeric) returns numeric language sql immutable set search_path to 'public' as $f$
  select x from unnest(array[0.5,1,1.5,2,2.5,3,4,5,6,7,8,10,12,14,16,18,20,24,28,32,36]::numeric[]) x order by abs(x - v), x desc limit 1;
$f$;
create or replace function public._ore_vere_trg() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare v_seg jsonb; v_attese jsonb; v_nuove jsonb;
begin
  if new.note ~ '\[ore vere:' then new.note := trim(regexp_replace(new.note, '\s*\[ore vere:[^\]]*\]', '', 'g')); end if;
  if tg_op <> 'UPDATE' or new.ore is not distinct from old.ore then return new; end if;
  select i.ore into v_seg from int_inserimenti i
   where i.scheda_id = old.scheda_id and i.rapportino_numero = old.numero and i.annullato_at is null order by i.created_at desc limit 1;
  if v_seg is null or not exists (select 1 from jsonb_array_elements(v_seg) e where _ore_scala((e ->> 'ore')::numeric) <> (e ->> 'ore')::numeric) then return new; end if;
  select coalesce(jsonb_agg(jsonb_build_object('o', e ->> 'operatore', 'h', round(_ore_scala((e ->> 'ore')::numeric) * case when e ->> 'operatore' = 'Stagista' then 0.3 else 1 end, 2)) order by e ->> 'operatore'), '[]')
    into v_attese from jsonb_array_elements(v_seg) e;
  select coalesce(jsonb_agg(jsonb_build_object('o', e ->> 'operatore', 'h', round((e ->> 'ore')::numeric, 2)) order by e ->> 'operatore'), '[]')
    into v_nuove from jsonb_array_elements(coalesce(new.ore, '[]')) e;
  if v_attese = v_nuove then
    new.ore := old.ore; new.h_totali := old.h_totali; new.tot_ore := old.tot_ore; new.tecnico := old.tecnico;
    new.totale := round(coalesce(old.tot_ore, 0) + coalesce(new.tot_ricambi, 0), 2);
  end if;
  return new;
end $f$;
revoke all on function public._ore_scala(numeric) from public, anon, authenticated;
revoke all on function public._ore_vere_trg() from public, anon, authenticated;
drop trigger if exists ore_vere on public.rapportini_giornalieri;
create trigger ore_vere before insert or update on public.rapportini_giornalieri for each row execute function public._ore_vere_trg();

-- 4. Scheda di lavoro mandata al cliente
alter table public.wa_coda add column if not exists tipo text not null default 'pronto';
alter table public.wa_coda drop constraint if exists wa_coda_tipo_check;
alter table public.wa_coda add constraint wa_coda_tipo_check check (tipo in ('pronto', 'scheda'));
alter table public.wa_coda drop constraint if exists wa_coda_testo_check;
alter table public.wa_coda add constraint wa_coda_testo_check check (length(testo) >= 1 and length(testo) <= case when canale = 'mail' then 6000 else 1500 end);

create or replace function public.wa_esito(p_chiave text, p_id uuid, p_ok boolean, p_errore text default null::text, p_riprova boolean default false)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare r public.wa_coda;
begin
  perform _wa_chiave(p_chiave);
  select * into r from wa_coda where id = p_id and stato = 'in_invio' for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if p_ok and r.solo_prepara then
    -- solo preparato: non si sa se poi e' stato inviato, quindi la scheda non risulta "cliente avvisato"
    update wa_coda set stato = 'preparato', errore = null where id = p_id;
  elsif p_ok then
    update wa_coda set stato = 'inviato', inviato_at = now(), errore = null where id = p_id;
    if r.scheda_id is not null and r.tipo = 'pronto' then
      update rapportini set avviso_pronto_at = now(), avviso_pronto_canale = 'whatsapp' where id = r.scheda_id;
    end if;
  elsif p_riprova and r.tentativi < 3 then
    update wa_coda set stato = 'da_inviare', errore = left(p_errore, 300) where id = p_id;
  else
    update wa_coda set stato = 'errore', errore = left(coalesce(p_errore, 'Invio non riuscito'), 300) where id = p_id;
  end if;
  return jsonb_build_object('ok', true);
end $function$;

-- 5. Alla chiusura la data della scheda diventa quella del giorno; il numero non cambia
create or replace function public._chiusa_segna() returns trigger language plpgsql set search_path to 'public' as $f$
begin
  if coalesce(new.tipo, '') = '' then new.chiusa_at := null;
  elsif tg_op = 'INSERT' then new.chiusa_at := now();
  elsif coalesce(old.tipo, '') = '' then
    new.chiusa_at := now();
    new.data := (now() at time zone 'Europe/Rome')::date;
  else new.chiusa_at := coalesce(old.chiusa_at, now()); end if;
  return new;
end $f$;
