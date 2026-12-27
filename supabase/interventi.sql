-- ============================================================
-- MASCHERA "ORE E INTERVENTI" (interventi.html)  — Paghera Auto
-- Sostituisce il modulo Google "ORE COMMESSE": le ore vengono scritte
-- direttamente su scheda + rapportino, con le stesse regole di
-- process-ore-commesse v7 (tariffa 43, Stagista al 30%, olio LIQ_OLIO_*,
-- scheda in bozza per targa oppure scheda nuova, ricalcolo totali).
-- Periodo di prova: la pagina manda la stessa riga anche al modulo Google
-- con il marcatore "#M-XXXXXXXX" nelle note; process-ore-commesse v8
-- riconosce il marcatore e aggancia il rapportino gia' creato (niente doppioni).
-- Rieseguibile senza danni.
-- ============================================================

create table if not exists public.int_inserimenti (
  id uuid primary key default gen_random_uuid(),
  codice text not null unique,
  operatore text not null,
  created_at timestamptz not null default now(),
  targa text not null,
  divisione text,
  km int,
  ore jsonb not null default '[]'::jsonb,      -- ore segnate: [{operatore, ore}]
  olio text,
  litri numeric,
  note text,
  scheda_id uuid,
  scheda_numero text,
  scheda_nuova boolean not null default false,
  rapportino_numero text,
  annullato_at timestamptz,
  foglio_at timestamptz                         -- quando la riga e' arrivata dal foglio Google
);
create index if not exists int_inserimenti_created_idx on public.int_inserimenti (created_at desc);
alter table public.int_inserimenti enable row level security;
drop policy if exists int_inserimenti_auth on public.int_inserimenti;
create policy int_inserimenti_auth on public.int_inserimenti for all to authenticated using (true) with check (true);

-- Interruttore del periodo di prova: la pagina manda la riga anche al foglio Google solo se invio_foglio = 'si'.
-- Va acceso SOLO dopo aver pubblicato process-ore-commesse v8 (altrimenti il foglio crea rapportini doppi):
--   update int_impostazioni set valore = 'si' where chiave = 'invio_foglio';
create table if not exists public.int_impostazioni (chiave text primary key, valore text not null);
alter table public.int_impostazioni enable row level security;
drop policy if exists int_impostazioni_auth on public.int_impostazioni;
create policy int_impostazioni_auth on public.int_impostazioni for all to authenticated using (true) with check (true);
insert into public.int_impostazioni (chiave, valore) values ('invio_foglio', 'no') on conflict (chiave) do nothing;

