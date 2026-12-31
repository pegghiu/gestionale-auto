-- Accesso esterno al calendario noleggio (31/12/2026): ruolo "esterno" in utenti_ufficio.
-- Un esterno non legge nessuna tabella: passa solo dalle funzioni nol_est_*.

alter table public.utenti_ufficio drop constraint if exists utenti_ufficio_ruolo_check;
alter table public.utenti_ufficio add constraint utenti_ufficio_ruolo_check check (ruolo = any (array['completo','venditore','esterno']));

create or replace function public.ufficio_completo() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select not exists (select 1 from utenti_ufficio u where lower(u.email) = lower(coalesce(auth.jwt()->>'email', '')) and u.ruolo in ('venditore','esterno'));
$$;

create or replace function public.ufficio_interno() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select not exists (select 1 from utenti_ufficio u where lower(u.email) = lower(coalesce(auth.jwt()->>'email', '')) and u.ruolo = 'esterno');
$$;
revoke all on function public.ufficio_interno() from public, anon;
grant execute on function public.ufficio_interno() to authenticated;

create or replace function public.mio_ruolo() returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select u.ruolo from utenti_ufficio u where lower(u.email) = lower(coalesce(auth.jwt()->>'email', '')) limit 1), 'completo');
$$;
revoke all on function public.mio_ruolo() from public, anon;
grant execute on function public.mio_ruolo() to authenticated;

-- tabelle che finora bastava il login: ora serve non essere un esterno
alter policy allow_all_authenticated on public.nol_prenotazioni using ((select public.ufficio_interno())) with check ((select public.ufficio_interno()));
alter policy allow_all_authenticated on public.nol_flotta      using ((select public.ufficio_interno())) with check ((select public.ufficio_interno()));
alter policy allow_all_authenticated on public.nol_listino     using ((select public.ufficio_interno())) with check ((select public.ufficio_interno()));
alter policy allow_all_authenticated on public.nol_parametri   using ((select public.ufficio_interno())) with check ((select public.ufficio_interno()));
alter policy clienti_lettura on public.clienti using ((select public.ufficio_interno()));
alter policy wa_coda_lettura on public.wa_coda using ((select public.ufficio_interno()));
alter policy wa_coda_inserisci on public.wa_coda with check ((canale = 'whatsapp') and (stato = 'da_inviare') and (tentativi = 0) and (preso_at is null) and (inviato_at is null) and (select public.ufficio_interno()));
alter policy wa_coda_annulla on public.wa_coda using ((canale = 'whatsapp') and (stato = any (array['da_inviare','errore'])) and (select public.ufficio_interno()));
alter policy wa_allegati_inserisci on public.wa_allegati with check ((select public.ufficio_interno()));

-- chi sta chiamando, se è un esterno attivo
create or replace function public._nol_est_chi() returns text
language sql stable security definer set search_path to 'public' as $$
  select lower(u.email) from utenti_ufficio u
   where lower(u.email) = lower(coalesce(auth.jwt()->>'email', '')) and u.ruolo = 'esterno' and u.attivo limit 1;
$$;
revoke all on function public._nol_est_chi() from public, anon, authenticated;

-- Calendario: vetture, listino, periodi occupati (senza nomi) e le prenotazioni di chi chiama (in chiaro).
-- "Sue" = con uno dei due sconti Cesare (provvigione c30/c40) oppure richieste da lui da questa pagina.
-- Chi ha l'accesso completo la può aprire in anteprima (non può mandare richieste).
create or replace function public.nol_est_calendario() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  chi text := _nol_est_chi();
  ante boolean := false;
  oggi date := (now() at time zone 'Europe/Rome')::date;
  nome text;
