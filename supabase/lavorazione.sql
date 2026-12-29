-- Scheda lavorazione sul cellulare (29/12/2026): i lavori richiesti in accettazione diventano un elenco da spuntare
create table if not exists public.lavori (
  id uuid primary key default gen_random_uuid(),
  scheda_id uuid not null references public.rapportini(id) on delete cascade,
  testo text not null,
  origine text not null default 'accettazione' check (origine in ('accettazione','aggiunto')),
  ordine int not null default 0,
  creato_da text, created_at timestamptz not null default now(),
  fatto_at timestamptz, fatto_da text
);
create index if not exists lavori_scheda_idx on public.lavori (scheda_id, ordine);
alter table public.lavori enable row level security;
revoke all on public.lavori from anon, authenticated;

-- "tagliando, freni davanti; rumore dietro" -> tre lavori. La virgola dei decimali (4,5) non divide.
create or replace function public._lav_dividi(p text) returns text[] language sql immutable set search_path to 'public' as $f$
  select coalesce(array_agg(t order by n), '{}') from (
    select min(n) n, t from (
      select n, left(trim(regexp_replace(regexp_replace(x, '^[\s\-•*]+(\d+[.)]\s+)?|^\d+[.)]\s+', ''), '[\s.]+$', '')), 200) t
        from regexp_split_to_table(regexp_replace(coalesce(p, ''), '\s*—\s*(LAVORO CONCLUSO|DA CONCLUDERE:.*)$', ''), '\s*[\n;·]\s*|\s*,(?!\d)\s*') with ordinality r(x, n)) a
     where length(t) >= 2 group by t) b;
$f$;

create or replace function public._lav_sync(p_scheda uuid, p_testo text) returns void language plpgsql security definer set search_path to 'public' as $f$
declare v text[] := _lav_dividi(p_testo);
begin
  -- tolto dal testo dell'accettazione: sparisce solo se nessuno l'aveva gia' spuntato
  delete from lavori where scheda_id = p_scheda and origine = 'accettazione' and fatto_at is null
     and not exists (select 1 from unnest(v) x where lower(x) = lower(testo));
  update lavori l set ordine = x.n from unnest(v) with ordinality x(t, n)
   where l.scheda_id = p_scheda and l.origine = 'accettazione' and lower(l.testo) = lower(x.t);
  insert into lavori (scheda_id, testo, ordine)
  select p_scheda, x.t, x.n from unnest(v) with ordinality x(t, n)
   where not exists (select 1 from lavori l where l.scheda_id = p_scheda and l.origine = 'accettazione' and lower(l.testo) = lower(x.t));
end $f$;

create or replace function public._lav_trg() returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
  begin
    -- scheda nata dalle ore: quel testo e' il lavoro gia' fatto, non una richiesta
    if tg_op = 'INSERT' and (coalesce(new.problema, '') = '' or coalesce(new.note_interne, '') ~ '^(Creata dalla maschera Ore|Creata automaticamente da Google Form)') then return null; end if;
    perform _lav_sync(new.id, new.problema);
  exception when others then raise warning 'lavori: %', sqlerrm; end;
  return null;
end $f$;
drop trigger if exists lavori_ins on public.rapportini;
create trigger lavori_ins after insert on public.rapportini for each row execute function public._lav_trg();
drop trigger if exists lavori_upd on public.rapportini;
create trigger lavori_upd after update of problema on public.rapportini for each row when (old.problema is distinct from new.problema) execute function public._lav_trg();