-- ---------- ricalcolo scheda (come ricalcolaScheda della edge function) ----------
create or replace function public._int_ricalcola(p_scheda uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare v_imp numeric; v_h numeric; v_eur numeric; v_km int; v_mirror jsonb; s record;
begin
  select coalesce(round(sum(totale), 2), 0), coalesce(round(sum(h_totali), 2), 0), coalesce(round(sum(tot_ore), 2), 0), coalesce(max(km), 0),
         coalesce(jsonb_agg(jsonb_build_object('_id', id, 'numero', numero, 'data', data, 'tecnico', tecnico, 'note', note,
                  'ore', ore, 'elementi', elementi, 'km', km, 'submitted_at', submitted_at) order by data, created_at), '[]'::jsonb)
    into v_imp, v_h, v_eur, v_km, v_mirror
    from rapportini_giornalieri where scheda_id = p_scheda and stato_sync = 'attivo';
  select km, riepilogo_override into s from rapportini where id = p_scheda;
  update rapportini set
    rapportini_giornalieri = v_mirror,
    imponibile = v_imp, iva = round(v_imp * 0.22, 2), totale = round(v_imp * 1.22, 2),
    ore_dichiarate = v_h,
    km = greatest(coalesce(km, 0), v_km),
    riepilogo_override = case when riepilogo_override is not null and jsonb_typeof(riepilogo_override -> 'ricambi') = 'array'
      then riepilogo_override || jsonb_build_object('manodopera_ore', v_h, 'manodopera_totale', v_eur, 'aggiornato_da_sync_at', to_jsonb(now()))
      else riepilogo_override end
  where id = p_scheda;
end $$;
revoke all on function public._int_ricalcola(uuid) from public, anon, authenticated;

-- ---------- registrazione (cuore, non richiamabile dal sito) ----------
create or replace function public._int_registra(
  p_operatore text, p_targa text, p_divisione text, p_km int, p_ore jsonb, p_olio text, p_litri numeric, p_note text
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_note text := trim(coalesce(p_note, ''));
  v_olio text := trim(coalesce(p_olio, ''));
  v_litri numeric := coalesce(p_litri, 0);
  v_oggi date := (now() at time zone 'Europe/Rome')::date;
  v_anno text := to_char(now() at time zone 'Europe/Rome', 'YY');
  v_ts timestamptz := date_trunc('second', now());
  d record; s record; x record;
  v_ore jsonb := '[]'::jsonb; v_segnate jsonb := '[]'::jsonb; v_el jsonb := '[]'::jsonb;
  v_h numeric := 0; v_eur numeric := 0; v_ric numeric := 0; v_n numeric; v_eff numeric;
  v_tecnico text := ''; v_visti text[] := '{}';
  v_cod text; v_prezzo numeric; v_base text; v_numero text; v_tipo text; v_rap text;
  v_nuova boolean := false; v_codice text; v_id uuid; v_next int;
begin
  if length(v_targa) < 4 or length(v_targa) > 17 then
    return jsonb_build_object('ok', false, 'errore', 'Controlla la targa: non sembra completa.');
  end if;
  if p_km is null or p_km <= 0 or p_km > 2000000 then
    return jsonb_build_object('ok', false, 'errore', 'Controlla i km.');
  end if;
  if length(v_note) > 1000 then v_note := left(v_note, 1000); end if;

  -- ore: [{operatore, ore}] — solo operatori attivi, mezz'ore, niente doppioni
  for x in select trim(e ->> 'operatore') as nome, (e ->> 'ore') as ore from jsonb_array_elements(coalesce(p_ore, '[]'::jsonb)) e loop
    begin v_n := x.ore::numeric; exception when others then v_n := null; end;
    if v_n is null or v_n <= 0 then continue; end if;
    if v_n > 36 or v_n * 2 <> trunc(v_n * 2) then
      return jsonb_build_object('ok', false, 'errore', 'Controlla le ore di ' || coalesce(x.nome, '?') || '.');
    end if;
    if not exists (select 1 from operatori where nome = x.nome and attivo) then
      return jsonb_build_object('ok', false, 'errore', 'Operatore non riconosciuto: ' || coalesce(x.nome, '?') || '.');
    end if;
    if x.nome = any(v_visti) then
      return jsonb_build_object('ok', false, 'errore', x.nome || ' compare due volte.');
    end if;
    v_visti := v_visti || x.nome;
    v_eff := round(v_n * case when x.nome = 'Stagista' then 0.3 else 1 end, 2);   -- Stagista: ore al 30%
    v_ore := v_ore || jsonb_build_object('operatore', x.nome, 'ore', v_eff, 'tariffa', 43);
    v_segnate := v_segnate || jsonb_build_object('operatore', x.nome, 'ore', v_n);
    v_h := v_h + v_eff; v_eur := v_eur + v_eff * 43;
    if v_tecnico = '' then v_tecnico := x.nome; end if;
  end loop;
  v_h := round(v_h, 2); v_eur := round(v_eur, 2);

  -- olio motore: riga ricambio LIQ_OLIO_<tipo>, prezzo dal listino articoli se presente
  if v_olio <> '' then
    if v_litri <= 0 or v_litri > 60 then
      return jsonb_build_object('ok', false, 'errore', 'Controlla i litri di olio.');
    end if;
    v_cod := 'LIQ_OLIO_' || trim(both '_' from regexp_replace(upper(v_olio), '[^A-Z0-9]+', '_', 'g'));
    select prezzo_vendita into v_prezzo from articoli where codice = v_cod limit 1;
    v_prezzo := coalesce(v_prezzo, 0);
    v_el := jsonb_build_array(jsonb_build_object('codice', v_cod, 'descrizione', 'Olio motore ' || v_olio, 'qty', v_litri,
              'prezzo', v_prezzo, 'iva_pct', 22, 'tipo', 'ricambio', 'um', 'lt')
            || case when v_prezzo <= 0 then jsonb_build_object('prezzo_da_confermare', true, '_fonte_prezzo', 'nessuna') else '{}'::jsonb end);
    v_ric := round(v_prezzo * v_litri, 2);
  else
    v_litri := 0;
  end if;

  -- doppio tocco: stesso inserimento negli ultimi 60 secondi
  if exists (select 1 from int_inserimenti where operatore = p_operatore and targa = v_targa and ore = v_segnate
              and coalesce(olio, '') = v_olio and annullato_at is null and created_at > now() - interval '60 seconds') then
    return jsonb_build_object('ok', false, 'errore', 'Questo inserimento è già stato registrato un attimo fa.');
  end if;

  perform pg_advisory_xact_lock(hashtext('int_numerazione'));

  -- scheda: l'ultima in bozza per questa targa, altrimenti nuova (stessa regola del modulo)
  select * into s from rapportini where targa = v_targa and stato = 'bozza' order by created_at desc limit 1 for update;
  if not found then
    select * into d from divisioni where codice = upper(trim(coalesce(p_divisione, ''))) and attivo;
    if not found then select * into d from divisioni where codice = 'OFFICINA'; end if;
    select coalesce(max((regexp_match(numero_base, '^\d\d/(\d+)'))[1]::int), 0) + 1 into v_next
      from rapportini where numero_base like v_anno || '/%' and numero_base not like v_anno || '/R/%';
    v_base := v_anno || '/' || lpad(v_next::text, 4, '0');
    v_numero := v_base || case when coalesce(d.prefisso, '') <> '' then '-' || d.prefisso else '' end;
    insert into rapportini (numero, numero_base, tipo, stato, data, targa, modello, km, tecnico, divisione, cliente_nome,
                            problema, note_interne, imponibile, iva, totale, rapportini_giornalieri)
    values (v_numero, v_base, '', 'bozza', v_oggi, v_targa, '', p_km, v_tecnico, d.codice,
            case when d.codice = 'OFFICINA' then '' else d.codice end, v_note,
            'Creata dalla maschera Ore e interventi (' || p_operatore || ') — ' || d.codice
              || case when v_targa ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then '' else ' — [Targa non standard: verificare formato/telaio]' end,
            0, 0, 0, '[]'::jsonb)
    returning * into s;
    v_nuova := true;
  end if;

  select coalesce(max((regexp_match(numero, '/R/(\d+)$'))[1]::int), 0) + 1 into v_next
    from rapportini_giornalieri where numero like v_anno || '/R/%';
  v_rap := v_anno || '/R/' || lpad(v_next::text, 4, '0');

  insert into rapportini_giornalieri (scheda_id, numero, data, tecnico, note, ore, elementi, h_totali, tot_ore, tot_ricambi, totale,
                                      km, divisione, stato_sync, submitted_at)
  values (s.id, v_rap, v_oggi, v_tecnico,
          case when v_note <> '' then v_note
               when jsonb_array_length(v_ore) = 0 and jsonb_array_length(v_el) = 0 then 'Inserimento senza dettagli (solo registrazione)'
               else '' end,
          v_ore, v_el, v_h, v_eur, v_ric, round(v_eur + v_ric, 2), p_km, s.divisione, 'attivo', v_ts);

  perform _int_ricalcola(s.id);

  v_codice := upper(substr(md5(gen_random_uuid()::text), 1, 8));
  insert into int_inserimenti (codice, operatore, targa, divisione, km, ore, olio, litri, note, scheda_id, scheda_numero, scheda_nuova, rapportino_numero)
  values (v_codice, p_operatore, v_targa, s.divisione, p_km, v_segnate, nullif(v_olio, ''), nullif(v_litri, 0), v_note, s.id, s.numero, v_nuova, v_rap)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'codice', v_codice, 'numero', s.numero, 'nuova', v_nuova,
                            'rapportino', v_rap, 'divisione', s.divisione, 'ore', v_h);
end $$;
revoke all on function public._int_registra(text, text, text, int, jsonb, text, numeric, text) from public, anon, authenticated;

-- ---------- funzioni richiamate dalla pagina (token operatore) ----------
create or replace function public.int_registra(
  p_token uuid, p_targa text, p_divisione text, p_km int, p_ore jsonb, p_olio text default '', p_litri numeric default null, p_note text default ''
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori;
begin
  o := _op_da_token(p_token);
  return _int_registra(o.nome, p_targa, p_divisione, p_km, p_ore, p_olio, p_litri, p_note);
end $$;

create or replace function public.int_annulla(p_token uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori; i public.int_inserimenti; v_stato text; v_vuota boolean;
begin
  o := _op_da_token(p_token);
  select * into i from int_inserimenti where id = p_id and operatore = o.nome for update;
  if not found then return jsonb_build_object('ok', false, 'errore', 'Inserimento non trovato.'); end if;
  if i.annullato_at is not null then return jsonb_build_object('ok', true); end if;
  if (i.created_at at time zone 'Europe/Rome')::date <> (now() at time zone 'Europe/Rome')::date then
    return jsonb_build_object('ok', false, 'errore', 'Si può annullare solo in giornata: avvisa l''ufficio.');
  end if;
  select stato into v_stato from rapportini where id = i.scheda_id;
  if found and v_stato <> 'bozza' then
    return jsonb_build_object('ok', false, 'errore', 'La scheda è già stata chiusa: avvisa l''ufficio.');
  end if;
  update rapportini_giornalieri set stato_sync = 'annullato', annullato_at = now(),
         note = trim('[ANNULLATO dalla maschera da ' || o.nome || '] ' || coalesce(note, ''))
   where scheda_id = i.scheda_id and numero = i.rapportino_numero and stato_sync = 'attivo';
  update int_inserimenti set annullato_at = now() where id = i.id;
  if v_stato is not null then
    perform _int_ricalcola(i.scheda_id);
    -- scheda aperta da questo inserimento e rimasta vuota: la tolgo
    v_vuota := i.scheda_nuova
      and not exists (select 1 from rapportini_giornalieri where scheda_id = i.scheda_id and stato_sync = 'attivo')
      and not exists (select 1 from ddt_in_arrivo where rapportino_id = i.scheda_id);
    if v_vuota then delete from rapportini where id = i.scheda_id and stato = 'bozza'; end if;
  end if;
  return jsonb_build_object('ok', true, 'sul_foglio', i.foglio_at is not null);
end $$;

create or replace function public.int_cerca(p_token uuid, p_targa text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori; v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g')); r jsonb;
begin
  o := _op_da_token(p_token);
  select jsonb_build_object('numero', s.numero, 'targa', s.targa, 'modello', coalesce(s.modello, ''), 'divisione', s.divisione, 'km', coalesce(s.km, 0), 'data', s.data)
    into r from rapportini s where s.targa = v_targa and s.stato = 'bozza' order by s.created_at desc limit 1;
  return jsonb_build_object('targa', v_targa, 'scheda', r);
end $$;

create or replace function public.int_dati(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori; v_oggi date := (now() at time zone 'Europe/Rome')::date;
begin
  o := _op_da_token(p_token);
  return jsonb_build_object(
    'operatore', o.nome,
    'operatori', (select coalesce(jsonb_agg(nome order by nome), '[]'::jsonb) from operatori where attivo),
    'invio_foglio', coalesce((select valore = 'si' from int_impostazioni where chiave = 'invio_foglio'), false),
    -- veicoli con lavori negli ultimi 10 giorni (una scheda per targa, la più recente)
    'schede', (select coalesce(jsonb_agg(jsonb_build_object('numero', q.numero, 'targa', q.targa, 'modello', coalesce(q.modello, ''),
                        'divisione', q.divisione, 'km', coalesce(q.km, 0), 'data', q.data) order by q.ultimo desc), '[]'::jsonb)
                 from (select * from (
                         select distinct on (s.targa) s.numero, s.targa, s.modello, s.divisione, s.km, s.data, s.created_at,
                                greatest(s.created_at, coalesce((select max(g.created_at) from rapportini_giornalieri g where g.scheda_id = s.id), s.created_at)) as ultimo
                           from rapportini s where s.stato = 'bozza' and coalesce(s.targa, '') <> ''
                          order by s.targa, s.created_at desc) t
                        where t.ultimo > now() - interval '10 days' order by t.ultimo desc limit 40) q),
    'oggi', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'ora', to_char(i.created_at at time zone 'Europe/Rome', 'HH24:MI'),
                        'targa', i.targa, 'numero', i.scheda_numero, 'ore', i.ore, 'olio', coalesce(i.olio, ''), 'litri', i.litri,
                        'note', coalesce(i.note, ''), 'da', i.operatore, 'annullato', i.annullato_at is not null,
                        'annullabile', i.operatore = o.nome and i.annullato_at is null, 'foglio', i.foglio_at is not null)
                        order by i.created_at desc), '[]'::jsonb)
               from int_inserimenti i
              where (i.created_at at time zone 'Europe/Rome')::date = v_oggi
                and (i.operatore = o.nome or i.ore @> jsonb_build_array(jsonb_build_object('operatore', o.nome))))
  );
end $$;

grant execute on function public.int_registra(uuid, text, text, int, jsonb, text, numeric, text) to anon, authenticated;
grant execute on function public.int_annulla(uuid, uuid) to anon, authenticated;
grant execute on function public.int_cerca(uuid, text) to anon, authenticated;
grant execute on function public.int_dati(uuid) to anon, authenticated;

-- ============================================================
-- AGGIUNTE del 27/12/2026 (seconda parte)
--  1) Tipi di inserimento: lavoro | presa_riconsegna (con targa, sulla scheda) | ferie | varie (senza veicolo,
--     solo in int_inserimenti; le "varie" richiedono il motivo e andranno nel rapporto di rendimento mensile)
--  2) Promemoria sul telefono (notifiche web push) alle 17:45, Davide alle 18:15: vedi funzione edge promemoria-ore
-- ============================================================
alter table public.int_inserimenti add column if not exists tipo text not null default 'lavoro';
alter table public.operatori add column if not exists promemoria_ora time not null default '17:45';
update public.operatori set promemoria_ora = '18:15' where nome = 'Davide' and promemoria_ora = '17:45';

