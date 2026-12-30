-- PAGAMENTO DIVISO (Gianluca, 30/12/2026): una scheda pagata in parte dal cliente e in parte a carico di Vendite.
-- Applicato il 30/12/2026 (migrazione pagamento_diviso).
-- Nel riepilogo della scheda (riepilogo_override): diviso=true accende la divisione; vendite=true sulle righe e
-- manodopera_vendite=true le mettono a carico di Vendite; diviso_tot + diviso_tot_tipo dividono anche il resto
-- ('cliente' = cifra che paga il cliente, IVA compresa; 'pct' = percentuale a carico di Vendite).
-- Stessa formula di calcolaDiviso() in scheda.html: se cambia va cambiata nei due posti. promek.js usa i due campi calcolati qui.
alter table public.rapportini add column if not exists quota_vendite numeric;
alter table public.rapportini add column if not exists totale_cliente numeric;
comment on column public.rapportini.quota_vendite is 'Pagamento diviso: imponibile (senza IVA) a carico di Vendite; vuoto = scheda non divisa';
comment on column public.rapportini.totale_cliente is 'Pagamento diviso: quanto paga il cliente, IVA compresa';

create or replace function public._riep_diviso(p_rip jsonb, p_imponibile numeric)
returns numeric language plpgsql immutable set search_path to 'public' as $$
declare lordo numeric := 0; v numeric := 0; md numeric; s numeric; l numeric; x jsonb; f numeric; imp numeric; resto numeric; q numeric;
begin
  if p_rip is null or coalesce(p_rip->>'diviso', '') <> 'true' or jsonb_typeof(p_rip->'ricambi') <> 'array' then return 0; end if;
  imp := greatest(0, coalesce(p_imponibile, 0));
  for x in select * from jsonb_array_elements(p_rip->'ricambi') loop
    l := _riep_num(x->>'qty') * _riep_num(x->>'prezzo'); s := _riep_num(x->>'sconto');
    if l > 0 and s > 0 then l := greatest(0, case when x->>'sconto_tipo' = 'eur' then l - s else l * (1 - s / 100) end); end if;
    lordo := lordo + l;
    if coalesce(x->>'vendite', '') = 'true' then v := v + l; end if;
  end loop;
  md := _riep_num(p_rip->>'manodopera_totale'); s := _riep_num(p_rip->>'manodopera_sconto');
  if md > 0 and s > 0 then md := greatest(0, case when p_rip->>'manodopera_sconto_tipo' = 'eur' then md - s else md * (1 - s / 100) end); end if;
  lordo := lordo + md;
  if coalesce(p_rip->>'manodopera_vendite', '') = 'true' then v := v + md; end if;
  f := case when lordo > 0 then imp / lordo else 1 end;        -- sconto sul totale e arrotondamento spalmati su tutte le righe
  v := least(imp, v * f);
  resto := imp - v; q := _riep_num(p_rip->>'diviso_tot');
  if q > 0 and resto > 0 then
    if p_rip->>'diviso_tot_tipo' = 'pct' then v := v + resto * least(100, q) / 100;
    else v := v + (resto - least(resto, q / 1.22)); end if;
  end if;
  return round(v, 2);
end $$;

create or replace function public._diviso_trigger() returns trigger language plpgsql set search_path to 'public' as $$
declare q numeric;
begin
  begin
    q := _riep_diviso(new.riepilogo_override, new.imponibile);
    if q > 0 then
      new.quota_vendite := q;
      new.totale_cliente := round(greatest(0, coalesce(new.totale, 0) - q * 1.22), 2);
    else
      new.quota_vendite := null; new.totale_cliente := null;
    end if;
  exception when others then
    null;      -- un errore qui non deve mai impedire di salvare la scheda
  end;
  return new;
end $$;
-- drop trigger if exists zzz_pagamento_diviso on public.rapportini;
create trigger zzz_pagamento_diviso before insert or update on public.rapportini for each row execute function public._diviso_trigger();
-- la vista schede_aperte ha in fondo anche quota_vendite e totale_cliente
