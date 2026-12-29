-- 29/12/2026: veicolo registrato con le sole ultime cifre del telaio: il modello lo scrive chi lo registra.
-- p_modello vuoto = solo lettura (modello già scritto su una scheda con le stesse cifre).
create or replace function public.veicolo_modello(p_token uuid, p_targa text, p_modello text default '')
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_mod text := left(regexp_replace(trim(coalesce(p_modello, '')), '\s+', ' ', 'g'), 60);
  v_id uuid; v_ora text;
begin
  perform _ing_chi(p_token);
  if v_targa !~ '^[0-9]{4,8}$' then return jsonb_build_object('ok', false, 'errore', 'Il modello si scrive solo per i veicoli registrati con le cifre del telaio.'); end if;
  select id, modello into v_id, v_ora from rapportini where targa = v_targa and stato = 'bozza' and coalesce(tipo, '') = '' order by created_at desc limit 1;
  if v_mod = '' then
    if coalesce(v_ora, '') = '' then
      select modello into v_ora from rapportini where targa = v_targa and coalesce(modello, '') <> '' and stato <> 'eliminata' order by created_at desc limit 1;
    end if;
    return jsonb_build_object('ok', true, 'modello', coalesce(v_ora, ''));
  end if;
  if v_id is null then return jsonb_build_object('ok', false, 'errore', 'Nessuna scheda aperta per ' || v_targa || '.'); end if;
  v_mod := upper(left(v_mod, 1)) || substr(v_mod, 2);
  update rapportini set modello = v_mod where id = v_id and modello is distinct from v_mod;
  return jsonb_build_object('ok', true, 'modello', v_mod);
end $function$;
revoke all on function public.veicolo_modello(uuid, text, text) from public;
grant execute on function public.veicolo_modello(uuid, text, text) to anon, authenticated, service_role;