-- chiavi del servizio notifiche: le genera la funzione edge al primo avvio; leggibili solo dal ruolo di servizio
create table if not exists public.push_config (
  id int primary key check (id = 1), public_key text not null, private_key text not null, created_at timestamptz not null default now());
alter table public.push_config enable row level security;
create table if not exists public.push_iscrizioni (
  endpoint text primary key, operatore text not null, p256dh text not null, auth text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), ultimo_esito text);
alter table public.push_iscrizioni enable row level security;
create table if not exists public.push_inviati (
  operatore text not null, giorno date not null, inviato_at timestamptz not null default now(), dispositivi int not null default 0,
  primary key (operatore, giorno));
alter table public.push_inviati enable row level security;
drop policy if exists push_inviati_auth on public.push_inviati;
create policy push_inviati_auth on public.push_inviati for select to authenticated using (true);

-- ---------- registrazione con tipo (sostituisce le versioni a 8 parametri) ----------
drop function if exists public.int_registra(uuid, text, text, int, jsonb, text, numeric, text);
drop function if exists public._int_registra(text, text, text, int, jsonb, text, numeric, text);

create or replace function public._int_registra(
  p_operatore text, p_targa text, p_divisione text, p_km int, p_ore jsonb, p_olio text, p_litri numeric, p_note text, p_tipo text
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_tipo text := case when p_tipo = 'presa_riconsegna' then 'presa_riconsegna' else 'lavoro' end;
  v_note text := trim(coalesce(p_note, ''));
  v_olio text := trim(coalesce(p_olio, ''));
  v_litri numeric := coalesce(p_litri, 0);
  v_oggi date := (now() at time zone 'Europe/Rome')::date;
  v_anno text := to_char(now() at time zone 'Europe/Rome', 'YY');
  v_ts timestamptz := date_trunc('second', now());
  d record; s record; x record;
  v_ore jsonb := '[]'::jsonb; v_segnate jsonb := '[]'::jsonb; v_el jsonb := '[]'::jsonb;
  v_h numeric := 0; v_eur numeric := 0; v_ric numeric := 0; v_n numeric; v_eff numeric;
  v_tecnico text := ''; v_visti text[] := '{}';
  v_cod text; v_prezzo numeric; v_base text; v_numero text; v_rap text;
  v_nuova boolean := false; v_codice text; v_id uuid; v_next int;
begin
  if length(v_targa) < 4 or length(v_targa) > 17 then
    return jsonb_build_object('ok', false, 'errore', 'Controlla la targa: non sembra completa.');
  end if;
  if p_km is null or p_km <= 0 or p_km > 2000000 then
    return jsonb_build_object('ok', false, 'errore', 'Controlla i km.');
  end if;
  if length(v_note) > 1000 then v_note := left(v_note, 1000); end if;
  if v_tipo = 'presa_riconsegna' then
    v_note := 'Presa e riconsegna veicolo' || case when v_note <> '' then ' — ' || v_note else '' end;
    v_olio := '';
  end if;

  for x in select trim(e ->> 'operatore') as nome, (e ->> 'ore') as ore from jsonb_array_elements(coalesce(p_ore, '[]'::jsonb)) e loop
    begin v_n := x.ore::numeric; exception when others then v_n := null; end;
    if v_n is null or v_n <= 0 then continue; end if;
    if v_n > 36 or v_n * 2 <> trunc(v_n * 2) then
      return jsonb_build_object('ok', false, 'errore', 'Controlla le ore di ' || coalesce(x.nome, '?') || '.');
    end if;
    if not exists (select 1 from operatori where nome = x.nome and attivo) then
      return jsonb_build_object('ok', false, 'errore', 'Operatore non riconosciuto: ' || coalesce(x.nome, '?') || '.');
    end if;
    if x.nome = any(v_visti) then
      return jsonb_build_object('ok', false, 'errore', x.nome || ' compare due volte.');
    end if;
    v_visti := v_visti || x.nome;
    v_eff := round(v_n * case when x.nome = 'Stagista' then 0.3 else 1 end, 2);
    v_ore := v_ore || jsonb_build_object('operatore', x.nome, 'ore', v_eff, 'tariffa', 43);
    v_segnate := v_segnate || jsonb_build_object('operatore', x.nome, 'ore', v_n);
    v_h := v_h + v_eff; v_eur := v_eur + v_eff * 43;
    if v_tecnico = '' then v_tecnico := x.nome; end if;
  end loop;
  v_h := round(v_h, 2); v_eur := round(v_eur, 2);
  if v_tipo = 'presa_riconsegna' and jsonb_array_length(v_ore) = 0 then
    return jsonb_build_object('ok', false, 'errore', 'Segna le ore di presa e riconsegna.');
  end if;

  if v_olio <> '' then
    if v_litri <= 0 or v_litri > 60 then
      return jsonb_build_object('ok', false, 'errore', 'Controlla i litri di olio.');
    end if;
    v_cod := 'LIQ_OLIO_' || trim(both '_' from regexp_replace(upper(v_olio), '[^A-Z0-9]+', '_', 'g'));
    select prezzo_vendita into v_prezzo from articoli where codice = v_cod limit 1;
    v_prezzo := coalesce(v_prezzo, 0);
    v_el := jsonb_build_array(jsonb_build_object('codice', v_cod, 'descrizione', 'Olio motore ' || v_olio, 'qty', v_litri,
              'prezzo', v_prezzo, 'iva_pct', 22, 'tipo', 'ricambio', 'um', 'lt')
            || case when v_prezzo <= 0 then jsonb_build_object('prezzo_da_confermare', true, '_fonte_prezzo', 'nessuna') else '{}'::jsonb end);
    v_ric := round(v_prezzo * v_litri, 2);
  else
    v_litri := 0;
  end if;

  if exists (select 1 from int_inserimenti where operatore = p_operatore and targa = v_targa and ore = v_segnate and tipo = v_tipo
              and coalesce(olio, '') = v_olio and annullato_at is null and created_at > now() - interval '60 seconds') then
    return jsonb_build_object('ok', false, 'errore', 'Questo inserimento è già stato registrato un attimo fa.');
  end if;

  perform pg_advisory_xact_lock(hashtext('int_numerazione'));

  select * into s from rapportini where targa = v_targa and stato = 'bozza' order by created_at desc limit 1 for update;
  if not found then
    select * into d from divisioni where codice = upper(trim(coalesce(p_divisione, ''))) and attivo;
    if not found then select * into d from divisioni where codice = 'OFFICINA'; end if;
    select coalesce(max((regexp_match(numero_base, '^\d\d/(\d+)'))[1]::int), 0) + 1 into v_next
      from rapportini where numero_base like v_anno || '/%' and numero_base not like v_anno || '/R/%';
    v_base := v_anno || '/' || lpad(v_next::text, 4, '0');
    v_numero := v_base || case when coalesce(d.prefisso, '') <> '' then '-' || d.prefisso else '' end;
    insert into rapportini (numero, numero_base, tipo, stato, data, targa, modello, km, tecnico, divisione, cliente_nome,
                            problema, note_interne, imponibile, iva, totale, rapportini_giornalieri)
    values (v_numero, v_base, '', 'bozza', v_oggi, v_targa, '', p_km, v_tecnico, d.codice,
            case when d.codice = 'OFFICINA' then '' else d.codice end, v_note,
            'Creata dalla maschera Ore e interventi (' || p_operatore || ') — ' || d.codice
              || case when v_targa ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then '' else ' — [Targa non standard: verificare formato/telaio]' end,
            0, 0, 0, '[]'::jsonb)
    returning * into s;
    v_nuova := true;
  end if;

  select coalesce(max((regexp_match(numero, '/R/(\d+)$'))[1]::int), 0) + 1 into v_next
    from rapportini_giornalieri where numero like v_anno || '/R/%';
  v_rap := v_anno || '/R/' || lpad(v_next::text, 4, '0');

  insert into rapportini_giornalieri (scheda_id, numero, data, tecnico, note, ore, elementi, h_totali, tot_ore, tot_ricambi, totale,
                                      km, divisione, stato_sync, submitted_at)
  values (s.id, v_rap, v_oggi, v_tecnico,
          case when v_note <> '' then v_note
               when jsonb_array_length(v_ore) = 0 and jsonb_array_length(v_el) = 0 then 'Inserimento senza dettagli (solo registrazione)'
               else '' end,
          v_ore, v_el, v_h, v_eur, v_ric, round(v_eur + v_ric, 2), p_km, s.divisione, 'attivo', v_ts);

  perform _int_ricalcola(s.id);

  v_codice := upper(substr(md5(gen_random_uuid()::text), 1, 8));
  insert into int_inserimenti (codice, operatore, tipo, targa, divisione, km, ore, olio, litri, note, scheda_id, scheda_numero, scheda_nuova, rapportino_numero)
  values (v_codice, p_operatore, v_tipo, v_targa, s.divisione, p_km, v_segnate, nullif(v_olio, ''), nullif(v_litri, 0), v_note, s.id, s.numero, v_nuova, v_rap)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'codice', v_codice, 'numero', s.numero, 'nuova', v_nuova,
                            'rapportino', v_rap, 'divisione', s.divisione, 'ore', v_h, 'note', v_note);
