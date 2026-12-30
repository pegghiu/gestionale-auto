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