create or replace function public.lav_dati(p_token uuid, p_id uuid default null, p_scheda uuid default null) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare v_chi text; i record; s record; r record; v_oggi date := (now() at time zone 'Europe/Rome')::date;
begin
  v_chi := _ing_chi(p_token);
  if p_id is not null then select * into i from ingressi where id = p_id;
  else select * into i from ingressi where scheda_id = p_scheda order by (uscito_at is null) desc, entrato_at desc limit 1; end if;
  select * into s from rapportini where id = coalesce(i.scheda_id, p_scheda) and stato <> 'eliminata';
  if s.id is null then return jsonb_build_object('ok', false, 'errore', 'Scheda non trovata.'); end if;
  select n.concluso, n.da_fare, n.operatore, n.giorno into r from int_inserimenti n
   where n.scheda_id = s.id and n.annullato_at is null and n.concluso is not null order by n.created_at desc limit 1;
  return jsonb_build_object('ok', true, 'chi', v_chi, 'ufficio', p_token is null,
    'id', i.id, 'scheda_id', s.id, 'targa', s.targa, 'numero', s.numero, 'modello', coalesce(s.modello, ''), 'km', nullif(s.km, 0),
    'chiusa', coalesce(s.tipo, '') <> '' or s.stato not in ('bozza', 'aperta'), 'uscito', i.uscito_at is not null,
    'entrato', to_char(i.entrato_at at time zone 'Europe/Rome', 'DD/MM HH24:MI'), 'entrato_da', i.registrato_da,
    'resta', case when r.concluso = false then r.da_fare end,
    'lavori', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'testo', l.testo, 'aggiunto', l.origine = 'aggiunto', 'da', l.creato_da,
                  'fatto', l.fatto_at is not null, 'fatto_da', l.fatto_da, 'quando', to_char(l.fatto_at at time zone 'Europe/Rome', 'DD/MM HH24:MI'),
                  'fatto_oggi', coalesce((l.fatto_at at time zone 'Europe/Rome')::date = v_oggi, false),
                  'togli', l.origine = 'aggiunto' and l.fatto_at is null and (p_token is null or l.creato_da = v_chi))
                  order by l.origine = 'aggiunto', l.ordine, l.created_at), '[]') from lavori l where l.scheda_id = s.id),
    'ricambi', (select coalesce(jsonb_agg(jsonb_build_object('descrizione', e ->> 'descrizione', 'codice', case when e ->> 'codice' ~ '^(USATO|INT|LIQ)[-_]' then '' else coalesce(e ->> 'codice', '') end,
                  'qty', coalesce(e ->> 'qty', '1'), 'um', coalesce(e ->> 'um', ''), 'quando', to_char(g.data, 'DD/MM'),
                  'fonte', case when g.note like 'Ricambi DDT MAG/%' then 'magazzino' when g.note like 'Ricambi DDT OFF/%' then 'officina'
                                when g.note like 'Ricambi DDT%' then 'fornitore' else 'rapportino' end) order by g.created_at desc), '[]')
                  from rapportini_giornalieri g, jsonb_array_elements(coalesce(g.elementi, '[]')) e where g.scheda_id = s.id and g.stato_sync = 'attivo' and coalesce(e ->> 'tipo', 'ricambio') = 'ricambio'),
    'ordini', (select coalesce(jsonb_agg(jsonb_build_object('quando', to_char(o.created_at at time zone 'Europe/Rome', 'DD/MM'), 'chi', o.chi, 'ricambi', o.ricambi) order by o.created_at desc), '[]')
                 from ingressi_ordini o where o.targa = s.targa and o.created_at >= coalesce(i.entrato_at, s.created_at) - interval '15 days'),
    'ore', (select coalesce(jsonb_agg(jsonb_build_object('quando', to_char(g.data, 'DD/MM'), 'note', regexp_replace(coalesce(g.note, ''), '\s*#M-[0-9A-F]{8}', '', 'g'),
                  'chi', (select string_agg((e ->> 'operatore') || ' ' || _hh(round((e ->> 'ore')::numeric / case when e ->> 'operatore' = 'Stagista' then 0.3 else 1 end, 2)) || ' h', ', ') from jsonb_array_elements(g.ore) e)) order by g.data desc, g.created_at desc), '[]')
              from rapportini_giornalieri g where g.scheda_id = s.id and g.stato_sync = 'attivo' and jsonb_array_length(coalesce(g.ore, '[]')) > 0),
    'tot_ore', (select coalesce(sum((e ->> 'ore')::numeric / case when e ->> 'operatore' = 'Stagista' then 0.3 else 1 end), 0)
                  from rapportini_giornalieri g, jsonb_array_elements(coalesce(g.ore, '[]')) e where g.scheda_id = s.id and g.stato_sync = 'attivo'));