end $$;
revoke all on function public._int_registra(text, text, text, int, jsonb, text, numeric, text, text) from public, anon, authenticated;

create or replace function public.int_registra(
  p_token uuid, p_targa text, p_divisione text, p_km int, p_ore jsonb, p_olio text default '', p_litri numeric default null,
  p_note text default '', p_tipo text default 'lavoro'
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori;
begin
  o := _op_da_token(p_token);
  return _int_registra(o.nome, p_targa, p_divisione, p_km, p_ore, p_olio, p_litri, p_note, p_tipo);
end $$;
grant execute on function public.int_registra(uuid, text, text, int, jsonb, text, numeric, text, text) to anon, authenticated;

-- ---------- ferie / varie: ore senza veicolo ----------
create or replace function public.int_registra_altro(p_token uuid, p_tipo text, p_ore jsonb, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  o public.operatori; x record; v_n numeric; v_tot numeric := 0;
  v_segnate jsonb := '[]'::jsonb; v_visti text[] := '{}';
  v_note text := left(trim(coalesce(p_note, '')), 1000); v_id uuid;
begin
  o := _op_da_token(p_token);
  if p_tipo is null or p_tipo not in ('ferie', 'varie') then
    return jsonb_build_object('ok', false, 'errore', 'Tipo non valido.');
  end if;
  if p_tipo = 'varie' and length(v_note) < 5 then
    return jsonb_build_object('ok', false, 'errore', 'Per le voci varie scrivi il motivo.');
  end if;
  for x in select trim(e ->> 'operatore') as nome, (e ->> 'ore') as ore from jsonb_array_elements(coalesce(p_ore, '[]'::jsonb)) e loop
    begin v_n := x.ore::numeric; exception when others then v_n := null; end;
    if v_n is null or v_n <= 0 then continue; end if;
    if v_n > 36 or v_n * 2 <> trunc(v_n * 2) then
      return jsonb_build_object('ok', false, 'errore', 'Controlla le ore di ' || coalesce(x.nome, '?') || '.');
    end if;
    if not exists (select 1 from operatori where nome = x.nome and attivo) then
      return jsonb_build_object('ok', false, 'errore', 'Operatore non riconosciuto: ' || coalesce(x.nome, '?') || '.');
    end if;
    if x.nome = any(v_visti) then return jsonb_build_object('ok', false, 'errore', x.nome || ' compare due volte.'); end if;
    v_visti := v_visti || x.nome;
    v_segnate := v_segnate || jsonb_build_object('operatore', x.nome, 'ore', v_n);
    v_tot := v_tot + v_n;
  end loop;
  if v_tot <= 0 then return jsonb_build_object('ok', false, 'errore', 'Segna le ore.'); end if;
  if exists (select 1 from int_inserimenti where operatore = o.nome and tipo = p_tipo and ore = v_segnate
              and annullato_at is null and created_at > now() - interval '60 seconds') then
    return jsonb_build_object('ok', false, 'errore', 'Questo inserimento è già stato registrato un attimo fa.');
  end if;
  insert into int_inserimenti (codice, operatore, tipo, targa, ore, note)
  values (upper(substr(md5(gen_random_uuid()::text), 1, 8)), o.nome, p_tipo, '', v_segnate, v_note)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'ore', v_tot);
end $$;
grant execute on function public.int_registra_altro(uuid, text, jsonb, text) to anon, authenticated;

-- ---------- dati per la pagina (aggiunge tipo, promemoria e chiave notifiche) ----------
create or replace function public.int_dati(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori; v_oggi date := (now() at time zone 'Europe/Rome')::date;
begin
  o := _op_da_token(p_token);
  return jsonb_build_object(
    'operatore', o.nome,
    'operatori', (select coalesce(jsonb_agg(nome order by nome), '[]'::jsonb) from operatori where attivo),
    'invio_foglio', coalesce((select valore = 'si' from int_impostazioni where chiave = 'invio_foglio'), false),
    'promemoria_ora', to_char(o.promemoria_ora, 'HH24:MI'),
    'push_chiave', (select public_key from push_config where id = 1),
    'push_dispositivi', (select count(*) from push_iscrizioni where operatore = o.nome),
    'schede', (select coalesce(jsonb_agg(jsonb_build_object('numero', q.numero, 'targa', q.targa, 'modello', coalesce(q.modello, ''),
                        'divisione', q.divisione, 'km', coalesce(q.km, 0), 'data', q.data) order by q.ultimo desc), '[]'::jsonb)
                 from (select * from (
                         select distinct on (s.targa) s.numero, s.targa, s.modello, s.divisione, s.km, s.data, s.created_at,
                                greatest(s.created_at, coalesce((select max(g.created_at) from rapportini_giornalieri g where g.scheda_id = s.id), s.created_at)) as ultimo
                           from rapportini s where s.stato = 'bozza' and coalesce(s.targa, '') <> ''
                          order by s.targa, s.created_at desc) t
                        where t.ultimo > now() - interval '10 days' order by t.ultimo desc limit 40) q),
    'oggi', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'ora', to_char(i.created_at at time zone 'Europe/Rome', 'HH24:MI'),
                        'tipo', i.tipo, 'targa', i.targa, 'numero', i.scheda_numero, 'ore', i.ore, 'olio', coalesce(i.olio, ''), 'litri', i.litri,
                        'note', coalesce(i.note, ''), 'da', i.operatore, 'annullato', i.annullato_at is not null,
                        'annullabile', i.operatore = o.nome and i.annullato_at is null, 'foglio', i.foglio_at is not null)
                        order by i.created_at desc), '[]'::jsonb)
               from int_inserimenti i
              where (i.created_at at time zone 'Europe/Rome')::date = v_oggi
                and (i.operatore = o.nome or i.ore @> jsonb_build_array(jsonb_build_object('operatore', o.nome))))
  );
