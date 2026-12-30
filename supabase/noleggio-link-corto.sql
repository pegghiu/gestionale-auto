-- 30/12/2026 (Gianluca): link dati cliente del noleggio piu' corto e anonimo; WhatsApp da Enrico (predefinito) o dall'officina, scelta prima dell'invio.
-- Migrazione noleggio_link_corto_e_whatsapp_officina (gia' applicata).
-- Il planner apre noleggio-dati.html#i=<dati>.<firma>.<telefono>.<firma wa>: la pagina registra la richiesta, riceve il codice corto e il testo, e fa scegliere da dove inviare.
alter table public.nol_richieste add column if not exists codice text;
create unique index if not exists nol_richieste_codice_key on public.nol_richieste (codice) where codice is not null;

create or replace function public._nol_testo(r public.nol_richieste) returns text language sql stable set search_path to 'public' as $f$
  select 'Buongiorno, per velocizzare il ritiro del veicolo a noleggio le chiediamo di inserire i suoi dati e le foto di patente e carta d''identità a questo link:'
    || E'\n\n' || 'https://pegghiu.github.io/gestionale-auto/n/#' || r.codice || E'\n\n'
    || case when r.dal is not null and r.al is not null then
         'Prenotazione: ritiro ' || to_char(r.dal, 'DD/MM/YYYY') || coalesce(' ore ' || nullif(r.extra->>'od', ''), '')
         || ', riconsegna ' || to_char(r.al, 'DD/MM/YYYY') || coalesce(' ore ' || nullif(r.extra->>'oa', ''), '') || '.' || E'\n'
         || 'Dallo stesso link può chiedere di cambiare date e orari.' || E'\n' else '' end
    || 'Grazie, Paghera Auto';
$f$;
revoke all on function public._nol_testo(public.nol_richieste) from public, anon, authenticated;

-- ufficio: registra la richiesta (stessa firma del link lungo) e restituisce codice corto, link e testo del messaggio
create or replace function public.nol_prepara(p_dati text, p_firma text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare a jsonb; r nol_richieste; v_cod text; i int; n int;
  alfabeto constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
begin
  a := nol_apri(p_dati, p_firma);
  if not coalesce((a->>'ok')::boolean, false) then return a; end if;
  select * into r from nol_richieste where token = a->>'token';
  if r.codice is null then
    for n in 1..8 loop
      v_cod := '';
      for i in 1..8 loop v_cod := v_cod || substr(alfabeto, 1 + (get_byte(gen_random_bytes(1), 0) % length(alfabeto)), 1); end loop;
      begin
        update nol_richieste set codice = v_cod where token = r.token and codice is null;
        exit;
      exception when unique_violation then v_cod := null;
      end;
    end loop;
    select * into r from nol_richieste where token = r.token;
    if r.codice is null then return jsonb_build_object('ok', false, 'errore', 'codice'); end if;
  end if;
  return jsonb_build_object('ok', true, 'codice', r.codice, 'link', 'https://pegghiu.github.io/gestionale-auto/n/#' || r.codice,
    'testo', _nol_testo(r), 'cliente', r.cliente, 'veicolo', r.veicolo, 'dal', r.dal, 'al', r.al, 'stato', r.stato,
    'pc_ultimo_contatto', (select ultimo_contatto from wa_config where id = 1));
end $f$;

-- cliente: apre con il codice corto
create or replace function public.nol_apri_codice(p_codice text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare r nol_richieste;
begin
  if p_codice is null or p_codice !~ '^[a-z0-9]{8}$' then return jsonb_build_object('ok', false, 'errore', 'link'); end if;
  select * into r from nol_richieste where codice = p_codice;
  if not found then return jsonb_build_object('ok', false, 'errore', 'link'); end if;
  if r.scade_il < now() then return jsonb_build_object('ok', false, 'errore', 'scaduto'); end if;
  return jsonb_build_object('ok', true, 'token', r.token, 'stato', r.stato, 'cliente', r.cliente, 'veicolo', r.veicolo, 'dal', r.dal, 'al', r.al,
    'ora_dal', r.extra->>'od', 'ora_al', r.extra->>'oa', 'occ', coalesce(r.extra->'occ', '[]'::jsonb));
end $f$;

-- ufficio: mette il messaggio nella coda del WhatsApp dell'officina (PC dell'ufficio). Il numero e' firmato dal planner, il testo lo compone il database.
create or replace function public.nol_wa_officina(p_dati text, p_firma text, p_numero text, p_firma_wa text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare a jsonb; r nol_richieste; v_testo text; v_id uuid;
begin
  if p_numero is null or p_numero !~ '^[0-9]{9,15}$' or p_firma_wa is null or p_firma_wa <> _nol_firma('wa|' || p_dati || '|' || p_numero) then
    return jsonb_build_object('ok', false, 'errore', 'numero');
  end if;
  a := nol_prepara(p_dati, p_firma);
  if not coalesce((a->>'ok')::boolean, false) then return a; end if;
  select * into r from nol_richieste where codice = a->>'codice';
  v_testo := _nol_testo(r);
  if exists (select 1 from wa_coda where numero = p_numero and richiesto_da = 'Planner noleggio' and stato in ('da_inviare', 'in_invio')
             and position(r.codice in testo) > 0 and created_at > now() - interval '10 minutes') then
    return jsonb_build_object('ok', true, 'gia', true, 'pc_ultimo_contatto', (select ultimo_contatto from wa_config where id = 1));
  end if;
  insert into wa_coda (cliente, numero, testo, richiesto_da, canale, stato)
  values (left(r.cliente, 120), p_numero, v_testo, 'Planner noleggio', 'whatsapp', 'da_inviare') returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'pc_ultimo_contatto', (select ultimo_contatto from wa_config where id = 1));
end $f$;

revoke all on function public.nol_prepara(text, text), public.nol_apri_codice(text), public.nol_wa_officina(text, text, text, text) from public;
grant execute on function public.nol_prepara(text, text), public.nol_apri_codice(text), public.nol_wa_officina(text, text, text, text) to anon, authenticated;