begin
  if chi is null then
    if auth.uid() is null or not ufficio_completo() then
      raise exception 'Accesso non consentito' using errcode = '42501';
    end if;
    ante := true;
  else
    select u.nome into nome from utenti_ufficio u where lower(u.email) = chi limit 1;
  end if;
  return jsonb_build_object(
    'chi', coalesce(nome, ''), 'anteprima', ante, 'oggi', oggi,
    'sconti', jsonb_build_object(
      'c30', coalesce((select valore from nol_parametri where chiave = 'sconto_cesare_nostra'), 30),
      'c40', coalesce((select valore from nol_parametri where chiave = 'sconto_cesare_car'), 40)),
    'iva', coalesce((select valore from nol_parametri where chiave = 'iva'), 22),
    'auto', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', f.id, 'modello', f.modello, 'targa', f.targa, 'categoria', f.categoria,
        'listino', (select jsonb_build_object('giorno', l.giorno, 'settimana', l.settimana, 'mese', l.mese, 'weekend', l.weekend,
                      'km_giorno', l.km_giorno, 'km_settimana', l.km_settimana, 'km_mese', l.km_mese, 'km_weekend', l.km_weekend)
                    from nol_listino l
                    where exists (select 1 from unnest(l.corrispondenze) c where lower(f.modello) like '%' || lower(c) || '%')
                    order by l.ord limit 1)) order by f.ord), '[]'::jsonb)
      from nol_flotta f where f.attiva and not f.riga_extra),
    'occupate', (select coalesce(jsonb_agg(jsonb_build_object(
        'car', p.car_id, 'dal', p.dal, 'ora_dal', coalesce(p.ora_dal, ''),
        'al', case when p.stato = 'ritirata' and p.al < oggi then oggi else p.al end,
        'ora_al', case when p.stato = 'ritirata' and p.al < oggi then '' else coalesce(p.ora_al, '') end)), '[]'::jsonb)
      from nol_prenotazioni p join nol_flotta f on f.id = p.car_id and f.attiva and not f.riga_extra
      where p.stato <> 'chiusa'
        and (p.al >= oggi - 45 or p.stato = 'ritirata')
        and not (coalesce(p.dati->>'provvigione', '') in ('c30','c40')
                 or case when ante then p.dati ? 'richiestaDa' else lower(coalesce(p.dati->>'richiestaDa', '')) = chi end)),
    'mie', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'car', p.car_id, 'extra', f.riga_extra,
        'modello', case when f.riga_extra then coalesce(p.dati->>'vModello', '') else f.modello end,
        'targa', case when f.riga_extra then coalesce(p.dati->>'vTarga', '') else coalesce(f.targa, '') end,
        'cliente', p.cliente, 'tel', coalesce(p.tel, ''),
        'dal', p.dal, 'ora_dal', coalesce(p.ora_dal, ''), 'al', p.al, 'ora_al', coalesce(p.ora_al, ''),
        'fuori_oltre', (p.stato = 'ritirata' and p.al < oggi),
        'stato', p.stato, 'opzione', coalesce(p.dati->>'provvigione', ''),
        'prezzo', p.prezzo, 'prezzo_per', p.prezzo_per,
        'annullabile', (not ante and p.stato = 'opzione' and lower(coalesce(p.dati->>'richiestaDa', '')) = chi)
      ) order by p.dal desc), '[]'::jsonb)
      from nol_prenotazioni p join nol_flotta f on f.id = p.car_id
      where p.al >= oggi - 365
        and (coalesce(p.dati->>'provvigione', '') in ('c30','c40')
             or case when ante then p.dati ? 'richiestaDa' else lower(coalesce(p.dati->>'richiestaDa', '')) = chi end))
  );
end $$;
revoke all on function public.nol_est_calendario() from public, anon;
grant execute on function public.nol_est_calendario() to authenticated;

