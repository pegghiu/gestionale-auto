-- ============================================================
-- MAGAZZINO OFFICINA + ACCESSO OPERATORI  (Paghera Auto)
-- Eseguito il 27/12/2026. Rieseguibile senza danni.
-- ============================================================
create extension if not exists pgcrypto with schema extensions;

-- ---------- operatori e sessioni (leggibili solo dalle funzioni) ----------
create table if not exists public.operatori (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  pass_hash text,
  attivo boolean not null default true,
  attivazione_fino_al timestamptz,
  tentativi int not null default 0,
  bloccato_fino_al timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.operatori_sessioni (
  token uuid primary key default gen_random_uuid(),
  operatore_id uuid not null references public.operatori(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
alter table public.operatori enable row level security;
alter table public.operatori_sessioni enable row level security;

-- ---------- magazzino ----------
create table if not exists public.mag_articoli (
  id text primary key,
  codice text not null,
  marca text not null default '',
  applicazioni text not null default '',
  qta int not null default 0 check (qta >= 0),
  listino numeric,
  updated_at timestamptz not null default now()
);
create table if not exists public.mag_movimenti (
  id uuid primary key default gen_random_uuid(),
  articolo_id text not null,
  codice text,
  marca text,
  delta int not null,
  operatore text,
  targa text not null default '',
  giacenza_dopo int,
  annullo boolean not null default false,
  ddt_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists mag_movimenti_created_idx on public.mag_movimenti (created_at desc);
alter table public.mag_articoli enable row level security;
alter table public.mag_movimenti enable row level security;
drop policy if exists mag_articoli_auth on public.mag_articoli;
create policy mag_articoli_auth on public.mag_articoli for all to authenticated using (true) with check (true);
drop policy if exists mag_movimenti_auth on public.mag_movimenti;
create policy mag_movimenti_auth on public.mag_movimenti for all to authenticated using (true) with check (true);

-- ---------- funzioni di accesso ----------
create or replace function public._op_da_token(p_token uuid) returns public.operatori
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori;
begin
  select op.* into o from operatori_sessioni s join operatori op on op.id = s.operatore_id
   where s.token = p_token and op.attivo;
  if not found then raise exception 'SESSIONE_NON_VALIDA'; end if;
  update operatori_sessioni set last_seen = now() where token = p_token;
  return o;
end $$;
revoke all on function public._op_da_token(uuid) from public, anon, authenticated;

create or replace function public.op_lista() returns table(nome text, da_attivare boolean)
language sql security definer set search_path = public, extensions as $$
  select o.nome, o.pass_hash is null from operatori o where o.attivo order by o.nome;
$$;

create or replace function public.op_login(p_nome text, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori; v_token uuid; v_n int;
begin
  select * into o from operatori where lower(nome) = lower(trim(p_nome)) and attivo for update;
  if not found then return jsonb_build_object('ok', false, 'errore', 'Operatore non trovato.'); end if;
  if o.bloccato_fino_al is not null and o.bloccato_fino_al > now() then
    return jsonb_build_object('ok', false, 'errore', 'Troppi tentativi. Riprova tra qualche minuto.');
  end if;
  if o.pass_hash is null then
    if o.attivazione_fino_al is null or o.attivazione_fino_al < now() then
      return jsonb_build_object('ok', false, 'errore', 'Attivazione scaduta: chiedi al titolare di riaprirla.');
    end if;
    if length(coalesce(p_password, '')) < 6 then
      return jsonb_build_object('ok', false, 'errore', 'La password deve avere almeno 6 caratteri.');
    end if;
    update operatori set pass_hash = crypt(p_password, gen_salt('bf')), attivazione_fino_al = null, tentativi = 0, bloccato_fino_al = null where id = o.id;
  elsif o.pass_hash <> crypt(coalesce(p_password, ''), o.pass_hash) then
    v_n := o.tentativi + 1;
    update operatori set tentativi = case when v_n >= 5 then 0 else v_n end,
                         bloccato_fino_al = case when v_n >= 5 then now() + interval '5 minutes' else null end
     where id = o.id;
    return jsonb_build_object('ok', false, 'errore', 'Password errata.');
  else
    update operatori set tentativi = 0, bloccato_fino_al = null where id = o.id;
  end if;
  insert into operatori_sessioni (operatore_id) values (o.id) returning token into v_token;
  return jsonb_build_object('ok', true, 'token', v_token, 'nome', o.nome);
end $$;

create or replace function public.op_logout(p_token uuid) returns void
language sql security definer set search_path = public, extensions as $$
  delete from operatori_sessioni where token = p_token;
$$;

-- ---------- funzioni magazzino ----------
create or replace function public.mag_dati(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare o public.operatori;
begin
  o := _op_da_token(p_token);
  return jsonb_build_object(
    'operatore', o.nome,
    'articoli', (select coalesce(jsonb_agg(to_jsonb(x) order by x.marca, x.codice), '[]'::jsonb) from mag_articoli x),
    'movimenti', (select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at desc), '[]'::jsonb)
                    from (select * from mag_movimenti order by created_at desc limit 500) m)
  );
end $$;

create or replace function public.mag_movimento(
  p_token uuid, p_articolo_id text, p_delta int, p_targa text default '',
  p_annullo boolean default false, p_codice text default null, p_marca text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  o public.operatori; a public.mag_articoli; v_prev public.mag_movimenti;
  v_after int; v_ddt uuid; v_avviso text;
  v_mov uuid := gen_random_uuid();
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_data date := (now() at time zone 'Europe/Rome')::date;
  v_cod text;
begin
  o := _op_da_token(p_token);
  if p_delta is null or p_delta not in (-1, 1) then
    return jsonb_build_object('ok', false, 'errore', 'Movimento non valido.');
  end if;
  select * into a from mag_articoli where id = p_articolo_id for update;
  if not found then
    if p_delta < 0 or coalesce(trim(p_codice), '') = '' or coalesce(trim(p_articolo_id), '') = '' then
      return jsonb_build_object('ok', false, 'errore', 'Articolo non trovato.');
    end if;
    insert into mag_articoli (id, codice, marca, qta) values (p_articolo_id, trim(p_codice), coalesce(trim(p_marca), ''), 0)
      returning * into a;
  end if;
  v_after := a.qta + p_delta;
  if v_after < 0 then
    return jsonb_build_object('ok', false, 'errore', 'Non risultano pezzi di questo codice in magazzino.');
  end if;
  update mag_articoli set qta = v_after, updated_at = now() where id = a.id;

  if p_delta < 0 and v_targa <> '' and not coalesce(p_annullo, false) then
    -- prelievo con targa: entra nel gestionale come DDT in ingresso, con la data del prelievo
    v_cod := trim(upper(a.marca) || ' ' || a.codice);
    insert into ddt_in_arrivo (email_da, email_oggetto, email_data, ddt_estratto, stato)  -- targa_estratta è una colonna generata
    values ('', 'Prelievo magazzino ' || v_targa || ' del ' || to_char(v_data, 'DD/MM/YYYY'),
            (v_data::text || 'T00:00:00+00')::timestamptz,
            jsonb_build_object(
              'data', v_data::text, '_file', '', 'numero', 'MAG/' || v_mov::text, 'ordine', '', 'telaio', '',
              'causale', 'Prelievo magazzino', 'modello', '', 'fornitore', 'MAGAZZINO PAGHERA AUTO',
              'riferimento', v_targa || ' magazzino ' || o.nome, 'tipo_movimento', 'entrata', 'rif_ddt_originale', '',
              'targa', v_targa,
              'righe', jsonb_build_array(jsonb_build_object(
                'qty', 1, 'tipo', 'ricambio', 'codice', v_cod,
                'descrizione', left('RICAMBIO DA MAGAZZINO ' || v_cod || case when a.applicazioni <> '' then ' - ' || a.applicazioni else '' end, 80),
                'prezzo_netto', 0, 'prezzo_listino', coalesce(a.listino, 0)))),
            'da_confermare')
    returning id into v_ddt;
  elsif coalesce(p_annullo, false) and p_delta > 0 and v_targa <> '' then
    -- annullo di un prelievo: toglie il DDT se non è ancora stato confermato
    select * into v_prev from mag_movimenti
     where articolo_id = a.id and targa = v_targa and delta < 0 and not annullo and ddt_id is not null
     order by created_at desc limit 1;
    if found then
      delete from ddt_in_arrivo where id = v_prev.ddt_id and stato = 'da_confermare';
      if found then update mag_movimenti set ddt_id = null where id = v_prev.id;
      else v_avviso := 'Il ricambio era già stato messo in scheda: avvisa l''ufficio di toglierlo.';
      end if;
    end if;
  end if;

  insert into mag_movimenti (id, articolo_id, codice, marca, delta, operatore, targa, giacenza_dopo, annullo, ddt_id)
  values (v_mov, a.id, a.codice, a.marca, p_delta, o.nome, v_targa, v_after, coalesce(p_annullo, false), v_ddt);
  return jsonb_build_object('ok', true, 'codice', a.codice, 'giacenza', v_after, 'ddt', v_ddt is not null, 'avviso', v_avviso);
end $$;

grant execute on function public.op_lista() to anon, authenticated;
grant execute on function public.op_login(text, text) to anon, authenticated;
grant execute on function public.op_logout(uuid) to anon, authenticated;
grant execute on function public.mag_dati(uuid) to anon, authenticated;
grant execute on function public.mag_movimento(uuid, text, int, text, boolean, text, text) to anon, authenticated;

-- ---------- operatori iniziali: 14 giorni per scegliere la propria password ----------
insert into public.operatori (nome, attivazione_fino_al)
select n, now() + interval '14 days' from unnest(array['Marco','Cristian','Davide','Ivan','Stagista','Luca','Andrea','Bepi']) n
on conflict (nome) do nothing;
