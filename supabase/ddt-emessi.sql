-- ═══════════════════════════════════════════════════════════════════════
--  DDT EMESSI (in uscita) — 30/12/2026
--  DDT che emette Paghera Auto verso clienti, altre officine/rivenditori
--  e fornitori (resi). Si compilano a mano oppure partendo dalle righe
--  dei DDT dei fornitori e dagli articoli di magazzino.
--  Numerazione propria: AA/D/NNNN, assegnata solo all'emissione (niente buchi).
--  All'emissione le righe prese dal magazzino scaricano la giacenza;
--  l'annullamento la rimette.
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists public.ddt_emessi (
  id uuid primary key default gen_random_uuid(),
  numero text unique,
  numero_base integer,
  anno text,
  data date not null default ((now() at time zone 'Europe/Rome')::date),
  stato text not null default 'bozza' check (stato in ('bozza','emesso','annullato')),
  dest_tipo text not null default 'cliente' check (dest_tipo in ('cliente','officina','fornitore')),
  cliente_id uuid references public.clienti(id) on delete set null,
  dest_nome text not null default '',
  dest_indirizzo text,
  dest_cap text,
  dest_citta text,
  dest_provincia text,
  dest_piva text,
  dest_cf text,
  destinazione text,
  causale text not null default 'Vendita',
  trasporto_a_cura text not null default 'mittente' check (trasporto_a_cura in ('mittente','destinatario','vettore')),
  vettore text,
  aspetto_beni text default 'A vista',
  n_colli integer default 1,
  peso_kg numeric,
  targa text,
  note text,
  mostra_prezzi boolean not null default true,
  righe jsonb not null default '[]'::jsonb,
  imponibile numeric not null default 0,
  fattura_rif text,
  creato_da text,
  emesso_at timestamptz,
  annullato_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ddt_emessi_data_idx on public.ddt_emessi (data desc, created_at desc);

alter table public.ddt_emessi enable row level security;
drop policy if exists ddt_emessi_auth on public.ddt_emessi;
create policy ddt_emessi_auth on public.ddt_emessi for all to authenticated using (true) with check (true);
revoke all on public.ddt_emessi from anon, public;
grant select, insert, update, delete on public.ddt_emessi to authenticated;

-- Un DDT emesso o annullato non si cancella e non cambia numero né righe:
-- si corregge solo ciò che non tocca merce e numerazione.
create or replace function public._ddt_emessi_guardia()
 returns trigger
 language plpgsql
 set search_path to 'public', 'extensions'
as $function$
begin
  if tg_op = 'DELETE' then
    if old.stato <> 'bozza' then
      raise exception 'Un DDT emesso non si cancella: va annullato.';
    end if;
    return old;
  end if;
  new.updated_at := now();
  if coalesce(current_setting('ddt_emessi.interno', true), '') = '1' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.stato := 'bozza'; new.numero := null; new.numero_base := null; new.anno := null;
    new.emesso_at := null; new.annullato_at := null;
    return new;
  end if;
  if new.stato is distinct from old.stato or new.numero is distinct from old.numero
     or new.numero_base is distinct from old.numero_base or new.anno is distinct from old.anno then
    raise exception 'Numero e stato del DDT si cambiano solo con Emetti e Annulla.';
  end if;
  if old.stato <> 'bozza' and (new.righe is distinct from old.righe or new.data is distinct from old.data
     or new.imponibile is distinct from old.imponibile) then
    raise exception 'Righe e data di un DDT emesso non si modificano: annullalo e rifallo.';
  end if;
  return new;
end $function$;

drop trigger if exists ddt_emessi_guardia on public.ddt_emessi;
create trigger ddt_emessi_guardia before insert or update or delete on public.ddt_emessi
  for each row execute function public._ddt_emessi_guardia();

-- EMETTI: assegna il numero e scarica il magazzino (tutto o niente)
create or replace function public.ddt_emesso_emetti(p_id uuid)
 returns jsonb
 language plpgsql
 set search_path to 'public', 'extensions'
as $function$
declare
  d public.ddt_emessi; r jsonb; a public.mag_articoli;
  v_anno text; v_n int; v_num text; v_q int; v_scaricati int := 0;
begin
  select * into d from ddt_emessi where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'errore', 'DDT non trovato.'); end if;
  if d.stato <> 'bozza' then return jsonb_build_object('ok', false, 'errore', 'Questo DDT è già stato emesso.'); end if;
  if coalesce(trim(d.dest_nome), '') = '' then return jsonb_build_object('ok', false, 'errore', 'Manca il destinatario.'); end if;
  if jsonb_array_length(coalesce(d.righe, '[]'::jsonb)) = 0 then return jsonb_build_object('ok', false, 'errore', 'Il DDT non ha righe.'); end if;

  -- 1) controllo giacenze prima di toccare qualsiasi cosa
  for r in select * from jsonb_array_elements(d.righe) loop
    if coalesce(r->>'mag_id', '') <> '' then
      v_q := ceil(coalesce(nullif(r->>'qty', '')::numeric, 0))::int;
      if v_q <= 0 then return jsonb_build_object('ok', false, 'errore', 'Quantità non valida per ' || coalesce(r->>'codice', '')); end if;
      select * into a from mag_articoli where id = r->>'mag_id' for update;
      if not found then return jsonb_build_object('ok', false, 'errore', 'Articolo di magazzino non trovato: ' || coalesce(r->>'codice', '')); end if;
      if a.qta < v_q then
        return jsonb_build_object('ok', false, 'errore', 'In magazzino ci sono solo ' || a.qta || ' pezzi di ' || a.codice || ' (ne servono ' || v_q || ').');
      end if;
    end if;
  end loop;

  -- 2) numero progressivo dell'anno della data del DDT
  perform pg_advisory_xact_lock(hashtext('ddt_emessi_numero'));
  v_anno := to_char(d.data, 'YY');
  select coalesce(max(numero_base), 0) + 1 into v_n from ddt_emessi where anno = v_anno;
  v_num := v_anno || '/D/' || lpad(v_n::text, 4, '0');

  -- 3) scarico magazzino
  for r in select * from jsonb_array_elements(d.righe) loop
    if coalesce(r->>'mag_id', '') <> '' then
      v_q := ceil((r->>'qty')::numeric)::int;
      update mag_articoli set qta = qta - v_q, updated_at = now() where id = r->>'mag_id' returning * into a;
      insert into mag_movimenti (articolo_id, codice, marca, delta, operatore, targa, giacenza_dopo, annullo, descrizione, prezzo)
      values (a.id, a.codice, a.marca, -v_q, 'Ufficio', coalesce(upper(d.targa), ''), a.qta, false,
              left('DDT ' || v_num || ' ' || d.dest_nome, 80), nullif(r->>'prezzo', '')::numeric);
      v_scaricati := v_scaricati + v_q;
    end if;
  end loop;

  perform set_config('ddt_emessi.interno', '1', true);
  update ddt_emessi set stato = 'emesso', numero = v_num, numero_base = v_n, anno = v_anno, emesso_at = now() where id = p_id;
  perform set_config('ddt_emessi.interno', '', true);
  return jsonb_build_object('ok', true, 'numero', v_num, 'scaricati', v_scaricati);
