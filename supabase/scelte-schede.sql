-- DDT o ore arrivati per una scheda chiusa da poco (richiesta di Gianluca, 28/12/2026):
-- avviso per mail e domanda "aggiungo a quella chiusa o ne apro una nuova?".
-- Chiusa = con suffisso (tipo non vuoto). Limite in giorni: int_impostazioni 'scelta_giorni'.
alter table public.rapportini add column if not exists chiusa_at timestamptz;

create or replace function public._chiusa_segna() returns trigger language plpgsql set search_path to 'public' as $f$
begin
  if coalesce(new.tipo, '') = '' then new.chiusa_at := null;
  elsif tg_op = 'INSERT' then new.chiusa_at := now();
  elsif coalesce(old.tipo, '') = '' then new.chiusa_at := now();
  else new.chiusa_at := coalesce(old.chiusa_at, now()); end if;
  return new;
end $f$;
drop trigger if exists chiusa_segna on public.rapportini;
create trigger chiusa_segna before insert or update of tipo on public.rapportini for each row execute function public._chiusa_segna();

create table if not exists public.scelte_schede (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  targa text not null,
  scheda_chiusa uuid not null references public.rapportini(id) on delete cascade,
  scheda_nuova uuid references public.rapportini(id) on delete set null,
  stato text not null default 'da_decidere' check (stato in ('da_decidere', 'chiusa', 'nuova', 'superata')),
  deciso_at timestamptz, deciso_da text,
  mail_richiesta bigint                             -- net.http_post: esito in net._http_response (302 o 200 = partita)
);
create unique index if not exists scelte_schede_aperta on public.scelte_schede (scheda_chiusa) where stato = 'da_decidere';
alter table public.scelte_schede enable row level security;
revoke all on public.scelte_schede from anon, authenticated;

create or replace function public._targa_n(t text) returns text language sql immutable set search_path to 'public' as $f$
  select upper(regexp_replace(coalesce(t, ''), '[^A-Za-z0-9]', '', 'g')) $f$;

-- scheda chiusa da non piu' di N giorni per questa targa (la piu' recente)
create or replace function public._chiusa_recente(p_targa text) returns uuid language sql stable security definer set search_path to 'public' as $f$
  select id from rapportini
   where targa = _targa_n(p_targa) and stato in ('bozza', 'aperta', 'pronta') and coalesce(tipo, '') <> ''
     and (chiusa_at at time zone 'Europe/Rome')::date >= (now() at time zone 'Europe/Rome')::date
         - coalesce((select valore::int from int_impostazioni where chiave = 'scelta_giorni'), 3)
   order by chiusa_at desc limit 1 $f$;

-- mail dalla casella dell'officina, con lo stesso script Google degli avvisi ai clienti (segreti nel Vault)
create or replace function public._mail_ufficio(p_oggetto text, p_testo text) returns bigint
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare seg jsonb := _avvisi_segreti(); v_a text; v_req bigint;
begin
  select valore into v_a from int_impostazioni where chiave = 'scelta_mail';
  if coalesce(v_a, '') = '' or coalesce(seg->'segreti'->>'avvisi_mail_url', '') = '' or (seg->'config'->>'mail_attiva') is distinct from 'true' then return null; end if;
  select net.http_post(url := seg->'segreti'->>'avvisi_mail_url', headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 30000,
    body := jsonb_build_object('chiave', seg->'segreti'->>'avvisi_mail_chiave', 'a', v_a, 'oggetto', left(p_oggetto, 150), 'testo', left(p_testo, 1500))) into v_req;
  insert into wa_coda (canale, email, oggetto, testo, cliente, richiesto_da, stato, tentativi, inviato_at)
  values ('mail', v_a, left(p_oggetto, 150), left(p_testo, 1500), 'Avviso all''ufficio', 'Gestionale', 'inviato', 1, now());
  return v_req;
end $f$;

