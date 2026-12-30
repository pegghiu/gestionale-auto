-- Numero e data del documento ProMEK (DNF o fattura) legato alla scheda.
-- Li scrive il controllo serale "Controllo suffissi ProMEK / gestionale".
-- Applicato il 30/12/2026 (migrazione doc_promek_su_scheda).
alter table public.rapportini add column if not exists doc_promek text;
alter table public.rapportini add column if not exists doc_promek_data date;
comment on column public.rapportini.doc_promek is 'Documento ProMEK della scheda, es. "DNF 541", "DNF 540 SF", "Fattura 362"';
comment on column public.rapportini.doc_promek_data is 'Data del documento ProMEK';

-- La lista schede legge questa vista: le due colonne nuove vanno in fondo.
create or replace view public.schede_aperte with (security_invoker=true) as
 SELECT id, numero, numero_base, tipo, stato, data, targa, modello, tecnico, problema,
    cliente_nome, cliente_tel, imponibile, iva, totale, ore_dichiarate, ore_riconosciute,
    efficienza_pct, jsonb_array_length(rapportini_giornalieri) AS n_rapportini,
    created_at, updated_at, doc_promek, doc_promek_data
   FROM rapportini
  WHERE stato <> ALL (ARRAY['eliminata'::text, 'prova'::text])
  ORDER BY data DESC, created_at DESC;

-- 30/12/2026: scrittura immediata dal gestionale quando l'estensione vede il documento salvato in ProMEK.
create or replace function public.doc_promek_scrivi(p_scheda uuid, p_doc text, p_data date)
returns jsonb language plpgsql security invoker set search_path to 'public' as $$
declare v_doc text := left(btrim(coalesce(p_doc,'')), 60); r record;
begin
  if v_doc = '' or v_doc !~ '^(DNF|Fattura) [0-9A-Za-z/ -]+$' or p_data is null then
    return jsonb_build_object('ok', false, 'errore', 'dati non validi');
  end if;
  update rapportini x set
    doc_promek = case when coalesce(x.doc_promek,'')='' then v_doc
                      when v_doc = any(string_to_array(x.doc_promek,' + ')) then x.doc_promek
                      else x.doc_promek||' + '||v_doc end,
    doc_promek_data = p_data,
    note_interne = case when coalesce(x.note_interne,'') like '%ProMEK: '||v_doc||' del %' then x.note_interne
                        else concat_ws(E'\n', nullif(x.note_interne,''), 'ProMEK: '||v_doc||' del '||to_char(p_data,'DD/MM/YYYY')) end
  where x.id = p_scheda
  returning x.numero, x.doc_promek, x.doc_promek_data into r;
  if not found then return jsonb_build_object('ok', false, 'errore', 'scheda non trovata'); end if;
  return jsonb_build_object('ok', true, 'numero', r.numero, 'doc_promek', r.doc_promek, 'doc_promek_data', r.doc_promek_data);
end $$;
revoke all on function public.doc_promek_scrivi(uuid, text, date) from public, anon;
grant execute on function public.doc_promek_scrivi(uuid, text, date) to authenticated, service_role;
