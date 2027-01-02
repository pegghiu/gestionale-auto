-- Posto al piano superiore, pastiglie Brembo (2/1/2027): 2 o piu pezzi a terra, altrimenti scansia
alter table public.mag_articoli add column if not exists posto text;