create or replace function public._scelta_crea(p_chiusa uuid, p_nuova uuid, p_cosa text) returns void
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare c public.rapportini; n text; v_id uuid; v_req bigint;
begin
  update scelte_schede set scheda_nuova = coalesce(p_nuova, scheda_nuova) where scheda_chiusa = p_chiusa and stato = 'da_decidere';
  if found then return; end if;                     -- domanda gia' aperta: una sola mail
  select * into c from rapportini where id = p_chiusa;
  select numero into n from rapportini where id = p_nuova;
  insert into scelte_schede (targa, scheda_chiusa, scheda_nuova) values (c.targa, c.id, p_nuova) returning id into v_id;
  v_req := _mail_ufficio(
    coalesce(nullif(trim(c.modello), '') || ' ', '') || c.targa || ' - scheda ' || c.numero || ' chiusa: aggiungo o ne apro una nuova?',
    c.targa || coalesce(' ' || nullif(trim(c.modello), ''), '') || coalesce(' - ' || nullif(trim(c.cliente_nome), ''), '') || E'\n\n'
      || left(p_cosa, 700) || E'\n\n' || 'La scheda ' || c.numero || ' è chiusa dal ' || to_char(c.chiusa_at at time zone 'Europe/Rome', 'DD/MM') || '.' || E'\n'
      || case when n is not null then 'Per ora sono nella scheda nuova ' || n || '.' else 'Per ora i ricambi sono in attesa, in nessuna scheda.' end
      || E'\n\n' || 'Vuoi aggiungerli a quella chiusa o aprire una scheda nuova? Scegli qui:' || E'\n'
      || 'https://pegghiu.github.io/gestionale-auto/scelta.html');
  update scelte_schede set mail_richiesta = v_req where id = v_id;
end $f$;

-- DDT in attesa di una targa che ha solo una scheda chiusa da poco
create or replace function public._scelta_ddt(p_targa text) returns void
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare v_targa text := _targa_n(p_targa); v_c uuid; v_cosa text;
begin
  if length(v_targa) < 4 then return; end if;
  if exists (select 1 from rapportini where targa = v_targa and stato = 'bozza' and coalesce(tipo, '') = '') then return; end if;
  v_c := _chiusa_recente(v_targa);
  if v_c is null then return; end if;
  select 'Arrivati ricambi: ' || string_agg(coalesce(nullif(d.ddt_estratto->>'fornitore', ''), 'DDT') || coalesce(' ' || nullif(d.ddt_estratto->>'numero', ''), '') || ' - '
           || coalesce((select string_agg(coalesce(r->>'qty', '1') || ' x ' || coalesce(r->>'descrizione', r->>'codice', '?'), ', ') from jsonb_array_elements(d.ddt_estratto->'righe') r), ''), '; ')
    into v_cosa from _scelta_ddt_attesa(v_targa, v_c) x join ddt_in_arrivo d on d.id = x;
  if v_cosa is null then return; end if;
  perform _scelta_crea(v_c, null, v_cosa);
end $f$;

create or replace function public._scelta_ddt_attesa(p_targa text, p_chiusa uuid) returns setof uuid
language sql stable security definer set search_path to 'public' as $f$
  select d.id from ddt_in_arrivo d
   where d.stato = 'da_confermare' and d.rapportino_id is null and d.created_at > now() - interval '45 days'
     and _targa_n(coalesce(nullif(d.targa_estratta, ''), d.ddt_estratto->>'targa')) = p_targa
     and coalesce(d.ddt_estratto->>'tipo_movimento', 'entrata') <> 'reso'
     and jsonb_typeof(d.ddt_estratto->'righe') = 'array' and jsonb_array_length(d.ddt_estratto->'righe') > 0
     -- stesso DDT gia' caricato nella scheda chiusa (mail doppia): non si chiede
     and not exists (select 1 from rapportini_giornalieri g where g.scheda_id = p_chiusa and length(coalesce(d.ddt_estratto->>'numero', '')) >= 4
                      and position(upper(d.ddt_estratto->>'numero') in upper(coalesce(g.note, ''))) > 0)
   order by d.created_at $f$;