end $function$;

-- ANNULLA: il numero resta occupato, la merce di magazzino rientra
create or replace function public.ddt_emesso_annulla(p_id uuid)
 returns jsonb
 language plpgsql
 set search_path to 'public', 'extensions'
as $function$
declare d public.ddt_emessi; r jsonb; a public.mag_articoli; v_q int; v_rientrati int := 0;
begin
  select * into d from ddt_emessi where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'errore', 'DDT non trovato.'); end if;
  if d.stato <> 'emesso' then return jsonb_build_object('ok', false, 'errore', 'Si annullano solo i DDT emessi.'); end if;
  for r in select * from jsonb_array_elements(d.righe) loop
    if coalesce(r->>'mag_id', '') <> '' then
      v_q := ceil((r->>'qty')::numeric)::int;
      update mag_articoli set qta = qta + v_q, updated_at = now() where id = r->>'mag_id' returning * into a;
      if found then
        insert into mag_movimenti (articolo_id, codice, marca, delta, operatore, targa, giacenza_dopo, annullo, descrizione)
        values (a.id, a.codice, a.marca, v_q, 'Ufficio', coalesce(upper(d.targa), ''), a.qta, true,
                left('Annullato DDT ' || d.numero, 80));
        v_rientrati := v_rientrati + v_q;
      end if;
    end if;
  end loop;
  perform set_config('ddt_emessi.interno', '1', true);
  update ddt_emessi set stato = 'annullato', annullato_at = now() where id = p_id;
  perform set_config('ddt_emessi.interno', '', true);
  return jsonb_build_object('ok', true, 'rientrati', v_rientrati);
end $function$;

revoke all on function public.ddt_emesso_emetti(uuid) from public, anon;
revoke all on function public.ddt_emesso_annulla(uuid) from public, anon;
revoke all on function public._ddt_emessi_guardia() from public, anon;
grant execute on function public.ddt_emesso_emetti(uuid) to authenticated;
grant execute on function public.ddt_emesso_annulla(uuid) to authenticated;

-- 30/12/2026 (2): porto del DDT (assegnato / non assegnato)
alter table public.ddt_emessi add column if not exists porto text not null default 'Assegnato';
alter table public.ddt_emessi drop constraint if exists ddt_emessi_porto_check;
alter table public.ddt_emessi add constraint ddt_emessi_porto_check check (porto in ('Assegnato','Non assegnato'));

-- 30/12/2026 (3): il reso segnato dalla scheda porta la causale del DDT e il DDT emesso in cui è finito
alter table public.resi_fornitore add column if not exists causale text;
alter table public.resi_fornitore add column if not exists ddt_emesso_id uuid references public.ddt_emessi(id) on delete set null;

-- 30/12/2026 (4): luogo di destinazione con intestazione e indirizzo diversi dal destinatario
alter table public.ddt_emessi
  add column if not exists destinazione_nome text,
  add column if not exists destinazione_indirizzo text,
  add column if not exists destinazione_cap text,
  add column if not exists destinazione_citta text,
  add column if not exists destinazione_provincia text;