end $$;

-- ---------- notifiche: iscrizione del telefono ----------
create or replace function public.push_iscrivi(p_token uuid, p_sub jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori; v_ep text := p_sub ->> 'endpoint'; v_p text := p_sub -> 'keys' ->> 'p256dh'; v_a text := p_sub -> 'keys' ->> 'auth';
begin
  o := _op_da_token(p_token);
  if coalesce(v_ep, '') !~ '^https://' or coalesce(v_p, '') = '' or coalesce(v_a, '') = '' or length(v_ep) > 2000 then
    return jsonb_build_object('ok', false, 'errore', 'Iscrizione non valida.');
  end if;
  insert into push_iscrizioni (endpoint, operatore, p256dh, auth) values (v_ep, o.nome, v_p, v_a)
  on conflict (endpoint) do update set operatore = excluded.operatore, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
  return jsonb_build_object('ok', true, 'ora', to_char(o.promemoria_ora, 'HH24:MI'));
end $$;
create or replace function public.push_disiscrivi(p_token uuid, p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori;
begin
  o := _op_da_token(p_token);
  delete from push_iscrizioni where endpoint = p_endpoint and operatore = o.nome;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.push_iscrivi(uuid, jsonb) to anon, authenticated;
grant execute on function public.push_disiscrivi(uuid, text) to anon, authenticated;

-- ---------- notifiche: chi avvisare adesso (solo per la funzione edge promemoria-ore) ----------
-- Lun-ven, entro 30 minuti dall'ora del promemoria, una volta al giorno, solo chi oggi ha segnato meno di 8 ore
-- (ore sui veicoli dal modulo o dalla maschera + ferie + varie; le ore dello stagista contano per intero).
create or replace function public._push_da_avvisare() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_ora time := (now() at time zone 'Europe/Rome')::time; v_oggi date := (now() at time zone 'Europe/Rome')::date; r jsonb;
begin
  if extract(isodow from v_oggi) > 5 then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('operatore', t.nome, 'ore', t.ore, 'iscrizioni', t.subs)), '[]'::jsonb) into r
  from (
    select o.nome,
      coalesce((select sum((e ->> 'ore')::numeric / case when o.nome = 'Stagista' then 0.3 else 1 end)
                  from rapportini_giornalieri g, jsonb_array_elements(g.ore) e
                 where g.data = v_oggi and g.stato_sync = 'attivo' and e ->> 'operatore' = o.nome), 0)
      + coalesce((select sum((e ->> 'ore')::numeric) from int_inserimenti i, jsonb_array_elements(i.ore) e
                   where i.tipo in ('ferie', 'varie') and i.annullato_at is null
                     and (i.created_at at time zone 'Europe/Rome')::date = v_oggi and e ->> 'operatore' = o.nome), 0) as ore,
      (select jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'keys', jsonb_build_object('p256dh', p.p256dh, 'auth', p.auth)))
         from push_iscrizioni p where p.operatore = o.nome) as subs
    from operatori o
    where o.attivo and v_ora >= o.promemoria_ora and v_ora < o.promemoria_ora + interval '30 minutes'
      and not exists (select 1 from push_inviati x where x.operatore = o.nome and x.giorno = v_oggi)
  ) t where t.subs is not null and t.ore < 8;
  return r;