end $f$;

create or replace function public._lav_aperta(p_scheda uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select exists (select 1 from rapportini where id = p_scheda and coalesce(tipo, '') = '' and stato in ('bozza', 'aperta'));
$f$;

create or replace function public.lav_spunta(p_token uuid, p_id uuid, p_fatto boolean) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare v_chi text; l record;
begin
  v_chi := _ing_chi(p_token);
  select * into l from lavori where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'errore', 'Questo lavoro non c''è più: è stato tolto o cambiato.'); end if;
  if not _lav_aperta(l.scheda_id) then return jsonb_build_object('ok', false, 'errore', 'La scheda è chiusa: chiedi all''ufficio di riaprirla.'); end if;
  if p_fatto then update lavori set fatto_at = coalesce(fatto_at, now()), fatto_da = coalesce(fatto_da, v_chi) where id = p_id;
  else update lavori set fatto_at = null, fatto_da = null where id = p_id; end if;
  return jsonb_build_object('ok', true);
end $f$;

create or replace function public.lav_aggiungi(p_token uuid, p_scheda uuid, p_testo text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare v_chi text; v text := left(trim(regexp_replace(coalesce(p_testo, ''), '\s+', ' ', 'g')), 200); v_id uuid;
begin
  v_chi := _ing_chi(p_token);
  if length(v) < 3 then return jsonb_build_object('ok', false, 'errore', 'Scrivi il lavoro da aggiungere.'); end if;
  if not _lav_aperta(p_scheda) then return jsonb_build_object('ok', false, 'errore', 'La scheda è chiusa: chiedi all''ufficio di riaprirla.'); end if;
  if exists (select 1 from lavori where scheda_id = p_scheda and lower(testo) = lower(v)) then return jsonb_build_object('ok', false, 'errore', 'Questo lavoro è già in elenco.'); end if;
  insert into lavori (scheda_id, testo, origine, ordine, creato_da) values (p_scheda, v, 'aggiunto', 1000, v_chi) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $f$;

create or replace function public.lav_togli(p_token uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare v_chi text; n int;
begin
  v_chi := _ing_chi(p_token);
  delete from lavori where id = p_id and origine = 'aggiunto' and fatto_at is null and (p_token is null or creato_da = v_chi) and _lav_aperta(scheda_id);
  get diagnostics n = row_count;
  return jsonb_build_object('ok', n > 0, 'errore', case when n = 0 then 'Si può togliere solo un lavoro aggiunto da te e non ancora fatto.' end);
end $f$;

-- avanzamento nella lista "In officina"
do $mig$
declare d text := pg_get_functiondef('public.ing_dati(uuid)'::regprocedure); a text := '''chiusa'', coalesce(s.tipo, '''') <> '''',';
begin
  if d not like '%lav_tot%' then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'ing_dati: testo atteso non trovato'; end if;
    execute replace(d, a, a || ' ''lav_tot'', (select count(*) from lavori l where l.scheda_id = i.scheda_id), ''lav_fatti'', (select count(*) from lavori l where l.scheda_id = i.scheda_id and l.fatto_at is not null),');
  end if;
end $mig$;

revoke all on function public._lav_dividi(text), public._lav_sync(uuid, text), public._lav_trg(), public._lav_aperta(uuid) from public, anon, authenticated;
revoke all on function public.lav_dati(uuid, uuid, uuid), public.lav_spunta(uuid, uuid, boolean), public.lav_aggiungi(uuid, uuid, text), public.lav_togli(uuid, uuid) from public;
grant execute on function public.lav_dati(uuid, uuid, uuid), public.lav_spunta(uuid, uuid, boolean), public.lav_aggiungi(uuid, uuid, text), public.lav_togli(uuid, uuid) to anon, authenticated;

-- schede gia' aperte
select public._lav_sync(id, problema) from public.rapportini
 where stato = 'bozza' and coalesce(tipo, '') = '' and coalesce(problema, '') <> '' and coalesce(note_interne, '') !~ '^(Creata dalla maschera Ore|Creata automaticamente da Google Form)';