create or replace function public._scelta_trg_ddt() returns trigger language plpgsql security definer set search_path to 'public', 'extensions' as $f$
begin
  begin
    if new.stato = 'da_confermare' then perform _scelta_ddt(coalesce(nullif(new.targa_estratta, ''), new.ddt_estratto->>'targa')); end if;
  exception when others then raise warning 'scelta ddt: %', sqlerrm; end;
  return null;
end $f$;
drop trigger if exists scelta_ddt on public.ddt_in_arrivo;
create constraint trigger scelta_ddt after insert or update of stato, targa_estratta, ddt_estratto on public.ddt_in_arrivo
  deferrable initially deferred for each row execute function public._scelta_trg_ddt();

-- la scheda viene chiusa mentre un DDT stava per entrare
create or replace function public._scelta_trg_chiusa() returns trigger language plpgsql security definer set search_path to 'public', 'extensions' as $f$
begin
  begin
    if coalesce(new.tipo, '') <> '' and coalesce(old.tipo, '') = '' and new.stato = 'bozza' then perform _scelta_ddt(new.targa); end if;
  exception when others then raise warning 'scelta chiusura: %', sqlerrm; end;
  return null;
end $f$;
drop trigger if exists scelta_chiusa on public.rapportini;
create trigger scelta_chiusa after update of tipo on public.rapportini for each row execute function public._scelta_trg_chiusa();

-- ore (maschera o modulo Google) che hanno appena aperto una scheda nuova
create or replace function public._scelta_trg_ore() returns trigger language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare s public.rapportini; c public.rapportini; v_c uuid;
begin
  begin
    if new.stato_sync = 'annullato' or coalesce(new.note, '') like 'Ricambi DDT%' then return null; end if;
    select * into s from rapportini where id = new.scheda_id;
    if s.stato <> 'bozza' or coalesce(s.tipo, '') <> '' or s.created_at < now() - interval '10 minutes'
       or coalesce(s.note_interne, '') !~ '^(Creata dalla maschera Ore|Creata automaticamente da Google Form)' then return null; end if;
    if exists (select 1 from scelte_schede where scheda_nuova = s.id) then return null; end if;
    v_c := _chiusa_recente(s.targa);
    if v_c is null then return null; end if;
    select * into c from rapportini where id = v_c;
    if c.chiusa_at > s.created_at then return null; end if;
    perform _scelta_crea(v_c, s.id, 'Segnate ore: '
      || coalesce((select string_agg((o->>'operatore') || ' ' || replace(o->>'ore', '.', ',') || ' h', ', ') from jsonb_array_elements(coalesce(new.ore, '[]')) o), 'nessuna')
      || coalesce(' - ' || nullif(left(new.note, 200), ''), ''));
  exception when others then raise warning 'scelta ore: %', sqlerrm; end;
  return null;
end $f$;
drop trigger if exists scelta_ore on public.rapportini_giornalieri;
create trigger scelta_ore after insert on public.rapportini_giornalieri for each row execute function public._scelta_trg_ore();

-- carica un DDT in attesa in una scheda precisa (stesse regole di prezzo di auto-confirm-ddt e _mag_in_scheda). Non ricalcola la scheda.
create or replace function public._ddt_in_scheda(p_ddt uuid, p_scheda uuid) returns text
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare d public.ddt_in_arrivo; r jsonb; e jsonb; v_el jsonb := '[]'; v_tot numeric := 0; v_next int; v_rap text; v_num text;
  v_anno text := to_char(now() at time zone 'Europe/Rome', 'YY'); cod text; pz numeric; fonte text; q numeric; li numeric; ne numeric;
