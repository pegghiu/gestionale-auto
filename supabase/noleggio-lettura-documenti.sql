-- Lettura automatica dei documenti del noleggio (02/01/2027): conta le letture per link, al massimo 6
alter table public.nol_richieste add column if not exists letture integer not null default 0;
create or replace function public._nol_lettura(p_token text)
returns boolean language sql security definer set search_path to 'public' as $$
  with u as (update nol_richieste set letture = letture + 1 where token = p_token and scade_il > now() and letture < 6 returning 1) select exists (select 1 from u);
$$;
revoke all on function public._nol_lettura(text) from public, anon, authenticated;
grant execute on function public._nol_lettura(text) to service_role;
