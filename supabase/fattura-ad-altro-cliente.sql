-- Scheda intestata / fatturata a un cliente diverso da quello del veicolo (Gianluca, 30/12/2026).
-- Applicato il 30/12/2026 (migrazione fattura_ad_altro_cliente).
alter table public.rapportini add column if not exists fattura_a_id uuid references public.clienti(id) on delete set null;
alter table public.rapportini add column if not exists fattura_a_nome text;
comment on column public.rapportini.fattura_a_nome is 'Cliente a cui intestare/fatturare il lavoro, se diverso dal cliente della scheda';

create or replace view public.schede_aperte with (security_invoker=true) as
 SELECT id, numero, numero_base, tipo, stato, data, targa, modello, tecnico, problema,
    cliente_nome, cliente_tel, imponibile, iva, totale, ore_dichiarate, ore_riconosciute,
    efficienza_pct, jsonb_array_length(rapportini_giornalieri) AS n_rapportini,
    created_at, updated_at, doc_promek, doc_promek_data, fattura_a_nome
   FROM rapportini
  WHERE stato <> ALL (ARRAY['eliminata'::text, 'prova'::text])
  ORDER BY data DESC, created_at DESC;
