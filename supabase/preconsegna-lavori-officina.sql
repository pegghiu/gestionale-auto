-- Migrazione preconsegna_lavori_officina (applicata il 02/01/2027).
-- Avanzamento della preconsegna dalle schede dell'officina. Sola lettura, niente prezzi né clienti.
-- Ufficio: tutte le schede dei veicoli in preconsegna. Venditori: solo quelle intestate alle vendite o senza cliente.
create or replace function public.preconsegna_lavori_officina()
returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_completo boolean := ufficio_completo(); v jsonb;
begin
  if not ufficio_interno() then raise exception 'Accesso non consentito' using errcode = '42501'; end if;
  with t as (
    select distinct case when x ~ '^[0-9]{5,}$' then right(x, 6) end as coda, x as targa
      from (select upper(regexp_replace(coalesce(e->>'targa', ''), '[^A-Za-z0-9]', '', 'g')) x
              from preconsegna p, jsonb_array_elements(case when jsonb_typeof(p.data->'veicoli') = 'array' then p.data->'veicoli' else '[]'::jsonb end) e where p.id = 1) q
     where x <> ''
  ), s as (
    select r.id, r.numero, r.tipo, r.stato, r.data, r.targa,
           not (upper(trim(coalesce(r.cliente_nome, ''))) in ('', 'VENDITE') or upper(r.cliente_nome) like '%PAGHERA AUTO%') as altro
      from rapportini r
     where r.stato <> 'eliminata' and exists (select 1 from t where r.targa = t.targa or (t.coda is not null and r.targa like '%' || t.coda))
  ), ok as (select * from s where v_completo or not altro)
  select jsonb_build_object(
    'schede', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'numero', o.numero, 'tipo', o.tipo, 'stato', o.stato, 'data', o.data, 'targa', o.targa, 'altro', o.altro,
        'dentro', exists (select 1 from ingressi i where i.scheda_id = o.id and i.uscito_at is null),
        'spunte', coalesce((select jsonb_agg(jsonb_build_object('testo', l.testo, 'fatto', true, 'fatto_da', l.fatto_da)) from lavori l where l.scheda_id = o.id and l.fatto_at is not null), '[]'::jsonb))) from ok o), '[]'::jsonb),
    'righe', coalesce((select jsonb_agg(jsonb_build_object('scheda_id', g.scheda_id, 'data', g.data, 'tecnico', g.tecnico, 'note', g.note))
        from rapportini_giornalieri g join ok o on o.id = g.scheda_id where g.stato_sync = 'attivo' and coalesce(g.note, '') <> '' and g.note not like 'Ricambi DDT%'), '[]'::jsonb)) into v;
  return v;
end $f$;
revoke all on function public.preconsegna_lavori_officina() from public, anon;
grant execute on function public.preconsegna_lavori_officina() to authenticated;