-- Richiesta di prenotazione: entra sul planner come OPZIONE, che l'ufficio conferma o rifiuta.
-- Il prezzo lo calcola il database dal listino con lo sconto dell'opzione scelta (c30 oppure c40).
create or replace function public.nol_est_richiedi(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  chi text := _nol_est_chi();
  oggi date := (now() at time zone 'Europe/Rome')::date;
  adesso timestamp := (now() at time zone 'Europe/Rome');
  nome text; car text; d1 date; d2 date; o1 text; o2 text; opz text; cli text; tel text; nota text;
  v record; l record; tar text; n int; sc numeric; f numeric; iva numeric; kmx numeric; fr numeric;
  ivato numeric; per text; km int; kmper text; pz numeric; ini text; fin text; occ int; nuovo uuid;
begin
  if chi is null then raise exception 'Accesso non consentito' using errcode = '42501'; end if;
  select u.nome into nome from utenti_ufficio u where lower(u.email) = chi limit 1;
  begin
    car := p->>'car'; d1 := (p->>'dal')::date; d2 := (p->>'al')::date;
  exception when others then
    return jsonb_build_object('ok', false, 'motivo', 'Controlla i giorni di ritiro e di riconsegna.');
  end;
  o1 := coalesce(nullif(trim(p->>'ora_dal'), ''), '09:00'); o2 := coalesce(nullif(trim(p->>'ora_al'), ''), '09:00');
  opz := coalesce(p->>'opzione', ''); cli := left(trim(coalesce(p->>'cliente', '')), 120);
  tel := left(trim(coalesce(p->>'tel', '')), 40); nota := left(trim(coalesce(p->>'note', '')), 500);
  if d1 is null or d2 is null then return jsonb_build_object('ok', false, 'motivo', 'Scegli il giorno di ritiro e quello di riconsegna.'); end if;
  if o1 !~ '^[0-2][0-9]:[0-5][0-9]$' or o2 !~ '^[0-2][0-9]:[0-5][0-9]$' then return jsonb_build_object('ok', false, 'motivo', 'Controlla gli orari.'); end if;
  if d1 < oggi then return jsonb_build_object('ok', false, 'motivo', 'Il ritiro non può essere in un giorno già passato.'); end if;
  if d2 < d1 or (d2 = d1 and o2 <= o1) then return jsonb_build_object('ok', false, 'motivo', 'La riconsegna deve essere dopo il ritiro.'); end if;
  if d2 > d1 + 400 then return jsonb_build_object('ok', false, 'motivo', 'Per un noleggio più lungo di un anno senti l''ufficio.'); end if;
  if opz not in ('c30','c40') then return jsonb_build_object('ok', false, 'motivo', 'Scegli una delle due opzioni.'); end if;
  if length(cli) < 2 then return jsonb_build_object('ok', false, 'motivo', 'Scrivi il nome del cliente.'); end if;
  select * into v from nol_flotta where id = car and attiva and not riga_extra;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'Vettura non trovata.'); end if;
  if (select count(*) from nol_prenotazioni where stato = 'opzione' and lower(coalesce(dati->>'richiestaDa', '')) = chi) >= 15 then
    return jsonb_build_object('ok', false, 'motivo', 'Hai già 15 richieste in attesa di risposta: senti l''ufficio.');
  end if;

  perform pg_advisory_xact_lock(hashtext('nol_est_' || car));
  ini := d1::text || ' ' || o1; fin := d2::text || ' ' || o2;
  select count(*) into occ from nol_prenotazioni b
   where b.car_id = car and b.stato <> 'chiusa'
     and (b.dal::text || ' ' || coalesce(nullif(b.ora_dal, ''), '00:00')) < fin
     and ini < (case when b.stato = 'ritirata' and b.al < oggi then oggi::text || ' 23:59'
                     else b.al::text || ' ' || coalesce(nullif(b.ora_al, ''), '23:59') end);
  if occ > 0 then return jsonb_build_object('ok', false, 'occupata', true, 'motivo', 'In quei giorni la vettura è già occupata. Scegli altri giorni o un''altra vettura.'); end if;

  -- tariffa come nel planner: weekend (venerdì → lunedì), mese da 28 giorni, settimana da 7, altrimenti a giorni
  n := (d2 - d1) + 1;
  tar := case when extract(dow from d1) = 5 and (d2 - d1) = 3 then 'w' when n >= 28 then 'm' when n >= 7 then 's' else 'g' end;
  sc := coalesce((select valore from nol_parametri where chiave = case opz when 'c30' then 'sconto_cesare_nostra' else 'sconto_cesare_car' end), case opz when 'c30' then 30 else 40 end);
  f := 1 - sc / 100.0;
  iva := coalesce((select valore from nol_parametri where chiave = 'iva'), 22);
  kmx := coalesce((select valore from nol_parametri where chiave = 'km_extra'), 0.3);
  fr := coalesce((select valore from nol_parametri where chiave = 'franchigia'), 500);
  select * into l from nol_listino x
   where exists (select 1 from unnest(x.corrispondenze) c where lower(v.modello) like '%' || lower(c) || '%')
   order by x.ord limit 1;
  if found then
    if tar = 'w' then ivato := l.weekend; per := 'totale'; km := l.km_weekend; kmper := 'noleggio';
    elsif tar = 'm' then ivato := l.mese; per := 'mese'; km := l.km_mese; kmper := 'mese';
    elsif tar = 's' then ivato := l.settimana; per := 'settimana'; km := l.km_settimana; kmper := 'settimana';
    else ivato := l.giorno; per := 'giorno'; km := l.km_giorno; kmper := 'giorno'; end if;
    pz := round(round(ivato / (1 + iva / 100.0), 2) * f, 2);
  else
    tar := null; per := null; pz := null;
  end if;

  insert into nol_prenotazioni (car_id, cliente, tipo_cliente, tel, dal, ora_dal, al, ora_al, stato, origine, prezzo, prezzo_per, tariffa, dati)
  values (car, cli, 'privato', nullif(tel, ''), d1, o1, d2, o2, 'opzione', 'online', pz, per, tar,
    jsonb_strip_nulls(jsonb_build_object(
      'provvigione', opz, 'riparazione', false, 'pagamento', 'posticipato',
      'kmLimite', km, 'kmPer', kmper, 'kmExtra', round(kmx * f, 3), 'franchigia', fr,
      'richiestaDa', chi, 'richiestaIl', to_char(adesso, 'YYYY-MM-DD"T"HH24:MI'),
      'note', 'Richiesta di ' || coalesce(nullif(nome, ''), chi) || ' dal calendario, ' || to_char(adesso, 'DD/MM/YYYY HH24:MI')
              || ' · sconto ' || trim(to_char(sc, 'FM990')) || '%' || case when opz = 'c40' then ' (gestione Cesare, fattura a Car SRL)' else ' (gestione nostra)' end
              || case when nota <> '' then E'\n' || nota else '' end)))
  returning id into nuovo;
  return jsonb_build_object('ok', true, 'id', nuovo);