begin
  select * into d from ddt_in_arrivo where id = p_ddt and stato = 'da_confermare' for update;
  if not found then return null; end if;
  v_num := coalesce(d.ddt_estratto->>'numero', '?');
  for r in select * from jsonb_array_elements(d.ddt_estratto->'righe') loop
    cod := trim(coalesce(r->>'codice', '')); q := _riep_num(r->>'qty'); if q = 0 then q := 1; end if;
    li := _riep_num(r->>'prezzo_listino'); ne := _riep_num(r->>'prezzo_netto'); pz := 0; fonte := 'nessuna';
    if cod <> '' then
      select a.prezzo_vendita into pz from articoli a where (a.codice = cod or a.codice_fornitore = cod) and a.prezzo_vendita > 0 limit 1;
      if found then fonte := 'articoli'; else pz := 0; end if;
    end if;
    if pz <= 0 and li > 0 then pz := li; fonte := 'listino'; end if;
    if pz <= 0 and ne > 0 then pz := ne; fonte := 'netto'; end if;
    e := jsonb_build_object('codice', cod, 'descrizione', r->>'descrizione', 'qty', q, 'prezzo', pz, 'iva_pct', 22, 'tipo', 'ricambio');
    if fonte in ('netto', 'nessuna') or pz <= 0 or (fonte = 'listino' and ne > 0 and abs(li - ne) < 0.01) then
      e := e || jsonb_build_object('prezzo_da_confermare', true, '_fonte_prezzo', fonte);
    end if;
    v_el := v_el || jsonb_build_array(e); v_tot := v_tot + pz * q;
  end loop;
  v_tot := round(v_tot, 2);
  select coalesce(max((regexp_match(numero, '/R/(\d+)$'))[1]::int), 0) + 1 into v_next from rapportini_giornalieri where numero like v_anno || '/R/%';
  v_rap := v_anno || '/R/' || lpad(v_next::text, 4, '0');
  insert into rapportini_giornalieri (scheda_id, numero, data, tecnico, note, ore, elementi, h_totali, tot_ore, tot_ricambi, totale, stato_sync, submitted_at)
  values (p_scheda, v_rap, (now() at time zone 'Europe/Rome')::date, '',
          'Ricambi DDT ' || v_num || coalesce(' — ' || nullif(d.ddt_estratto->>'fornitore', ''), '') || coalesce(' | ' || nullif(d.email_oggetto, ''), ''),
          '[]', v_el, 0, 0, v_tot, v_tot, 'attivo', clock_timestamp());
  update ddt_in_arrivo set stato = 'confermato', confermato_at = now(), rapportino_id = p_scheda,
         confermato_da = case when v_num ~ '^(MAG|OFF)/' then 'magazzino-subito' else 'scelta-ufficio' end where id = d.id;
  return v_rap;
end $f$;

create or replace function public.scelte_elenco() returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
begin
  if auth.role() is distinct from 'authenticated' then raise exception 'SESSIONE_NON_VALIDA'; end if;
  -- niente piu' da decidere (DDT gia' sistemati in altro modo, scheda nuova tolta o annullata)
  update scelte_schede s set stato = 'superata', deciso_at = now()
   where s.stato = 'da_decidere'
     and not exists (select 1 from _scelta_ddt_attesa(s.targa, s.scheda_chiusa))
     and not exists (select 1 from rapportini n join rapportini_giornalieri g on g.scheda_id = n.id and g.stato_sync = 'attivo' where n.id = s.scheda_nuova and n.stato = 'bozza');
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'quando', s.created_at, 'targa', s.targa, 'modello', coalesce(c.modello, ''), 'cliente', coalesce(c.cliente_nome, ''),
      'chiusa', jsonb_build_object('id', c.id, 'numero', c.numero, 'dal', c.chiusa_at, 'totale', c.totale),
      'nuova', case when n.id is not null and n.stato = 'bozza' then jsonb_build_object('id', n.id, 'numero', n.numero, 'totale', n.totale) end,
      'ore', coalesce((select jsonb_agg(jsonb_build_object('ore', g.ore, 'elementi', g.elementi, 'note', g.note) order by g.created_at) from rapportini_giornalieri g where g.scheda_id = n.id and g.stato_sync = 'attivo'), '[]'),
      'ddt', coalesce((select jsonb_agg(jsonb_build_object('numero', d.ddt_estratto->>'numero', 'fornitore', d.ddt_estratto->>'fornitore', 'righe', d.ddt_estratto->'righe')) from _scelta_ddt_attesa(s.targa, s.scheda_chiusa) x join ddt_in_arrivo d on d.id = x), '[]')
    ) order by s.created_at) from scelte_schede s join rapportini c on c.id = s.scheda_chiusa left join rapportini n on n.id = s.scheda_nuova where s.stato = 'da_decidere'), '[]');
