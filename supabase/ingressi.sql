-- ============================================================
-- REGISTRO VEICOLI IN OFFICINA (ingresso.html) — Paghera Auto
-- Scopo: ogni veicolo che entra viene registrato (foto della targa) e ha
-- subito la sua scheda, cosi' nessuno si dimentica di farla.
--  - ingresso: chi riceve il veicolo (telefono, accesso operatore) o l'ufficio (login gestionale)
--  - la scheda: quella in bozza con la stessa targa, altrimenti ne nasce una nuova (stessa numerazione di sempre)
--  - controlli: ore segnate su un veicolo mai entrato, veicolo trovato al giro piazzale e non registrato,
--    veicolo non trovato al giro, ricambi arrivati per un veicolo non in officina, veicolo fermo senza ore,
--    giro piazzale non fatto. Finiscono in ingressi_avvisi e nel riepilogo serale al titolare.
-- Non cambia gli stati delle schede ne' le funzioni esistenti. Rieseguibile senza danni.
-- ============================================================

create table if not exists public.ingressi (
  id uuid primary key default gen_random_uuid(),
  targa text not null,
  entrato_at timestamptz not null default now(),
  registrato_da text not null,
  origine text not null default 'telefono' check (origine in ('telefono','ufficio','giro','ore')),
  foto text,                       -- percorso nel deposito privato "ingressi"
  targa_letta text,                -- cosa ha letto il sistema dalla foto (per vedere le correzioni a mano)
  km int,
  note text,
  scheda_id uuid,
  scheda_numero text,
  scheda_nuova boolean not null default false,
  visto_at timestamptz, visto_da text,          -- ultimo giro piazzale in cui e' stato visto
  uscito_at timestamptz, uscito_da text, uscita_motivo text
);
create unique index if not exists ingressi_aperti_idx on public.ingressi (targa) where uscito_at is null;
create index if not exists ingressi_entrato_idx on public.ingressi (entrato_at desc);
alter table public.ingressi enable row level security;
drop policy if exists ingressi_auth on public.ingressi;
create policy ingressi_auth on public.ingressi for select to authenticated using (true);

create table if not exists public.ingressi_avvisi (
  id uuid primary key default gen_random_uuid(),
  giorno date not null,
  tipo text not null check (tipo in ('ore_senza_ingresso','aggiunto_al_giro','non_trovato','ddt_senza_ingresso','fermo','giro_non_fatto')),
  targa text not null default '',
  testo text not null,
  created_at timestamptz not null default now(),
  inviato_at timestamptz,
  unique (giorno, tipo, targa)
);
alter table public.ingressi_avvisi enable row level security;
drop policy if exists ingressi_avvisi_auth on public.ingressi_avvisi;
create policy ingressi_avvisi_auth on public.ingressi_avvisi for select to authenticated using (true);

create table if not exists public.ingressi_giri (
  id uuid primary key default gen_random_uuid(),
  giorno date not null,
  fatto_da text not null,
  fatto_at timestamptz not null default now(),
  presenti int not null default 0, usciti int not null default 0, non_trovati int not null default 0, aggiunti int not null default 0
);
create index if not exists ingressi_giri_giorno_idx on public.ingressi_giri (giorno desc);
alter table public.ingressi_giri enable row level security;
drop policy if exists ingressi_giri_auth on public.ingressi_giri;
create policy ingressi_giri_auth on public.ingressi_giri for select to authenticated using (true);

-- Gli avvisi al titolare partono da questa data (messa in uso del gestionale). La pagina funziona da subito.
insert into public.int_impostazioni (chiave, valore) values ('ingressi_avvisi_dal', '2027-01-01') on conflict (chiave) do nothing;

-- deposito privato delle foto delle targhe: le carica la funzione edge, le vede solo l'ufficio (login gestionale)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ingressi', 'ingressi', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;
drop policy if exists ingressi_foto_lettura on storage.objects;
create policy ingressi_foto_lettura on storage.objects for select to authenticated using (bucket_id = 'ingressi');

