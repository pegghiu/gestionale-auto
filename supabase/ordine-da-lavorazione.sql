-- 29/12/2026: ordine ricambi dalla scheda lavorazione. lav_dati restituisce anche telaio, motore, kW, immatricolazione
-- (per il messaggio al ricambista) e lo stato di invio degli ordini già fatti.
do $mig$
declare f text := pg_get_functiondef('public.lav_dati'::regproc);
  a text := $a$'modello', coalesce(s.modello, ''), 'km', nullif(s.km, 0),$a$;
  b text := $b$'ricambi', o.ricambi) order by o.created_at desc)$b$;
begin
  if (length(f) - length(replace(f, a, ''))) / length(a) <> 1 or (length(f) - length(replace(f, b, ''))) / length(b) <> 1 then raise exception 'lav_dati diversa dal previsto'; end if;
  f := replace(f, a, a || $x$
    'telaio', coalesce(nullif(i.telaio, ''), (select nullif(v.telaio, '') from veicoli_anagrafica v where v.targa = s.targa limit 1), ''),
    'motore', coalesce(nullif(i.motore, ''), (select nullif(v.motore, '') from veicoli_anagrafica v where v.targa = s.targa limit 1), ''), 'kw', i.kw,
    'immatricolazione', coalesce(to_char(coalesce(i.immatricolazione, (select v.data_immatricolazione from veicoli_anagrafica v where v.targa = s.targa limit 1)), 'DD/MM/YYYY'), ''),$x$);
  f := replace(f, b, $y$'ricambi', o.ricambi) || _ric_vista(o) order by o.created_at desc)$y$);
  execute f;
end $mig$;
