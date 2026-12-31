-- Schede -CAF da fatturare a fine mese (31/12/2026): giorno da cui l'avviso torna in cima alla lista schede.
-- Vuoto = ultimo giorno lavorativo del mese. Lo scrivono i tasti «Domani» e «Mese dopo» di schede.html.
alter table public.rapportini add column if not exists caf_avviso_dal date;
comment on column public.rapportini.caf_avviso_dal is 'Schede -CAF: avviso di fatturazione rimandato a questo giorno (tasti Domani / Mese dopo della lista schede). Vuoto = ultimo giorno lavorativo del mese.';
