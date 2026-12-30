-- 30/12/2026 (Gianluca): in fondo a ogni WhatsApp al cliente si dice che puo' rispondere a questo numero senza telefonare.
-- Migrazione wa_coda_frase_rispondi_qui (gia' applicata). Esclusi gruppi e ordini ai ricambisti.
-- Per cambiare la frase: int_impostazioni, chiave 'wa_frase_finale' (vuota = nessuna frase).
insert into public.int_impostazioni (chiave, valore)
select 'wa_frase_finale', 'Per aggiornamenti può rispondere direttamente a questo numero su WhatsApp, senza bisogno di telefonare.'
where not exists (select 1 from public.int_impostazioni where chiave = 'wa_frase_finale');

alter table public.wa_coda drop constraint if exists wa_coda_testo_check;
alter table public.wa_coda add constraint wa_coda_testo_check check (length(testo) >= 1 and length(testo) <= case when canale = 'mail' then 6000 else 1800 end);

create or replace function public._wa_frase_trg() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare v text;
begin
  if new.canale <> 'whatsapp' or coalesce(new.numero, '') like 'gruppo:%' or coalesce(new.cliente, '') like 'Ricambista:%' or coalesce(new.testo, '') = '' then return new; end if;
  select left(trim(valore), 250) into v from int_impostazioni where chiave = 'wa_frase_finale';
  if coalesce(v, '') <> '' and position(v in new.testo) = 0 then new.testo := rtrim(new.testo, E' \n\r') || E'\n\n' || v; end if;
  return new;
end $f$;
revoke all on function public._wa_frase_trg() from public, anon, authenticated;
drop trigger if exists wa_frase on public.wa_coda;
create trigger wa_frase before insert on public.wa_coda for each row execute function public._wa_frase_trg();
