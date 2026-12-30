-- 30/12/2026 (Gianluca): tasto per togliere il «lavoro concluso» segnato per errore. Gia' eseguito sul database.
create or replace function public.int_togli_concluso(p_scheda uuid)
 returns jsonb language plpgsql security definer set search_path to 'public', 'extensions'
as $function$
declare n int;
begin
  if auth.role() is distinct from 'authenticated' then raise exception 'SESSIONE_NON_VALIDA'; end if;
  update int_inserimenti set concluso = null where scheda_id = p_scheda and annullato_at is null and concluso = true;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', n > 0, 'tolti', n);
end $function$;
revoke all on function public.int_togli_concluso(uuid) from public, anon;
grant execute on function public.int_togli_concluso(uuid) to authenticated, service_role;
