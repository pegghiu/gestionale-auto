-- 29/12/2026: cambiare una scheda aperta da Officina a Vendite (e ritorno) dopo l'ingresso.
create or replace function public.ing_vendita(p_token uuid, p_id uuid, p_vendita boolean)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare v_scheda uuid; s record; d record; v_da text; v_num text;
begin
  perform _ing_chi(p_token);
  select scheda_id into v_scheda from ingressi where id = p_id and uscito_at is null;
  if v_scheda is null then return jsonb_build_object('ok', false, 'errore', 'Questo veicolo risulta già uscito.'); end if;
  select * into s from rapportini where id = v_scheda for update;
  v_da := case when p_vendita then 'OFFICINA' else 'VENDITE' end;
  if coalesce(s.divisione, 'OFFICINA') <> v_da then return jsonb_build_object('ok', true, 'numero', s.numero, 'cambiata', false); end if;
  if coalesce(s.tipo, '') <> '' or s.stato not in ('bozza', 'aperta') then
    return jsonb_build_object('ok', false, 'errore', 'La scheda ' || s.numero || ' è chiusa: chiedi all''ufficio di riaprirla.');
  end if;
  select * into d from divisioni where codice = case when p_vendita then 'VENDITE' else 'OFFICINA' end and attivo;
  if not found then return jsonb_build_object('ok', false, 'errore', 'Divisione non trovata.'); end if;
  v_num := s.numero_base || case when coalesce(d.prefisso, '') <> '' then '-' || d.prefisso else '' end;
  update rapportini set divisione = d.codice, numero = v_num,
         cliente_nome = case when p_vendita and coalesce(cliente_nome, '') = '' then 'VENDITE'
                             when not p_vendita and cliente_id is null and cliente_nome = 'VENDITE' then '' else cliente_nome end
   where id = s.id;
  update ingressi set scheda_numero = v_num where scheda_id = s.id;
  update int_inserimenti set divisione = d.codice, scheda_numero = v_num where scheda_id = s.id;
  update rapportini_giornalieri set divisione = d.codice where scheda_id = s.id;
  return jsonb_build_object('ok', true, 'numero', v_num, 'cambiata', true);
end $function$;
revoke all on function public.ing_vendita(uuid, uuid, boolean) from public;
grant execute on function public.ing_vendita(uuid, uuid, boolean) to anon, authenticated, service_role;

do $mig$
declare f text := pg_get_functiondef('public.ing_dati'::regproc); a text := $a$'scheda_id', i.scheda_id,$a$;
begin
  if (length(f) - length(replace(f, a, ''))) / length(a) <> 1 then raise exception 'ing_dati diversa dal previsto'; end if;
  execute replace(f, a, a || $x$ 'vendita', coalesce(s.divisione = 'VENDITE', false),$x$);
end $mig$;