end $f$;

create or replace function public.scelta_decidi(p_id uuid, p_scelta text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare s public.scelte_schede; c public.rapportini; n public.rapportini; v public.divisioni; d uuid; v_rap text;
  v_nomi text[] := '{}'; v_raps jsonb; h numeric := 0; eu numeric := 0; rip jsonb; v_prima numeric; v_next int; v_base text;
  v_anno text := to_char(now() at time zone 'Europe/Rome', 'YY'); v_dest uuid;
begin
  if auth.role() is distinct from 'authenticated' then raise exception 'SESSIONE_NON_VALIDA'; end if;
  if p_scelta not in ('chiusa', 'nuova') then return jsonb_build_object('ok', false, 'errore', 'Scelta non valida.'); end if;
  perform pg_advisory_xact_lock(hashtext('int_numerazione'));
  select * into s from scelte_schede where id = p_id for update;
  if not found or s.stato <> 'da_decidere' then return jsonb_build_object('ok', false, 'errore', 'Questa domanda è già stata chiusa.'); end if;
  select * into c from rapportini where id = s.scheda_chiusa for update;
  select * into n from rapportini where id = s.scheda_nuova and stato = 'bozza' for update;
  v_prima := c.totale;

  if p_scelta = 'chiusa' then
    if n.id is not null then
      if coalesce(n.tipo, '') <> '' then return jsonb_build_object('ok', false, 'errore', 'Anche la scheda nuova ' || n.numero || ' è già stata chiusa: sistemale a mano.'); end if;
      select coalesce(array_agg(numero), '{}') into v_nomi from rapportini_giornalieri where scheda_id = n.id and stato_sync = 'attivo';
      update rapportini_giornalieri set scheda_id = c.id where scheda_id = n.id;
      update ddt_in_arrivo set rapportino_id = c.id where rapportino_id = n.id;
      update int_inserimenti set scheda_id = c.id, scheda_numero = c.numero, scheda_nuova = false where scheda_id = n.id;
      update ingressi set scheda_id = c.id, scheda_numero = c.numero, scheda_nuova = false where scheda_id = n.id;
      update resi_fornitore set scheda_id = c.id where scheda_id = n.id;
      update rapportini set stato = 'eliminata', rapportini_giornalieri = '[]', imponibile = 0, iva = 0, totale = 0,
             note_interne = '[Unita alla scheda ' || c.numero || '] ' || coalesce(note_interne, '') where id = n.id;
    end if;
    for d in select x from _scelta_ddt_attesa(s.targa, c.id) x loop
      v_rap := _ddt_in_scheda(d, c.id);
      if v_rap is not null then v_nomi := v_nomi || v_rap; end if;
    end loop;
    perform _int_ricalcola(c.id);
    select riepilogo_override into rip from rapportini where id = c.id;
    if coalesce(c.tipo, '') <> '' and jsonb_typeof(rip->'ricambi') = 'array' then      -- scheda chiusa: il riepilogo si aggiorna solo qui, su scelta dell'ufficio
      select coalesce(jsonb_agg(jsonb_build_object('numero', numero, 'elementi', elementi) order by created_at), '[]'), coalesce(sum(h_totali), 0), coalesce(sum(tot_ore), 0)
        into v_raps, h, eu from rapportini_giornalieri where scheda_id = c.id and numero = any(v_nomi) and stato_sync = 'attivo';
      rip := riep_unisci(case when rip ? 'visti' then rip else rip || '{"visti":[]}' end, v_raps);
      rip := rip || jsonb_build_object('manodopera_ore', _riep_num(rip->>'manodopera_ore') + h, 'manodopera_totale', _riep_num(rip->>'manodopera_totale') + eu);
      if jsonb_typeof(rip->'manodopera_vista') = 'object' then
        rip := jsonb_set(rip, '{manodopera_vista}', jsonb_build_object('ore', _riep_num(rip->'manodopera_vista'->>'ore') + h, 'totale', _riep_num(rip->'manodopera_vista'->>'totale') + eu));
      end if;
      update rapportini set riepilogo_override = rip where id = c.id;
    end if;
    v_dest := c.id;
  else
    if n.id is null then
      select * into v from divisioni where codice = upper(coalesce(nullif(c.divisione, ''), 'OFFICINA'));
      select coalesce(max((regexp_match(numero_base, '^\d\d/(\d+)'))[1]::int), 0) + 1 into v_next from rapportini where numero_base like v_anno || '/%' and numero_base not like v_anno || '/R/%';
      v_base := v_anno || '/' || lpad(v_next::text, 4, '0');
      insert into rapportini (numero, numero_base, tipo, stato, data, targa, modello, anno, km, tecnico, divisione, veicolo_id, cliente_id, cliente_nome, cliente_tel,
                              problema, note_interne, imponibile, iva, totale, rapportini_giornalieri)
      values (v_base || coalesce('-' || nullif(v.prefisso, ''), ''), v_base, '', 'bozza', (now() at time zone 'Europe/Rome')::date, c.targa, c.modello, c.anno, c.km, '', coalesce(v.codice, 'OFFICINA'),
              c.veicolo_id, c.cliente_id, c.cliente_nome, c.cliente_tel, '', 'Aperta per ricambi arrivati dopo la chiusura della ' || c.numero, 0, 0, 0, '[]')
      returning * into n;
    elsif n.cliente_id is null and coalesce(n.cliente_nome, '') = '' then      -- stessa auto: riporto cliente e modello
      update rapportini set cliente_id = c.cliente_id, cliente_nome = c.cliente_nome, cliente_tel = c.cliente_tel,
             modello = coalesce(nullif(modello, ''), c.modello), anno = coalesce(anno, c.anno), veicolo_id = coalesce(veicolo_id, c.veicolo_id) where id = n.id;
    end if;
    for d in select x from _scelta_ddt_attesa(s.targa, c.id) x loop perform _ddt_in_scheda(d, n.id); end loop;
    perform _int_ricalcola(n.id);
    v_dest := n.id;
  end if;

  update scelte_schede set stato = p_scelta, scheda_nuova = coalesce(n.id, scheda_nuova), deciso_at = now(), deciso_da = coalesce(auth.jwt()->>'email', 'ufficio') where id = s.id;
  return (select jsonb_build_object('ok', true, 'scheda', numero, 'id', id, 'prima', case when p_scelta = 'chiusa' then v_prima end, 'totale', totale,
                 'forse', jsonb_array_length(coalesce(riepilogo_override->'forse', '[]'))) from rapportini where id = v_dest);
end $f$;

revoke all on function public._chiusa_segna(), public._targa_n(text), public._chiusa_recente(text), public._mail_ufficio(text, text), public._scelta_crea(uuid, uuid, text), public._scelta_ddt(text), public._scelta_ddt_attesa(text, uuid),
  public._scelta_trg_ddt(), public._scelta_trg_chiusa(), public._scelta_trg_ore(), public._ddt_in_scheda(uuid, uuid), public.scelte_elenco(), public.scelta_decidi(uuid, text) from public, anon, authenticated;
grant execute on function public.scelte_elenco(), public.scelta_decidi(uuid, text) to authenticated;

insert into public.int_impostazioni (chiave, valore) select 'scelta_giorni', '3' where not exists (select 1 from public.int_impostazioni where chiave = 'scelta_giorni');
insert into public.int_impostazioni (chiave, valore) select 'scelta_mail', 'officina.paghera@gmail.com' where not exists (select 1 from public.int_impostazioni where chiave = 'scelta_mail');

-- Nella mail serale "Veicoli in officina" ricompaiono le domande senza risposta: _ing_controlli e _ingressi_riepilogo_testo
-- (tipo avviso 'scelta_scheda', migrazione scelte_schede_promemoria_serale del 28/12/2026).