end $$;
create or replace function public._push_di_token(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori;
begin
  o := _op_da_token(p_token);
  return jsonb_build_object('operatore', o.nome, 'ora', to_char(o.promemoria_ora, 'HH24:MI'),
    'iscrizioni', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'keys', jsonb_build_object('p256dh', p.p256dh, 'auth', p.auth))), '[]'::jsonb)
                     from push_iscrizioni p where p.operatore = o.nome));
end $$;
revoke all on function public._push_da_avvisare() from public, anon, authenticated;
revoke all on function public._push_di_token(uuid) from public, anon, authenticated;
grant execute on function public._push_da_avvisare() to service_role;
grant execute on function public._push_di_token(uuid) to service_role;

-- ---------- promemoria: pg_cron chiama la funzione edge ogni 15 minuti, lun-ven, 15:00-17:45 UTC ----------
-- (copre le 17:45 e le 18:15 italiane sia con l'ora solare sia con l'ora legale; l'ora giusta la decide _push_da_avvisare)
select cron.unschedule(jobid) from cron.job where jobname = 'promemoria-ore';
select cron.schedule('promemoria-ore', '*/15 15-17 * * 1-5', $c$select net.http_post(
  url := 'https://iztrrgqkzsovorcmixum.supabase.co/functions/v1/promemoria-ore',
  headers := '{"Content-Type":"application/json","Authorization":"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml6dHJyZ3FrenNvdm9yY21peHVtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQyMDI3NzMsImV4cCI6MjA4OTc3ODc3M30.3IyUCDpFs9x_iSi5C4asodt5_O3F_cwgdb3eBkoQh3U"}'::jsonb,
  body := '{}'::jsonb)$c$);