end $$;
revoke all on function public.nol_est_richiedi(jsonb) from public, anon;
grant execute on function public.nol_est_richiedi(jsonb) to authenticated;

-- Annulla una propria richiesta, solo finché è ancora un'opzione.
create or replace function public.nol_est_annulla(p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare chi text := _nol_est_chi(); n int;
begin
  if chi is null then raise exception 'Accesso non consentito' using errcode = '42501'; end if;
  delete from nol_prenotazioni where id = p_id and stato = 'opzione' and lower(coalesce(dati->>'richiestaDa', '')) = chi;
  get diagnostics n = row_count;
  if n = 0 then return jsonb_build_object('ok', false, 'motivo', 'Questa richiesta non si può più annullare da qui: senti l''ufficio.'); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.nol_est_annulla(uuid) from public, anon;
grant execute on function public.nol_est_annulla(uuid) to authenticated;

-- Controllo prima di ogni chiamata alle API: un esterno può chiamare solo le sue funzioni.
-- Per sicurezza, se il controllo stesso avesse un problema lascia passare (restano le regole delle tabelle).
create or replace function public._pre_richiesta() returns void
language plpgsql security definer set search_path to 'public' as $$
declare em text; pa text;
begin
  begin
    em := lower(coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'email', ''));
    if em = '' then return; end if;
    if not exists (select 1 from utenti_ufficio u where lower(u.email) = em and u.ruolo = 'esterno') then return; end if;
    pa := coalesce(current_setting('request.path', true), '');
  exception when others then
    return;
  end;
  if pa ~ '^/rpc/(nol_est_calendario|nol_est_richiedi|nol_est_annulla|mio_ruolo|ufficio_completo)$' then return; end if;
  raise exception 'Accesso non consentito' using errcode = '42501';
end $$;
grant execute on function public._pre_richiesta() to anon, authenticated, service_role;
