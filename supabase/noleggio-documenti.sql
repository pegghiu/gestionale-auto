-- Foto dei documenti dei conducenti, conservate con la prenotazione (31/12/2026).
-- Le carica l'ufficio dal planner, arrivano dal link del cliente (copiate da nol_foto, che dopo 30 giorni si svuota)
-- oppure vengono importate dal planner vecchio (tipo = 'vecchio:<codice>').
-- Si può lanciare più volte senza danni.
create table if not exists public.nol_documenti (
  id uuid primary key default gen_random_uuid(),
  prenotazione_id uuid not null references public.nol_prenotazioni(id) on delete cascade,
  conducente integer not null default 0,
  tipo text,
  b64 text not null,
  creato_il timestamptz not null default now(),
  creato_da text
);
create index if not exists nol_documenti_prenotazione_idx on public.nol_documenti(prenotazione_id);
alter table public.nol_documenti enable row level security;
drop policy if exists allow_all_authenticated on public.nol_documenti;
create policy allow_all_authenticated on public.nol_documenti for all to authenticated using (true) with check (true);
revoke all on public.nol_documenti from anon;

create or replace function public.nol_documenti_da_link(p_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'ACCESSO_NEGATO'; end if;
  insert into public.nol_documenti(prenotazione_id, conducente, tipo, b64, creato_da)
  select p.id, 0, f.tipo, f.b64, 'link cliente'
  from public.nol_prenotazioni p
  join public.nol_richieste r on r.booking_id = coalesce(p.vecchio_id, p.id::text)
  join public.nol_foto f on f.token = r.token
  where p.id = p_id
    and not exists (select 1 from public.nol_documenti d where d.prenotazione_id = p.id and d.conducente = 0 and d.tipo = f.tipo);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.nol_documenti_da_link(uuid) from public, anon;
grant execute on function public.nol_documenti_da_link(uuid) to authenticated;
