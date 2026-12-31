-- Tariffa oraria manodopera senza IVA: 43 € fino al 31/12/2026, 44 € dal 01/01/2027 (Gianluca, 31/12/2026).
-- Vale il giorno del lavoro. Stessa regola in scheda.html (tariffaMd) e nella funzione process-ore-commesse (tariffaOraria).
-- Eseguito il 31/12/2026 (migrazione tariffa_manodopera_44_dal_2027). _int_registra (interventi.sql) la usa al posto del 43 fisso.
create or replace function public.tariffa_manodopera(p_giorno date default null)
returns numeric language sql stable set search_path to 'public' as $f$
  select case when coalesce(p_giorno, (now() at time zone 'Europe/Rome')::date) >= date '2027-01-01' then 44 else 43 end::numeric
$f$;

-- _int_registra (versione in uso, con p_giorno): il 43 fisso diventa tariffa_manodopera(v_giorno).
-- Nota: interventi.sql contiene ancora la versione vecchia con 43 fisso; se la si riesegue, rieseguire poi questo blocco.
do $do$
declare v_def text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = '_int_registra';
  v_new := replace(v_def, '''tariffa'', 43)', '''tariffa'', tariffa_manodopera(v_giorno))');
  v_new := replace(v_new, 'v_eur + v_eff * 43;', 'v_eur + v_eff * tariffa_manodopera(v_giorno);');
  if v_new <> v_def then execute v_new; end if;
end $do$;
