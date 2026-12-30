-- Intervento veloce dall'accesso Ufficio (Gianluca, 30/12/2026): l'ufficio registra ricambio e tempo a nome
-- di un operatore. Applicato il 30/12/2026 (migrazione op_per_conto).
-- Le funzioni del magazzino e delle ore vogliono il token di un operatore: questa ne crea uno di breve durata
-- (come il tablet condiviso: scade da solo dopo 11 minuti senza uso) solo per chi è entrato con il login del
-- gestionale. La pagina lo cancella con op_logout appena finito.
create or replace function public.op_per_conto(p_nome text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare o public.operatori; v_token uuid;
begin
  if auth.role() is distinct from 'authenticated' then raise exception 'SESSIONE_NON_VALIDA'; end if;
  select * into o from operatori where nome = trim(coalesce(p_nome, '')) and attivo;
  if not found then return jsonb_build_object('ok', false, 'errore', 'Operatore non riconosciuto.'); end if;
  insert into operatori_sessioni (operatore_id, condiviso) values (o.id, true) returning token into v_token;
  return jsonb_build_object('ok', true, 'token', v_token, 'nome', o.nome);
end $$;
revoke all on function public.op_per_conto(text) from public, anon;
grant execute on function public.op_per_conto(text) to authenticated, service_role;
