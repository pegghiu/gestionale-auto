-- Numero delle fatture fatte dal gestionale: serie -F, una sequenza per anno (1-F, 2-F ...). 31/12/2026: NON ancora applicato.
-- Il numero si prende solo al momento dell'invio. Se lo SdI scarta la fattura si riusa lo stesso numero (stessa riga).
-- In documenti.numero l'anno sta davanti ("27/1-F") perché quella colonna è unica per sempre; sulla fattura va solo "1-F".
create or replace function public.fattura_prenota(p_scheda uuid, p_data date)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_anno int := extract(year from p_data)::int; v_n int; v_ultima date; d documenti; s rapportini;
begin
  if not ufficio_completo() then return jsonb_build_object('ok', false, 'errore', 'Non autorizzato'); end if;
  if p_data is null or p_data > (now() at time zone 'Europe/Rome')::date then return jsonb_build_object('ok', false, 'errore', 'La data non può essere futura'); end if;
  perform pg_advisory_xact_lock(hashtext('fattura_numero'));
  select * into s from rapportini where id = p_scheda for update;
  if not found then return jsonb_build_object('ok', false, 'errore', 'Scheda non trovata'); end if;
  if coalesce(s.doc_promek, '') <> '' then return jsonb_build_object('ok', false, 'errore', 'La scheda ha già un documento: ' || s.doc_promek); end if;
  select * into d from documenti where scheda_id = p_scheda and stato <> 'annullato' order by (tipo = 'fattura') desc limit 1;
  if found then
    if d.tipo = 'fattura' and coalesce(d.sdi_stato, 'non_inviata') in ('non_inviata', 'scartata') and extract(year from d.data) = v_anno then
      return jsonb_build_object('ok', true, 'id', d.id, 'numero', d.numero_base || '-F', 'data', d.data, 'ripresa', true);
    end if;
    return jsonb_build_object('ok', false, 'errore', 'La scheda ha già un documento: ' || d.tipo || ' ' || d.numero);
  end if;
  select max(numero_base), max(data) into v_n, v_ultima from documenti where tipo = 'fattura' and extract(year from data) = v_anno;
  if v_ultima > p_data then return jsonb_build_object('ok', false, 'errore', 'C''è già una fattura del ' || to_char(v_ultima, 'DD/MM/YYYY') || ': la data non può tornare indietro'); end if;
  v_n := coalesce(v_n, 0) + 1;
  insert into documenti (numero, numero_base, tipo, data, scheda_id, stato, sdi_stato)
    values (to_char(p_data, 'YY') || '/' || v_n || '-F', v_n, 'fattura', p_data, p_scheda, 'bozza', 'non_inviata') returning * into d;
  return jsonb_build_object('ok', true, 'id', d.id, 'numero', v_n || '-F', 'data', d.data, 'ripresa', false);
end $$;
revoke all on function public.fattura_prenota(uuid, date) from public, anon;
grant execute on function public.fattura_prenota(uuid, date) to authenticated;
