-- 29/12/2026: "Manda a BLM dal PC dell'ufficio" falliva: la coda accettava solo numeri, BLM e' un gruppo (gruppo:PAGHERA-BLM)
alter table public.wa_coda drop constraint if exists wa_coda_numero_check;
alter table public.wa_coda add constraint wa_coda_numero_check check (numero ~ '^[0-9]{9,15}$' or numero ~ '^gruppo:\S.{1,78}\S$');