-- ---------- funzioni interne ----------
create or replace function public._ing_chi(p_token uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori;
begin
  if p_token is not null then o := _op_da_token(p_token); return o.nome; end if;
  if auth.role() = 'authenticated' then return 'Ufficio'; end if;
  raise exception 'SESSIONE_NON_VALIDA';
end $$;

create or replace function public._ing_attivo() returns boolean
language sql stable security definer set search_path = public as $$
  select (now() at time zone 'Europe/Rome')::date >=
         coalesce((select valore::date from int_impostazioni where chiave = 'ingressi_avvisi_dal'), date '2027-01-01');
$$;

create or replace function public._ing_avviso(p_tipo text, p_targa text, p_testo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not _ing_attivo() then return; end if;
  insert into ingressi_avvisi (giorno, tipo, targa, testo)
  values ((now() at time zone 'Europe/Rome')::date, p_tipo, coalesce(p_targa, ''), left(p_testo, 400))
  on conflict (giorno, tipo, targa) do nothing;
end $$;

-- giorni lavorativi (lun-ven, tolti i festivi) passati dopo il giorno d fino a p_oggi compreso
create or replace function public._ing_giorni_lav(d date, p_oggi date) returns int
language sql stable set search_path = public as $$
  select count(*)::int from generate_series(d + 1, p_oggi, interval '1 day') g
   where extract(isodow from g) <= 5 and not _festivo(g::date);
$$;

create or replace function public._ing_entra(
  p_chi text, p_targa text, p_km int, p_note text, p_foto text, p_letta text, p_origine text
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_note text := left(trim(coalesce(p_note, '')), 500);
  v_letta text := nullif(upper(regexp_replace(coalesce(p_letta, ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_foto text := nullif(trim(coalesce(p_foto, '')), '');
  v_origine text := case when p_origine in ('telefono','ufficio','giro','ore') then p_origine else 'telefono' end;
  v_oggi date := (now() at time zone 'Europe/Rome')::date;
  v_anno text := to_char(now() at time zone 'Europe/Rome', 'YY');
  i record; s record; v_mod text := ''; v_next int; v_base text; v_nuova boolean := false; v_id uuid;
begin
  if length(v_targa) < 4 or length(v_targa) > 17 then
    return jsonb_build_object('ok', false, 'errore', 'Controlla la targa: non sembra completa.');
  end if;
  if p_km is not null and (p_km <= 0 or p_km > 2000000) then
    return jsonb_build_object('ok', false, 'errore', 'Controlla i km.');
  end if;
  if v_foto is not null and v_foto !~ '^[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.jpg$' then v_foto := null; end if;

  select * into i from ingressi where targa = v_targa and uscito_at is null;
  if found then
    update ingressi set visto_at = now(), visto_da = p_chi, foto = coalesce(foto, v_foto) where id = i.id;
    return jsonb_build_object('ok', true, 'gia', true, 'id', i.id, 'targa', v_targa, 'numero', i.scheda_numero,
                              'dal', to_char(i.entrato_at at time zone 'Europe/Rome', 'DD/MM HH24:MI'), 'da', i.registrato_da);
  end if;

  perform pg_advisory_xact_lock(hashtext('int_numerazione'));

  select * into s from rapportini where targa = v_targa and stato = 'bozza' order by created_at desc limit 1 for update;
  if not found then
    select trim(coalesce(a.marca, '') || ' ' || coalesce(a.modello, '')) into v_mod from veicoli_anagrafica a where a.targa = v_targa limit 1;
    select coalesce(max((regexp_match(numero_base, '^\d\d/(\d+)'))[1]::int), 0) + 1 into v_next
      from rapportini where numero_base like v_anno || '/%' and numero_base not like v_anno || '/R/%';
    v_base := v_anno || '/' || lpad(v_next::text, 4, '0');
    insert into rapportini (numero, numero_base, tipo, stato, data, targa, modello, km, tecnico, divisione, cliente_nome,
                            problema, note_interne, imponibile, iva, totale, rapportini_giornalieri)
    values (v_base, v_base, '', 'bozza', v_oggi, v_targa, coalesce(v_mod, ''), p_km, '', 'OFFICINA', '', v_note,
            'Creata dal registro ingressi (' || p_chi || ')'
              || case when v_targa ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then '' else ' — [Targa non standard: verificare formato/telaio]' end,
            0, 0, 0, '[]'::jsonb)
    returning * into s;
    v_nuova := true;
  else
    update rapportini set km = case when coalesce(km, 0) = 0 and p_km is not null then p_km else km end,
                          problema = case when coalesce(problema, '') = '' and v_note <> '' then v_note else problema end
     where id = s.id;
  end if;

  begin
    insert into ingressi (targa, registrato_da, origine, foto, targa_letta, km, note, scheda_id, scheda_numero, scheda_nuova)
    values (v_targa, p_chi, v_origine, v_foto, v_letta, p_km, nullif(v_note, ''), s.id, s.numero, v_nuova)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'errore', 'Questo veicolo è appena stato registrato da un collega.');
  end;

  if v_origine = 'giro' then
    perform _ing_avviso('aggiunto_al_giro', v_targa,
      v_targa || case when coalesce(s.modello, '') <> '' then ' ' || s.modello else '' end
      || ' — trovato da ' || p_chi || ' al giro piazzale, nessuno l''aveva registrato (scheda ' || s.numero || ')');
  end if;

  return jsonb_build_object('ok', true, 'gia', false, 'id', v_id, 'targa', v_targa, 'numero', s.numero, 'nuova', v_nuova,
                            'modello', coalesce(s.modello, ''));
end $$;

-- ---------- funzioni chiamate dalla pagina (token dell'operatore, oppure login del gestionale con p_token nullo) ----------
create or replace function public.ing_entra(
  p_token uuid, p_targa text, p_km int default null, p_note text default '', p_foto text default '', p_letta text default '', p_giro boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text;
begin
  v_chi := _ing_chi(p_token);
  return _ing_entra(v_chi, p_targa, p_km, p_note, p_foto, p_letta,
                    case when p_giro then 'giro' when p_token is null then 'ufficio' else 'telefono' end);
end $$;

create or replace function public.ing_esce(p_token uuid, p_id uuid, p_motivo text default '') returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text; n int;
begin
  v_chi := _ing_chi(p_token);
  update ingressi set uscito_at = now(), uscito_da = v_chi, uscita_motivo = nullif(left(trim(coalesce(p_motivo, '')), 200), '')
   where id = p_id and uscito_at is null;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', n > 0, 'errore', case when n = 0 then 'Questo veicolo risulta già uscito.' end);
end $$;

create or replace function public.ing_rientra(p_token uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text; i record;
begin
  v_chi := _ing_chi(p_token);
  select * into i from ingressi where id = p_id;
  if not found or i.uscito_at is null or i.uscita_motivo = 'annullato' then return jsonb_build_object('ok', false, 'errore', 'Niente da annullare.'); end if;
  if exists (select 1 from ingressi where targa = i.targa and uscito_at is null) then
    return jsonb_build_object('ok', false, 'errore', 'Il veicolo risulta già di nuovo in officina.');
  end if;
  update ingressi set uscito_at = null, uscito_da = null, uscita_motivo = null where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- ingresso registrato per sbaglio (targa errata): entro un'ora, da chi l'ha fatto (l'ufficio puo' sempre).
-- Se la scheda era nata con l'ingresso ed e' rimasta vuota, viene tolta.
create or replace function public.ing_annulla(p_token uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text; i record; v_tolta boolean := false;
begin
  v_chi := _ing_chi(p_token);
  select * into i from ingressi where id = p_id and uscito_at is null;
  if not found then return jsonb_build_object('ok', false, 'errore', 'Niente da annullare.'); end if;
  if v_chi <> 'Ufficio' and (i.registrato_da <> v_chi or i.entrato_at < now() - interval '1 hour') then
    return jsonb_build_object('ok', false, 'errore', 'Puoi annullare solo i tuoi ingressi dell''ultima ora. Chiedi all''ufficio.');
  end if;
  update ingressi set uscito_at = now(), uscito_da = v_chi, uscita_motivo = 'annullato' where id = p_id;
  if i.scheda_nuova and i.scheda_id is not null
     and not exists (select 1 from rapportini_giornalieri g where g.scheda_id = i.scheda_id)
     and not exists (select 1 from ddt_in_arrivo d where d.rapportino_id = i.scheda_id)
     and not exists (select 1 from ingressi x where x.scheda_id = i.scheda_id and x.id <> i.id and coalesce(x.uscita_motivo, '') <> 'annullato') then
    delete from rapportini where id = i.scheda_id and stato = 'bozza' and coalesce(totale, 0) = 0;
    v_tolta := found;
  end if;
  delete from ingressi_avvisi where targa = i.targa and giorno = (now() at time zone 'Europe/Rome')::date
     and tipo = 'aggiunto_al_giro' and inviato_at is null;
  return jsonb_build_object('ok', true, 'scheda_tolta', v_tolta);
end $$;

-- giro piazzale: i presenti vengono segnati come visti, gli usciti chiusi, quelli non spuntati segnalati al titolare
create or replace function public.ing_giro(p_token uuid, p_presenti uuid[], p_usciti uuid[]) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text; v_oggi date := (now() at time zone 'Europe/Rome')::date; np int; nu int; nn int := 0; na int; r record;
begin
  v_chi := _ing_chi(p_token);
  update ingressi set visto_at = now(), visto_da = v_chi
   where uscito_at is null and id = any(coalesce(p_presenti, '{}'::uuid[]));
  get diagnostics np = row_count;
  update ingressi set uscito_at = now(), uscito_da = v_chi, uscita_motivo = 'giro piazzale'
   where uscito_at is null and id = any(coalesce(p_usciti, '{}'::uuid[]));
  get diagnostics nu = row_count;
  for r in select i.*, coalesce(s.modello, '') as modello from ingressi i left join rapportini s on s.id = i.scheda_id
            where i.uscito_at is null and not (i.id = any(coalesce(p_presenti, '{}'::uuid[]))) loop
    nn := nn + 1;
    perform _ing_avviso('non_trovato', r.targa,
      r.targa || case when r.modello <> '' then ' ' || r.modello else '' end || ' — risulta in officina dal '
      || to_char(r.entrato_at at time zone 'Europe/Rome', 'DD/MM') || ' ma ' || v_chi || ' non l''ha trovato al giro piazzale (scheda ' || coalesce(r.scheda_numero, '?') || ')');
  end loop;
  select count(*) into na from ingressi where origine = 'giro' and (entrato_at at time zone 'Europe/Rome')::date = v_oggi
     and coalesce(uscita_motivo, '') <> 'annullato';
  insert into ingressi_giri (giorno, fatto_da, presenti, usciti, non_trovati, aggiunti) values (v_oggi, v_chi, np, nu, nn, na);
  delete from ingressi_avvisi where giorno = v_oggi and tipo = 'giro_non_fatto' and inviato_at is null;
  return jsonb_build_object('ok', true, 'presenti', np, 'usciti', nu, 'non_trovati', nn, 'aggiunti', na);
end $$;

create or replace function public.ing_dati(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text; v_uff boolean; v_oggi date := (now() at time zone 'Europe/Rome')::date;
begin
  v_chi := _ing_chi(p_token);
  v_uff := p_token is null;
  return jsonb_build_object(
    'chi', v_chi, 'ufficio', v_uff,
    'veicoli', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', i.id, 'targa', i.targa, 'modello', coalesce(s.modello, ''), 'cliente', coalesce(s.cliente_nome, ''),
          'numero', coalesce(s.numero, i.scheda_numero), 'scheda_id', i.scheda_id, 'problema', coalesce(s.problema, i.note, ''),
          'entrato', to_char(i.entrato_at at time zone 'Europe/Rome', 'DD/MM HH24:MI'),
          'giorni', v_oggi - (i.entrato_at at time zone 'Europe/Rome')::date,
          'da', i.registrato_da, 'origine', i.origine,
          'foto', case when v_uff then i.foto end,
          'mio', i.registrato_da = v_chi and i.entrato_at > now() - interval '1 hour',
          'visto_oggi', coalesce((i.visto_at at time zone 'Europe/Rome')::date = v_oggi, false),
          'ore', coalesce(o.ore, 0), 'ultimo', to_char(o.ultimo, 'DD/MM'),
          'fermo', _ing_giorni_lav(greatest((i.entrato_at at time zone 'Europe/Rome')::date, coalesce(o.ultimo, date '2000-01-01')), v_oggi)
        ) order by i.entrato_at desc), '[]'::jsonb)
      from ingressi i
      left join rapportini s on s.id = i.scheda_id
      left join lateral (select sum(g.h_totali) as ore, max(g.data) filter (where jsonb_array_length(g.ore) > 0) as ultimo
                           from rapportini_giornalieri g where g.scheda_id = i.scheda_id and g.stato_sync = 'attivo') o on true
     where i.uscito_at is null),
    'giro', (select jsonb_build_object('da', g.fatto_da, 'ora', to_char(g.fatto_at at time zone 'Europe/Rome', 'HH24:MI'),
                                       'presenti', g.presenti, 'usciti', g.usciti, 'non_trovati', g.non_trovati, 'aggiunti', g.aggiunti)
               from ingressi_giri g where g.giorno = v_oggi order by g.fatto_at desc limit 1),
    'avvisi', case when v_uff then (select coalesce(jsonb_agg(jsonb_build_object('giorno', to_char(a.giorno, 'DD/MM'), 'tipo', a.tipo, 'testo', a.testo)
                                                    order by a.created_at desc), '[]'::jsonb)
                                      from ingressi_avvisi a where a.giorno > v_oggi - 7) else '[]'::jsonb end,
    'avvisi_dal', (select valore from int_impostazioni where chiave = 'ingressi_avvisi_dal')
  );
end $$;

-- ---------- ore segnate su un veicolo mai entrato: lo registro da solo e lo segnalo ----------
create or replace function public._ing_da_ore() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare s record; v_chi text;
begin
  begin
    if jsonb_array_length(coalesce(new.ore, '[]'::jsonb)) = 0 then return new; end if;
    if new.data <> (now() at time zone 'Europe/Rome')::date then return new; end if;
    if coalesce(new.note, '') like 'Presa e riconsegna%' then return new; end if;
    select * into s from rapportini where id = new.scheda_id;
    if not found or s.stato not in ('bozza', 'aperta') or length(coalesce(s.targa, '')) < 4 then return new; end if;
    if exists (select 1 from ingressi where targa = s.targa and uscito_at is null) then return new; end if;
    v_chi := coalesce(nullif(trim(new.tecnico), ''), 'officina');
    insert into ingressi (targa, registrato_da, origine, scheda_id, scheda_numero, km)
    values (s.targa, v_chi, 'ore', s.id, s.numero, nullif(new.km, 0));
    perform _ing_avviso('ore_senza_ingresso', s.targa,
      s.targa || case when coalesce(s.modello, '') <> '' then ' ' || s.modello else '' end
      || ' — ' || v_chi || ' ha segnato ore alle ' || to_char(now() at time zone 'Europe/Rome', 'HH24:MI')
      || ' ma nessuno aveva registrato l''ingresso (scheda ' || s.numero || ')');
  exception when others then
    null;   -- il registro ingressi non deve mai bloccare la registrazione delle ore
  end;
  return new;
end $$;
drop trigger if exists trg_ing_da_ore on public.rapportini_giornalieri;
create trigger trg_ing_da_ore after insert on public.rapportini_giornalieri
  for each row execute function public._ing_da_ore();

-- ---------- controlli di fine giornata ----------
create or replace function public._ing_controlli() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare v_oggi date := (now() at time zone 'Europe/Rome')::date; v_ora time := (now() at time zone 'Europe/Rome')::time;
        r record; n int := 0; v_lav boolean;
begin
  if not _ing_attivo() then return 0; end if;
  v_lav := extract(isodow from v_oggi) <= 5 and not _festivo(v_oggi);

  -- veicolo fermo: in officina e senza ore segnate da 2 giorni lavorativi o piu'
  for r in
    select i.targa, i.scheda_numero, coalesce(s.modello, '') as modello, (i.entrato_at at time zone 'Europe/Rome')::date as dal, o.ultimo
      from ingressi i left join rapportini s on s.id = i.scheda_id
      left join lateral (select max(g.data) filter (where jsonb_array_length(g.ore) > 0) as ultimo
                           from rapportini_giornalieri g where g.scheda_id = i.scheda_id and g.stato_sync = 'attivo') o on true
     where i.uscito_at is null
       and _ing_giorni_lav(greatest((i.entrato_at at time zone 'Europe/Rome')::date, coalesce(o.ultimo, date '2000-01-01')), v_oggi) >= 2
  loop
    perform _ing_avviso('fermo', r.targa, r.targa || case when r.modello <> '' then ' ' || r.modello else '' end
      || ' — in officina dal ' || to_char(r.dal, 'DD/MM') || ', '
      || case when r.ultimo is null then 'nessuna ora segnata' else 'ultime ore segnate il ' || to_char(r.ultimo, 'DD/MM') end
      || ' (scheda ' || coalesce(r.scheda_numero, '?') || ')');
    n := n + 1;
  end loop;

  -- ricambi arrivati oggi per un veicolo che non risulta in officina
  for r in
    select d.targa_estratta as targa, count(*) as quanti, max(d.ddt_estratto ->> 'fornitore') as fornitore
      from ddt_in_arrivo d
     where (d.created_at at time zone 'Europe/Rome')::date = v_oggi
       and d.stato in ('da_confermare', 'confermato')
       and coalesce(d.targa_estratta, '') ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$'
       and coalesce(d.ddt_estratto ->> 'tipo_movimento', '') not ilike '%reso%'
       and not exists (select 1 from ingressi i where i.targa = d.targa_estratta
                        and (i.uscito_at is null or i.uscito_at > now() - interval '3 days'))
     group by d.targa_estratta
  loop
    perform _ing_avviso('ddt_senza_ingresso', r.targa, r.targa || ' — arrivati ricambi oggi'
      || case when coalesce(r.fornitore, '') <> '' then ' (' || left(r.fornitore, 40) || ')' else '' end
      || ' ma il veicolo non risulta in officina: da registrare, oppure ricambi ordinati in anticipo');
    n := n + 1;
  end loop;

  -- giro piazzale non fatto (giorni lavorativi, dopo le 18)
  if v_lav and v_ora >= time '18:00' and not exists (select 1 from ingressi_giri where giorno = v_oggi) then
    perform _ing_avviso('giro_non_fatto', '', 'Oggi nessuno ha fatto il giro piazzale: i veicoli non registrati non sono stati cercati.');
    n := n + 1;
  end if;
  return n;
end $$;

-- testo del riepilogo serale per il titolare (lo manda per mail un'attivita' programmata). NULL se non c'e' nulla da dire.
create or replace function public._ingressi_riepilogo_testo() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v_txt text := ''; v_n int; r record; v_tit text; v_dentro text;
begin
  perform _ing_controlli();
  select count(*) into v_n from ingressi_avvisi where inviato_at is null;
  if v_n = 0 then return null; end if;
  for r in
    select a.tipo, string_agg('- ' || case when a.giorno <> (now() at time zone 'Europe/Rome')::date then '[' || to_char(a.giorno, 'DD/MM') || '] ' else '' end || a.testo,
                              E'\n' order by a.created_at) as righe
      from ingressi_avvisi a where a.inviato_at is null
     group by a.tipo
     order by array_position(array['ore_senza_ingresso','aggiunto_al_giro','non_trovato','ddt_senza_ingresso','fermo','giro_non_fatto'], a.tipo)
  loop
    v_tit := case r.tipo
      when 'ore_senza_ingresso' then 'LAVORATI SENZA REGISTRARE L''INGRESSO'
      when 'aggiunto_al_giro' then 'TROVATI AL GIRO PIAZZALE, NON REGISTRATI'
      when 'non_trovato' then 'IN LISTA MA NON TROVATI AL GIRO PIAZZALE'
      when 'ddt_senza_ingresso' then 'RICAMBI ARRIVATI PER VEICOLI NON IN OFFICINA'
      when 'fermo' then 'FERMI SENZA ORE DA 2 GIORNI LAVORATIVI O PIU'''
      else 'GIRO PIAZZALE' end;
    v_txt := v_txt || v_tit || E'\n' || r.righe || E'\n\n';
  end loop;
  select string_agg('- ' || i.targa || case when coalesce(s.modello, '') <> '' then ' ' || s.modello else '' end
           || ', dal ' || to_char(i.entrato_at at time zone 'Europe/Rome', 'DD/MM')
           || ', ' || case when coalesce(o.ore, 0) > 0 then _hh(o.ore) || ' h segnate' else 'nessuna ora' end
           || ' (scheda ' || coalesce(i.scheda_numero, '?') || ')', E'\n' order by i.entrato_at)
    into v_dentro
    from ingressi i left join rapportini s on s.id = i.scheda_id
    left join lateral (select sum(g.h_totali) as ore from rapportini_giornalieri g where g.scheda_id = i.scheda_id and g.stato_sync = 'attivo') o on true
   where i.uscito_at is null;
  return 'VEICOLI IN OFFICINA - ' || to_char(now() at time zone 'Europe/Rome', 'DD/MM/YYYY') || ' - ' || v_n
      || case when v_n = 1 then ' segnalazione' else ' segnalazioni' end || E'\n\n' || v_txt
      || 'IN OFFICINA ADESSO: ' || (select count(*) from ingressi where uscito_at is null) || E'\n' || coalesce(v_dentro, '- nessun veicolo registrato');
end $$;

create or replace function public._ingressi_segna_inviati() returns int
language sql security definer set search_path = public as $$
  with u as (update ingressi_avvisi set inviato_at = now() where inviato_at is null returning 1) select count(*)::int from u;
$$;

-- ---------- per la funzione edge "ingressi" (solo ruolo di servizio) ----------
create or replace function public._ing_op_token(p_token uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori;
begin o := _op_da_token(p_token); return o.nome; end $$;

-- promemoria del giro piazzale: lun-ven non festivi, tra le 17:15 e le 17:45, una volta al giorno, solo se il giro non e' fatto
create or replace function public._ing_giro_da_avvisare() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_ora time := (now() at time zone 'Europe/Rome')::time; v_oggi date := (now() at time zone 'Europe/Rome')::date;
begin
  if not _ing_attivo() or extract(isodow from v_oggi) > 5 or _festivo(v_oggi) then return '[]'::jsonb; end if;
  if v_ora < time '17:15' or v_ora >= time '17:45' then return '[]'::jsonb; end if;
  if exists (select 1 from ingressi_giri where giorno = v_oggi) then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('operatore', t.nome, 'iscrizioni', t.subs)), '[]'::jsonb)
    from (select o.nome, (select jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'keys', jsonb_build_object('p256dh', p.p256dh, 'auth', p.auth)))
                            from push_iscrizioni p where p.operatore = o.nome) as subs
            from operatori o
           where o.attivo and not exists (select 1 from push_inviati x where x.operatore = 'giro:' || o.nome and x.giorno = v_oggi)) t
   where t.subs is not null);
end $$;

-- foto piu' vecchie di 120 giorni: la funzione edge le toglie dal deposito
create or replace function public._ing_foto_vecchie() returns text[]
language sql security definer set search_path = public as $$
  select coalesce(array_agg(foto), '{}') from (select foto from ingressi where foto is not null and entrato_at < now() - interval '120 days' limit 50) t;
$$;
create or replace function public._ing_foto_tolte(p_foto text[]) returns void
language sql security definer set search_path = public as $$
  update ingressi set foto = null where foto = any(p_foto);
$$;

-- ---------- permessi ----------
revoke all on function public._ing_chi(uuid) from public, anon, authenticated;
revoke all on function public._ing_attivo() from public, anon, authenticated;
revoke all on function public._ing_avviso(text, text, text) from public, anon, authenticated;
revoke all on function public._ing_entra(text, text, int, text, text, text, text) from public, anon, authenticated;
revoke all on function public._ing_da_ore() from public, anon, authenticated;
revoke all on function public._ing_controlli() from public, anon, authenticated;
revoke all on function public._ingressi_riepilogo_testo() from public, anon, authenticated;
revoke all on function public._ingressi_segna_inviati() from public, anon, authenticated;
revoke all on function public._ing_op_token(uuid) from public, anon, authenticated;
revoke all on function public._ing_giro_da_avvisare() from public, anon, authenticated;
revoke all on function public._ing_foto_vecchie() from public, anon, authenticated;
revoke all on function public._ing_foto_tolte(text[]) from public, anon, authenticated;
grant execute on function public._ing_op_token(uuid) to service_role;
grant execute on function public._ing_giro_da_avvisare() to service_role;
grant execute on function public._ing_foto_vecchie() to service_role;
grant execute on function public._ing_foto_tolte(text[]) to service_role;
grant execute on function public.ing_entra(uuid, text, int, text, text, text, boolean) to anon, authenticated;
grant execute on function public.ing_esce(uuid, uuid, text) to anon, authenticated;
grant execute on function public.ing_rientra(uuid, uuid) to anon, authenticated;
grant execute on function public.ing_annulla(uuid, uuid) to anon, authenticated;
grant execute on function public.ing_giro(uuid, uuid[], uuid[]) to anon, authenticated;
grant execute on function public.ing_dati(uuid) to anon, authenticated;

-- ---------- promemoria giro: pg_cron chiama la funzione edge ogni 15 minuti, lun-ven, 15:00-16:45 UTC ----------
-- (copre le 17:15-17:45 italiane con ora solare e legale; l'ora giusta la decide _ing_giro_da_avvisare)
select cron.unschedule(jobid) from cron.job where jobname = 'promemoria-giro';
select cron.schedule('promemoria-giro', '*/15 15-16 * * 1-5', $c$select net.http_post(
  url := 'https://iztrrgqkzsovorcmixum.supabase.co/functions/v1/ingressi',
  headers := '{"Content-Type":"application/json","Authorization":"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml6dHJyZ3FrenNvdm9yY21peHVtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQyMDI3NzMsImV4cCI6MjA4OTc3ODc3M30.3IyUCDpFs9x_iSi5C4asodt5_O3F_cwgdb3eBkoQh3U"}'::jsonb,
  body := '{"action":"giro"}'::jsonb)$c$);

-- ============================================================
-- AGGIUNTA (27/12/2026): ingresso anche per nome cliente e relativo veicolo
--  - ing_cerca: cerca nell'anagrafica per nome/cognome/ragione sociale (o pezzo di targa) e mostra i veicoli del cliente
--  - l'ingresso scrive il cliente sulla scheda (dall'anagrafica della targa, oppure quello scelto o scritto a mano)
--  - un veicolo nuovo di un cliente gia' in anagrafica viene aggiunto all'anagrafica veicoli
-- ============================================================
drop function if exists public.ing_entra(uuid, text, int, text, text, text, boolean);
drop function if exists public._ing_entra(text, text, int, text, text, text, text);

create or replace function public._cli_nome(c public.clienti) returns text
language sql immutable set search_path = public as $$
  select coalesce(nullif(trim(c.ragione_sociale), ''), nullif(trim(coalesce(c.cognome, '') || ' ' || coalesce(c.nome, '')), ''), '');
$$;

create or replace function public._ing_entra(
  p_chi text, p_targa text, p_km int, p_note text, p_foto text, p_letta text, p_origine text, p_cliente_id uuid, p_cliente text
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_note text := left(trim(coalesce(p_note, '')), 500);
  v_letta text := nullif(upper(regexp_replace(coalesce(p_letta, ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_foto text := nullif(trim(coalesce(p_foto, '')), '');
  v_origine text := case when p_origine in ('telefono','ufficio','giro','ore') then p_origine else 'telefono' end;
  v_oggi date := (now() at time zone 'Europe/Rome')::date;
  v_anno text := to_char(now() at time zone 'Europe/Rome', 'YY');
  i record; s record; a record; c public.clienti;
  v_mod text := ''; v_cli text := ''; v_cli_id uuid; v_in_anag boolean := false;
  v_next int; v_base text; v_nuova boolean := false; v_id uuid;
begin
  if length(v_targa) < 4 or length(v_targa) > 17 then
    return jsonb_build_object('ok', false, 'errore', 'Controlla la targa: non sembra completa.');
  end if;
  if p_km is not null and (p_km <= 0 or p_km > 2000000) then
    return jsonb_build_object('ok', false, 'errore', 'Controlla i km.');
  end if;
  if v_foto is not null and v_foto !~ '^[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.jpg$' then v_foto := null; end if;

  select * into i from ingressi where targa = v_targa and uscito_at is null;
  if found then
    update ingressi set visto_at = now(), visto_da = p_chi, foto = coalesce(foto, v_foto) where id = i.id;
    return jsonb_build_object('ok', true, 'gia', true, 'id', i.id, 'targa', v_targa, 'numero', i.scheda_numero,
                              'dal', to_char(i.entrato_at at time zone 'Europe/Rome', 'DD/MM HH24:MI'), 'da', i.registrato_da);
  end if;

  -- veicolo e cliente: prima l'anagrafica della targa, poi il cliente scelto dalla ricerca, poi il nome scritto a mano
  select trim(coalesce(v.marca, '') || ' ' || coalesce(v.modello, '')) as modello, v.cliente_id into a from veicoli_anagrafica v where v.targa = v_targa limit 1;
  if found then v_in_anag := true; v_mod := coalesce(a.modello, ''); v_cli_id := a.cliente_id; end if;
  if v_cli_id is null then v_cli_id := p_cliente_id; end if;
  if v_cli_id is not null then
    select * into c from clienti where id = v_cli_id;
    if found then v_cli := _cli_nome(c); else v_cli_id := null; end if;
  end if;
  if v_cli = '' then v_cli := left(trim(coalesce(p_cliente, '')), 120); end if;

  perform pg_advisory_xact_lock(hashtext('int_numerazione'));

  select * into s from rapportini where targa = v_targa and stato = 'bozza' order by created_at desc limit 1 for update;
  if not found then
    select coalesce(max((regexp_match(numero_base, '^\d\d/(\d+)'))[1]::int), 0) + 1 into v_next
      from rapportini where numero_base like v_anno || '/%' and numero_base not like v_anno || '/R/%';
    v_base := v_anno || '/' || lpad(v_next::text, 4, '0');
    insert into rapportini (numero, numero_base, tipo, stato, data, targa, modello, km, tecnico, divisione, cliente_id, cliente_nome,
                            problema, note_interne, imponibile, iva, totale, rapportini_giornalieri)
    values (v_base, v_base, '', 'bozza', v_oggi, v_targa, v_mod, p_km, '', 'OFFICINA', v_cli_id, v_cli, v_note,
            'Creata dal registro ingressi (' || p_chi || ')'
              || case when v_targa ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then '' else ' — [Targa non standard: verificare formato/telaio]' end,
            0, 0, 0, '[]'::jsonb)
    returning * into s;
    v_nuova := true;
  else
    update rapportini set km = case when coalesce(km, 0) = 0 and p_km is not null then p_km else km end,
                          problema = case when coalesce(problema, '') = '' and v_note <> '' then v_note else problema end,
                          modello = case when coalesce(modello, '') = '' then v_mod else modello end,
                          cliente_nome = case when coalesce(cliente_nome, '') = '' then v_cli else cliente_nome end,
                          cliente_id = case when cliente_id is null and coalesce(cliente_nome, '') = '' then v_cli_id else cliente_id end
     where id = s.id
    returning * into s;
  end if;

  begin
    insert into ingressi (targa, registrato_da, origine, foto, targa_letta, km, note, scheda_id, scheda_numero, scheda_nuova)
    values (v_targa, p_chi, v_origine, v_foto, v_letta, p_km, nullif(v_note, ''), s.id, s.numero, v_nuova)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'errore', 'Questo veicolo è appena stato registrato da un collega.');
  end;

  -- veicolo nuovo di un cliente dell'anagrafica: lo aggiungo ai suoi veicoli
  if not v_in_anag and v_cli_id is not null then
    insert into veicoli_anagrafica (targa, cliente_id, fonte) values (v_targa, v_cli_id, 'registro_ingressi') on conflict (targa) do nothing;
  end if;

  if v_origine = 'giro' then
    perform _ing_avviso('aggiunto_al_giro', v_targa,
      v_targa || case when coalesce(s.modello, '') <> '' then ' ' || s.modello else '' end
      || ' — trovato da ' || p_chi || ' al giro piazzale, nessuno l''aveva registrato (scheda ' || s.numero || ')');
  end if;

  return jsonb_build_object('ok', true, 'gia', false, 'id', v_id, 'targa', v_targa, 'numero', s.numero, 'nuova', v_nuova,
                            'modello', coalesce(s.modello, ''), 'cliente', coalesce(s.cliente_nome, ''));
end $$;

create or replace function public.ing_entra(
  p_token uuid, p_targa text, p_km int default null, p_note text default '', p_foto text default '', p_letta text default '',
  p_giro boolean default false, p_cliente_id uuid default null, p_cliente text default ''
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text;
begin
  v_chi := _ing_chi(p_token);
  return _ing_entra(v_chi, p_targa, p_km, p_note, p_foto, p_letta,
                    case when p_giro then 'giro' when p_token is null then 'ufficio' else 'telefono' end, p_cliente_id, p_cliente);
end $$;

-- ricerca per cliente: ogni parola scritta deve comparire nel nome (o essere un pezzo di targa di un suo veicolo).
-- Restituisce solo nome, comune e veicoli: niente telefoni, indirizzi o dati fiscali.
create or replace function public.ing_cerca(p_token uuid, p_testo text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text; v_t text := lower(trim(regexp_replace(coalesce(p_testo, ''), '[%_\\]', ' ', 'g'))); v_parole text[]; v_targa text;
begin
  v_chi := _ing_chi(p_token);
  if length(v_t) < 3 then return jsonb_build_object('ok', true, 'clienti', '[]'::jsonb); end if;
  v_parole := (select array_agg(w) from unnest(regexp_split_to_array(v_t, '\s+')) w where length(w) >= 2);
  v_targa := upper(regexp_replace(v_t, '[^a-z0-9]', '', 'g'));
  return jsonb_build_object('ok', true, 'clienti', (
    select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'nome', q.nome, 'comune', coalesce(q.comune, ''),
             'veicoli', q.veicoli, 'altri', greatest(q.n - 12, 0)) order by q.per_targa desc, q.nome), '[]'::jsonb)
    from (
      select c.id, _cli_nome(c) as nome, c.comune, m.per_targa,
             (select count(*) from veicoli_anagrafica v where v.cliente_id = c.id) as n,
             (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
                select jsonb_build_object('targa', v.targa, 'modello', trim(coalesce(v.marca, '') || ' ' || coalesce(v.modello, '')),
                                          'dentro', exists (select 1 from ingressi i where i.targa = v.targa and i.uscito_at is null)) as x
                  from veicoli_anagrafica v where v.cliente_id = c.id
                 order by (length(v_targa) >= 4 and v.targa like '%' || v_targa || '%') desc, v.updated_at desc nulls last, v.targa limit 12) t) as veicoli
        from clienti c
        cross join lateral (select
            (select bool_and(lower(coalesce(c.ragione_sociale, '') || ' ' || coalesce(c.cognome, '') || ' ' || coalesce(c.nome, '')) like '%' || w || '%') from unnest(v_parole) w) as per_nome,
            (length(v_targa) >= 4 and exists (select 1 from veicoli_anagrafica v where v.cliente_id = c.id and v.targa like '%' || v_targa || '%')) as per_targa) m
       where coalesce(m.per_nome, false) or m.per_targa
       order by m.per_targa desc, _cli_nome(c) limit 10) q));
end $$;

revoke all on function public._cli_nome(public.clienti) from public, anon, authenticated;
revoke all on function public._ing_entra(text, text, int, text, text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.ing_entra(uuid, text, int, text, text, text, boolean, uuid, text) to anon, authenticated;
grant execute on function public.ing_cerca(uuid, text) to anon, authenticated;

-- ============================================================
-- AGGIUNTA 2 (27/12/2026): foto di targa, telaio o libretto; veicoli in vendita; dati per l'ordine ricambi
--  - la foto puo' essere della targa, del numero di telaio o del libretto: la funzione edge legge targa, telaio, modello, motore, kW
--  - veicolo senza targa (in vendita): vale il telaio; se il telaio e' in anagrafica si usa la sua targa
--  - "in vendita": la scheda nuova nasce sulla commessa VENDITE (numero con -V)
--  - telaio, motore, kW e data di immatricolazione restano sull'ingresso, nelle note interne della scheda e, se mancavano, in anagrafica
-- ============================================================
alter table public.ingressi add column if not exists telaio text, add column if not exists motore text, add column if not exists kw numeric,
  add column if not exists immatricolazione date;
drop function if exists public.ing_entra(uuid, text, int, text, text, text, boolean, uuid, text);

create or replace function public.ing_entra(
  p_token uuid, p_targa text, p_km int default null, p_note text default '', p_foto text default '', p_letta text default '',
  p_giro boolean default false, p_cliente_id uuid default null, p_cliente text default '',
  p_vendita boolean default false, p_telaio text default '', p_motore text default '', p_kw numeric default null, p_immatricolazione text default ''
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_chi text; r jsonb; v_id uuid; v_scheda uuid; v_pref text; v_num text; v_dati text;
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_tel text := upper(regexp_replace(coalesce(p_telaio, ''), '[^A-Za-z0-9]', '', 'g'));
  v_mot text := nullif(left(trim(coalesce(p_motore, '')), 40), '');
  v_kw numeric := case when p_kw between 1 and 2000 then p_kw end;
  v_imm date; av record;
begin
  v_chi := _ing_chi(p_token);
  begin
    if coalesce(p_immatricolazione, '') ~ '^\d{4}-\d{2}-\d{2}$' then v_imm := p_immatricolazione::date; end if;
    if v_imm < date '1950-01-01' or v_imm > current_date then v_imm := null; end if;
  exception when others then v_imm := null; end;
  if length(v_tel) <> 17 then v_tel := ''; end if;
  if length(v_targa) < 4 and v_tel <> '' then
    v_targa := coalesce((select a.targa from veicoli_anagrafica a where upper(a.telaio) = v_tel limit 1), v_tel);
  end if;
  r := _ing_entra(v_chi, v_targa, p_km, p_note, p_foto, p_letta,
                  case when p_giro then 'giro' when p_token is null then 'ufficio' else 'telefono' end, p_cliente_id, p_cliente);
  if not coalesce((r ->> 'ok')::boolean, false) then return r; end if;
  if coalesce((r ->> 'gia')::boolean, false) then
    select v.telaio, v.motore, v.data_immatricolazione into av from veicoli_anagrafica v where v.targa = r ->> 'targa';
    return r || jsonb_build_object('telaio', coalesce(av.telaio, ''), 'motore', coalesce(av.motore, ''), 'immatricolazione', coalesce(to_char(av.data_immatricolazione, 'DD/MM/YYYY'), ''));
  end if;
  v_id := (r ->> 'id')::uuid;
  if v_tel = v_targa then v_tel := ''; end if;      -- veicolo senza targa: il telaio e' gia' al posto della targa
  update ingressi set telaio = nullif(v_tel, ''), motore = v_mot, kw = v_kw, immatricolazione = v_imm where id = v_id returning scheda_id into v_scheda;
  v_dati := concat_ws(' · ', case when v_tel <> '' then 'Telaio ' || v_tel end, case when v_mot is not null then 'Motore ' || v_mot end,
                      case when v_kw is not null then trim(to_char(v_kw, 'FM9990.##'), '.') || ' kW' end,
                      case when v_imm is not null then 'Immatricolato il ' || to_char(v_imm, 'DD/MM/YYYY') end);
  if v_dati <> '' then
    update rapportini set note_interne = coalesce(note_interne, '') || ' — ' || v_dati where id = v_scheda;
    update veicoli_anagrafica set telaio = coalesce(nullif(telaio, ''), nullif(v_tel, '')), motore = coalesce(nullif(motore, ''), v_mot),
                                  data_immatricolazione = coalesce(data_immatricolazione, v_imm)
     where targa = r ->> 'targa';
  end if;
  if p_vendita and coalesce((r ->> 'nuova')::boolean, false) then
    select prefisso into v_pref from divisioni where codice = 'VENDITE' and attivo;
    if found then
      update rapportini set divisione = 'VENDITE', numero = numero_base || case when coalesce(v_pref, '') <> '' then '-' || v_pref else '' end,
                            cliente_nome = case when coalesce(cliente_nome, '') = '' then 'VENDITE' else cliente_nome end
       where id = v_scheda returning numero into v_num;
      update ingressi set scheda_numero = v_num where id = v_id;
      r := r || jsonb_build_object('numero', v_num);
    end if;
  end if;
  -- dati del veicolo per il messaggio al ricambista: quelli appena letti, altrimenti quelli dell'anagrafica
  select v.telaio, v.motore, v.data_immatricolazione into av from veicoli_anagrafica v where v.targa = r ->> 'targa';
  return r || jsonb_build_object('telaio', coalesce(nullif(v_tel, ''), av.telaio, ''), 'motore', coalesce(v_mot, av.motore, ''),
    'kw', v_kw, 'immatricolazione', coalesce(to_char(coalesce(v_imm, av.data_immatricolazione), 'DD/MM/YYYY'), ''));
end $$;
grant execute on function public.ing_entra(uuid, text, int, text, text, text, boolean, uuid, text, boolean, text, text, numeric, text) to anon, authenticated;

-- ============================================================
-- AGGIUNTA 3 (27/12/2026): ordine ricambi anche senza ingresso (lavori da fare piu' avanti) e registro delle richieste
--  - ingressi_ordini: ogni richiesta ricambi mandata al ricambista dalla pagina (targa, ricambi, chi, se il veicolo era in officina)
--  - ing_veicolo: dati di anagrafica per comporre il messaggio senza registrare l'ingresso
--  - un ordine fatto negli ultimi 45 giorni spegne la segnalazione "ricambi arrivati per veicolo non in officina"
-- ============================================================
create table if not exists public.ingressi_ordini (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  chi text not null,
  targa text not null,
  telaio text, modello text,
  ricambi text not null default '',
  in_officina boolean not null default false,
  foto text
);
create index if not exists ingressi_ordini_targa_idx on public.ingressi_ordini (targa, created_at desc);
alter table public.ingressi_ordini enable row level security;
drop policy if exists ingressi_ordini_auth on public.ingressi_ordini;
create policy ingressi_ordini_auth on public.ingressi_ordini for select to authenticated using (true);

create or replace function public.ing_veicolo(p_token uuid, p_targa text, p_telaio text default '') returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text; av record;
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_tel text := upper(regexp_replace(coalesce(p_telaio, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  v_chi := _ing_chi(p_token);
  if length(v_tel) <> 17 then v_tel := ''; end if;
  if length(v_targa) < 4 and v_tel <> '' then
    v_targa := coalesce((select v.targa from veicoli_anagrafica v where upper(v.telaio) = v_tel limit 1), v_tel);
  end if;
  if length(v_targa) < 4 or length(v_targa) > 17 then
    return jsonb_build_object('ok', false, 'errore', 'Controlla la targa: non sembra completa.');
  end if;
  select trim(coalesce(v.marca, '') || ' ' || coalesce(v.modello, '')) as modello, v.telaio, v.motore, v.data_immatricolazione
    into av from veicoli_anagrafica v where v.targa = v_targa;
  return jsonb_build_object('ok', true, 'targa', v_targa, 'modello', coalesce(av.modello, ''),
    'telaio', coalesce(nullif(av.telaio, ''), case when v_tel <> v_targa then v_tel else '' end, ''), 'motore', coalesce(av.motore, ''),
    'immatricolazione', coalesce(to_char(av.data_immatricolazione, 'DD/MM/YYYY'), ''),
    'dentro', exists (select 1 from ingressi i where i.targa = v_targa and i.uscito_at is null),
    'gia_ordinato', (select coalesce(jsonb_agg(jsonb_build_object('quando', to_char(o.created_at at time zone 'Europe/Rome', 'DD/MM'), 'chi', o.chi, 'ricambi', o.ricambi)
                                              order by o.created_at desc), '[]'::jsonb)
                       from (select * from ingressi_ordini where targa = v_targa and created_at > now() - interval '60 days' order by created_at desc limit 5) o));
end $$;

create or replace function public.ing_ordine(p_token uuid, p_targa text, p_ricambi text, p_foto text default '', p_telaio text default '', p_modello text default '') returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text; v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_foto text := nullif(trim(coalesce(p_foto, '')), '');
begin
  v_chi := _ing_chi(p_token);
  if length(v_targa) < 4 or length(v_targa) > 17 then return jsonb_build_object('ok', false, 'errore', 'Targa non valida.'); end if;
  if v_foto is not null and v_foto !~ '^[0-9]{4}/[0-9]{2}/[0-9a-f-]{36}\.jpg$' then v_foto := null; end if;
  if exists (select 1 from ingressi_ordini where targa = v_targa and chi = v_chi and ricambi = left(trim(coalesce(p_ricambi, '')), 500)
              and created_at > now() - interval '10 minutes') then
    return jsonb_build_object('ok', true, 'doppio', true);
  end if;
  insert into ingressi_ordini (chi, targa, telaio, modello, ricambi, in_officina, foto)
  values (v_chi, v_targa, nullif(upper(regexp_replace(coalesce(p_telaio, ''), '[^A-Za-z0-9]', '', 'g')), ''), nullif(left(trim(coalesce(p_modello, '')), 80), ''),
          left(trim(coalesce(p_ricambi, '')), 500), exists (select 1 from ingressi i where i.targa = v_targa and i.uscito_at is null), v_foto);
  return jsonb_build_object('ok', true);
end $$;

-- elenco delle richieste ricambi: ricerca per targa o per parola ("ho gia' ordinato questo pezzo?")
create or replace function public.ing_ordini(p_token uuid, p_testo text default '') returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chi text; v_t text := lower(trim(regexp_replace(coalesce(p_testo, ''), '[%_\\]', ' ', 'g')));
begin
  v_chi := _ing_chi(p_token);
  return jsonb_build_object('ok', true, 'ordini', (
    select coalesce(jsonb_agg(jsonb_build_object('quando', to_char(o.created_at at time zone 'Europe/Rome', 'DD/MM/YY HH24:MI'), 'chi', o.chi, 'targa', o.targa,
             'modello', coalesce(o.modello, ''), 'ricambi', o.ricambi, 'in_officina', o.in_officina) order by o.created_at desc), '[]'::jsonb)
      from (select * from ingressi_ordini x
             where v_t = '' or lower(x.targa) like '%' || replace(v_t, ' ', '') || '%' or lower(x.ricambi) like '%' || v_t || '%' or lower(coalesce(x.modello, '')) like '%' || v_t || '%'
             order by x.created_at desc limit 40) o));
end $$;

-- ricambi ordinati in anticipo: niente segnalazione "ricambi arrivati per veicolo non in officina"
create or replace function public._ing_avviso_filtro() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo = 'ddt_senza_ingresso' and exists (select 1 from ingressi_ordini o where o.targa = new.targa and o.created_at > now() - interval '45 days') then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists trg_ing_avviso_filtro on public.ingressi_avvisi;
create trigger trg_ing_avviso_filtro before insert on public.ingressi_avvisi for each row execute function public._ing_avviso_filtro();

revoke all on function public._ing_avviso_filtro() from public, anon, authenticated;
grant execute on function public.ing_veicolo(uuid, text, text) to anon, authenticated;
grant execute on function public.ing_ordine(uuid, text, text, text, text, text) to anon, authenticated;
grant execute on function public.ing_ordini(uuid, text) to anon, authenticated;
