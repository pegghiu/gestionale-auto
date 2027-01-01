-- Ricambi già in casa: filtri (oltre alle pastiglie) nella ricerca GCAT e controllo prima di ordinare (1/1/2027)
alter table public.gcat_pastiglie drop constraint if exists gcat_pastiglie_posizione_check;
alter table public.gcat_pastiglie add constraint gcat_pastiglie_posizione_check
  check (posizione = any (array['ant','post','olio','aria','abit','gasolio']));
alter table public.ingressi_ordini add column if not exists solo_controllo boolean not null default false;

-- filtri scritti nel testo libero: {"voci":[{"frase","tipi","togli"}], "tipi":[...], "generico":bool}
create or replace function public._ric_filtri(p text) returns jsonb
language plpgsql immutable set search_path to 'public' as $f$
declare t text := coalesce(p, ''); v_resto text; v_prima text := ''; f text; i int; tp text[]; tutti text[] := '{}'; voci jsonb := '[]';
  pre constant text := '(?:dell[''’]?\s*|del\s+|di\s+)?';
  altri constant text := 'aria\M(?!\s*(?:cond|comp))|anti\s*-?\s*pollin[ea]\M|pollin[ea]\M|abitacolo\M|cabina\M|gasolio\M|nafta\M|carburante\M|diesel\M|benzina\M';
  olio1 constant text := 'olio\M(?!\s*(?:del\s+)?(?:cambio|idro|auto))(?:\s+motore\M)?';
  olio2 constant text := 'olio\M(?!\s*(?:motore|cambio|fren|idro|auto|[0-9]|lt|litr))';
  k text;
begin
  k := '\mfiltr[oi]\s+' || pre || '(?:' || olio1 || '|' || altri || ')'
    || '(?:\s*(?:[,;+/&-]|\me\M)?\s*(?:filtr[oi]\s+)?' || pre || '(?:' || altri || ')'
    || '|\s*(?:[,;+/&-]|\me\M)?\s*filtr[oi]\s+' || pre || '(?:' || olio2 || ')'
    || '|\s*(?:[+/&-]|\me\M)?\s*(?:' || olio2 || '))*'
    || '|\manti\s*-?\s*pollin[ea]\M';
  v_resto := t;
  loop
    f := substring(v_resto from '(?i)' || k);
    exit when f is null or f = '';
    i := position(f in v_resto);
    v_prima := v_prima || substring(v_resto from 1 for i - 1);
    v_resto := substring(v_resto from i + length(f));
    -- "coperchio filtro olio", "guarnizione del filtro olio"...: non è un filtro
    if v_prima !~* '\m(coperchi|tapp|guarnizion|support|scatol|manicott|alloggi|sens|bicchier|corp|vasch|tub|riscald|centralin|o-?ring|chiav|staff)[a-z]*\s+(?:(?:del|di|dello|della|per|sul)\s+)*$' then
      tp := '{}';
      if f ~* '\molio\M' then tp := tp || 'olio'::text; end if;
      if f ~* '\maria\M' then tp := tp || 'aria'::text; end if;
      if f ~* 'pollin|abitacolo|cabina' then tp := tp || 'abit'::text; end if;
      if f ~* 'gasolio|nafta|carburante|diesel|benzina' then tp := tp || 'gasolio'::text; end if;
      voci := voci || jsonb_build_array(jsonb_build_object('frase', f, 'tipi', to_jsonb(tp), 'togli', v_prima !~ '[0-9]\s*[xX]?\s*$'));
      tutti := array(select distinct x from unnest(tutti || tp) x);
    end if;
    v_prima := v_prima || f;
  end loop;
  if jsonb_array_length(voci) = 0 and t ~* '\m(?:tagliando|filtri)\M(?!\s*(?:antipart|fap|dpf))' then
    return jsonb_build_object('voci', voci, 'tipi', '["olio","aria","abit","gasolio"]'::jsonb, 'generico', true);
  end if;
  return jsonb_build_object('voci', voci, 'tipi', to_jsonb(tutti), 'generico', false);
end $f$;
revoke all on function public._ric_filtri(text) from public, anon, authenticated;

-- tutto quello che si può cercare su GCAT in un testo: pastiglie (ant, post) e filtri
create or replace function public._ric_posizioni(p text) returns text[]
language sql immutable set search_path to 'public' as $f$
  select coalesce(array(select jsonb_array_elements_text(_ric_pastiglie(p)->'pos')), '{}') || coalesce(array(select jsonb_array_elements_text(_ric_filtri(p)->'tipi')), '{}') $f$;
revoke all on function public._ric_posizioni(text) from public, anon, authenticated;

create or replace function public._ric_componi(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare r public.ingressi_ordini; pa jsonb; fi jsonb; v_pos text; v_var jsonb; v jsonb; v_codes text[]; v_q int; n_tot int; n_ok int;
  v_restano text[] := '{}'; v_esito text[] := '{}'; v_righe text[] := '{}'; v_ric text; v_testo text; v_wa uuid;
  v_lbl text; v_det text[]; v_cod text[]; v_err text; v_primo text; v_nota text; v_disco text; v_tutte boolean := true; v_nuova text;
  v_past boolean := false; v_filtro boolean; v_casa text[] := '{}'; v_tolti text[] := '{}'; v_solo_compl boolean; v_compl boolean; i int; f text; tp text[];
  v_ord text; v_ordm text;
begin
  select * into r from ingressi_ordini where id = p_id and stato_invio = 'controllo' for update;
  if not found then return; end if;
  pa := _ric_pastiglie(r.ricambi); fi := _ric_filtri(r.ricambi);
  v_err := nullif(r.controllo->>'errore', '');
  v_ric := r.ricambi;
  v_ord := case when r.solo_controllo then ' Da ordinare.' else ' Ordinate.' end;
  v_ordm := case when r.solo_controllo then ' Da ordinare.' else ' Ordinato.' end;
  foreach v_pos in array coalesce(r.posizioni, '{}') loop
    v_filtro := v_pos not in ('ant', 'post');
    if not v_filtro then v_past := true; end if;
    v_lbl := case v_pos when 'ant' then 'Pastiglie anteriori' when 'post' then 'Pastiglie posteriori' when 'olio' then 'Filtro olio'
                        when 'aria' then 'Filtro aria' when 'abit' then 'Antipolline' else 'Filtro gasolio' end;
    select g.varianti into v_var from gcat_pastiglie g where g.targa = r.targa and g.posizione = v_pos;
    if not found then
      if not v_filtro then v_tutte := false; v_restano := v_restano || v_pos; end if;
      v_esito := v_esito || (v_lbl || ': controllo del magazzino non riuscito' || coalesce(' (' || v_err || ')', '') || '.' || case when v_filtro then v_ordm else v_ord end);
      continue;
    end if;
    n_tot := 0; n_ok := 0; v_det := '{}'; v_cod := '{}';
    -- "Filtro carburante compl." (corpo completo) è un'alternativa: se non c'è in casa non conta come variante mancante
    v_solo_compl := not exists (select 1 from jsonb_array_elements(coalesce(v_var, '[]'::jsonb)) x where not coalesce((x->>'compl')::boolean, false));
    for v in select * from jsonb_array_elements(coalesce(v_var, '[]'::jsonb)) loop
      v_compl := coalesce((v->>'compl')::boolean, false);
      select array_agg(_mag_norm(b->>'codice')) into v_codes from jsonb_array_elements(coalesce(v->'brembo', '[]'::jsonb)) b;
      -- marca + codice con tutte le marche lette nei Comparativi, oppure il codice originale; prima la marca preferita
      select string_agg(case when _mag_marca(a.marca) = 'BREMBO' then '' else a.marca || ' ' end || a.codice || ' (' || a.qta || ' pz' || coalesce(', piano ' || a.piano, '') || ')', ', '
               order by exists (select 1 from mag_marche_preferite p where p.tipo = a.tipo and _mag_marca(p.marca) = _mag_marca(a.marca)) desc, a.marca, a.codice), coalesce(sum(a.qta), 0)
        into v_nota, v_q from mag_articoli a
       where a.qta > 0
         and ((_mag_marca(a.marca) = 'BREMBO' and _mag_norm(a.codice) = any (coalesce(v_codes, '{}')))
              or _mag_norm(a.marca) || _mag_norm(a.codice) = _mag_norm(v->>'oe')
              or exists (select 1 from jsonb_array_elements(coalesce(v->'altri', '[]'::jsonb)) b
                          where _mag_norm(b->>'codice') = _mag_norm(a.codice) and _mag_marca(b->>'marca') = _mag_marca(a.marca)));
      if v_filtro then
        if v_compl and not v_solo_compl and v_q = 0 then continue; end if;
        n_tot := n_tot + 1;
        if v_q > 0 then
          n_ok := n_ok + 1;
          v_nota := v_nota || case when v_compl then ' (filtro completo)' else '' end;
          if not v_nota = any (v_det) then v_det := v_det || v_nota; end if;
        else v_cod := v_cod || (v->>'oe'); end if;
        continue;
      end if;
      n_tot := n_tot + 1;
      select b->>'codice' into v_primo from jsonb_array_elements(coalesce(v->'brembo', '[]'::jsonb)) b
       where b->>'descr' ilike '%pastiglie%' order by length(b->>'codice'), b->>'codice' limit 1;
      v_disco := nullif(trim(regexp_replace(coalesce(v->>'nota', ''), '^P/disco\s*', 'disco ', 'i')), '');
      if v_q > 0 then
        n_ok := n_ok + 1;
        v_det := v_det || (v_nota || coalesce(' per ' || v_disco, ''));
      else
        v_det := v_det || (coalesce('Brembo ' || v_primo, 'originale ' || (v->>'oe')) || coalesce(' (' || v_disco || ')', '') || ' non c''è');
      end if;
      v_cod := v_cod || (coalesce('Brembo ' || v_primo, 'originale ' || (v->>'oe')) || coalesce(' (' || v_disco || ')', ''));
    end loop;
    if v_filtro then
      if n_tot = 0 then
        if not (fi->>'generico')::boolean then v_esito := v_esito || (v_lbl || ': non trovato su GCAT per questo veicolo.' || v_ordm); end if;
      elsif n_ok = n_tot then
        v_casa := v_casa || v_pos;
        v_esito := v_esito || (v_lbl || ': IN MAGAZZINO — ' || array_to_string(v_det, '; ') || '.');
      elsif n_ok = 0 then
        v_esito := v_esito || (v_lbl || ': non in magazzino.' || v_ordm);
      else
        v_esito := v_esito || (v_lbl || ': FORSE IN MAGAZZINO — ' || array_to_string(v_det, '; ') || '. Non va bene se l''originale è ' || array_to_string(v_cod, ' o ') || ': confrontalo.'
                     || case when r.solo_controllo then '' else ' Ordinato comunque.' end);
      end if;
    elsif n_tot = 0 then
      v_tutte := false; v_restano := v_restano || v_pos;
      v_esito := v_esito || (v_lbl || ': non trovate su GCAT per questo veicolo.' || v_ord);
    elsif n_ok = n_tot then
      v_esito := v_esito || (v_lbl || ': IN MAGAZZINO — ' || array_to_string(v_det, '; ') || '.');
    else
      v_tutte := false; v_restano := v_restano || v_pos;
      v_righe := v_righe || (v_lbl || ': ' || array_to_string(v_cod, ' / '));
      if n_ok = 0 then v_esito := v_esito || (v_lbl || ': non in magazzino.' || v_ord);
      else v_esito := v_esito || (v_lbl || ': FORSE IN MAGAZZINO, dipende dalla misura — ' || array_to_string(v_det, '; ') || '.' || case when r.solo_controllo then '' else ' Ordinate comunque.' end);
      end if;
    end if;
  end loop;

  -- pastiglie: cosa resta da ordinare nel testo
  if v_past and pa ? 'frase' then
    if coalesce((pa->>'legata')::boolean, false) then v_nuova := null;      -- es. "dischi e pastiglie posteriori": non si tocca
    elsif v_tutte then v_nuova := '';
    elsif (pa->>'esplicite')::boolean then
      v_nuova := 'pastiglie ' || array_to_string(array(select case x when 'ant' then 'anteriori' else 'posteriori' end from unnest(v_restano) x), ' e ');
    else v_nuova := null;   -- posizione non scritta e non tutto in magazzino: il testo resta com'è
    end if;
    if v_nuova is not null then
      v_ric := replace(v_ric, pa->>'frase', v_nuova || case when right(pa->>'frase', 1) = ' ' then ' ' else '' end);
      if v_tutte then v_esito := v_esito || case when r.solo_controllo then 'Le pastiglie prendile dal magazzino.' else 'Le pastiglie NON sono state ordinate: prendile dal magazzino.' end; end if;
    elsif not r.solo_controllo then
      v_esito := array(select case when e like 'Pastiglie%IN MAGAZZINO —%' and e not like '%FORSE%' then e || ' Ordinate lo stesso con il resto: non ho potuto toglierle dal testo della richiesta.' else e end from unnest(v_esito) e);
    end if;
  end if;

  -- filtri: quelli in casa escono dal testo
  if cardinality(v_casa) > 0 then
    for v in select * from jsonb_array_elements(fi->'voci') loop
      tp := array(select jsonb_array_elements_text(v->'tipi')); f := v->>'frase';
      if not (v->>'togli')::boolean or not tp && v_casa then continue; end if;
      i := position(f in v_ric); if i = 0 then continue; end if;
      v_nuova := array_to_string(array(select case x when 'olio' then 'filtro olio' when 'aria' then 'filtro aria' when 'abit' then 'antipolline'
                   else case when f ~* 'carburante|benzina' then 'filtro carburante' else 'filtro gasolio' end end from unnest(tp) x where x <> all (v_casa)), ', ');
      v_ric := substring(v_ric from 1 for i - 1) || v_nuova || substring(v_ric from i + length(f));
      v_tolti := v_tolti || array(select x from unnest(tp) x where x = any (v_casa));
    end loop;
    -- non tolti dal testo ("tagliando", "2 filtri olio"): si dice al ricambista di non mandarli
    tp := array(select x from unnest(v_casa) x where x <> all (v_tolti));
    if (fi->>'generico')::boolean and cardinality(tp) > 0 then
      v_righe := v_righe || ('Già in casa, da non mandare: ' || array_to_string(array(select case x when 'olio' then 'filtro olio' when 'aria' then 'filtro aria' when 'abit' then 'antipolline' else 'filtro gasolio' end from unnest(tp) x), ', '));
      v_tolti := v_tolti || tp;
    elsif cardinality(tp) > 0 and not r.solo_controllo then
      v_esito := v_esito || 'Hai scritto anche la quantità: il filtro in casa è stato ordinato lo stesso.'::text;
    end if;
    if cardinality(v_tolti) > 0 then
      v_esito := v_esito || case when r.solo_controllo then 'I filtri in casa prendili dal magazzino.' else 'I filtri in casa NON sono stati ordinati: prendili dal magazzino.' end;
    end if;
  end if;

  if v_ric is distinct from r.ricambi then
    v_ric := regexp_replace(v_ric, '\s{2,}', ' ', 'g');
    v_ric := regexp_replace(v_ric, '\s+,', ',', 'g');
    v_ric := regexp_replace(v_ric, '\s+e\s*,', ',', 'gi');
    v_ric := regexp_replace(v_ric, ',(\s*,)+', ',', 'g');
    v_ric := regexp_replace(v_ric, ',\s*e\s+', ', ', 'gi');
    v_ric := trim(regexp_replace(v_ric, '^(\s*([,;+/&-]|\me\M))+\s*|(\s*([,;+/&-]|\me\M))+\s*$', '', 'gi'));
  end if;

  if r.solo_controllo then      -- "Guarda cosa c'è in casa": nessun messaggio, resta scritto cosa ordinare
    update ingressi_ordini set stato_invio = 'controllato', esito_txt = nullif(array_to_string(v_esito, E'\n'), ''), testo_inviato = trim(v_ric)
           || coalesce((select ' (' || x || ')' from unnest(v_righe) x where x like 'Già in casa%' limit 1), '') where id = p_id;
    return;
  end if;
  if trim(coalesce(v_ric, '')) = '' then
    update ingressi_ordini set stato_invio = 'non_serve', esito_txt = nullif(array_to_string(v_esito, E'\n'), '') where id = p_id;
    return;
  end if;
  v_testo := coalesce(nullif(trim(r.intestazione), ''), 'Paghera Auto' || E'\n' || 'Targa ' || r.targa || coalesce(' — ' || r.modello, ''))
             || E'\n\n' || 'Ricambi: ' || v_ric
             || case when array_length(v_righe, 1) > 0 then E'\n' || array_to_string(v_righe, E'\n') else '' end;
  insert into wa_coda (targa, numero, testo, richiesto_da, cliente)
  values (r.targa, r.dest_numero, v_testo, r.chi, 'Ricambista: ' || coalesce(r.dest_nome, '')) returning id into v_wa;
  update ingressi_ordini set stato_invio = 'in_coda', wa_id = v_wa, testo_inviato = v_testo,
         esito_txt = nullif(array_to_string(v_esito, E'\n'), '') where id = p_id;
end $function$;

-- manca ancora qualche posizione da leggere su GCAT (o è più vecchia di un anno)?
create or replace function public._ric_da_leggere(p_targa text, p_pos text[]) returns boolean
language sql stable security definer set search_path to 'public' as $f$
  select exists (select 1 from unnest(coalesce(p_pos, '{}')) x where not exists (
    select 1 from gcat_pastiglie g where g.targa = p_targa and g.posizione = x and g.letto_at > now() - interval '365 days')) $f$;
revoke all on function public._ric_da_leggere(text, text[]) from public, anon, authenticated;

-- controllo prima di ordinare: non manda niente a nessuno
create or replace function public.ing_controlla_casa(p_token uuid, p_targa text, p_ricambi text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare v_chi text; v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g')); v_ric text := left(trim(coalesce(p_ricambi, '')), 500);
  v_pos text[]; v_id uuid;
begin
  v_chi := _ing_chi(p_token);
  if length(v_targa) < 4 or length(v_targa) > 16 then return jsonb_build_object('ok', false, 'errore', 'Serve la targa: con il solo telaio non riesco a controllare.'); end if;
  v_pos := _ric_posizioni(v_ric);
  if cardinality(v_pos) = 0 then return jsonb_build_object('ok', false, 'errore', 'Per ora controllo solo filtri e pastiglie: qui non ne hai scritti.'); end if;
  insert into ingressi_ordini (chi, targa, ricambi, stato_invio, posizioni, solo_controllo) values (v_chi, v_targa, v_ric, 'controllo', v_pos, true) returning id into v_id;
  if not _ric_da_leggere(v_targa, v_pos) then perform _ric_componi(v_id); end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $f$;

create or replace function public._ric_vista(o ingressi_ordini) returns jsonb
language sql stable security definer set search_path to 'public' as $f$
  select jsonb_build_object('id', o.id, 'auto', o.auto, 'destinatario', coalesce(o.dest_nome, ''), 'esito', coalesce(o.esito_txt, ''),
    'fase', case when o.solo_controllo then o.stato_invio
                 when not o.auto then null
                 when o.stato_invio = 'controllo' then 'controllo'
                 when o.stato_invio = 'non_serve' then 'non_serve'
                 else coalesce((select case w.stato when 'inviato' then 'inviato' when 'da_inviare' then 'in_partenza' when 'in_invio' then 'in_partenza' else 'non_inviato' end
                                  from wa_coda w where w.id = o.wa_id), 'non_inviato') end,
    'errore', (select w.errore from wa_coda w where w.id = o.wa_id and w.stato in ('errore', 'scaduto', 'annullato')))
    || case when o.solo_controllo then jsonb_build_object('resto', coalesce(o.testo_inviato, o.ricambi)) else '{}'::jsonb end;
$f$;

-- ritocchi alle funzioni esistenti
do $do$
declare x record; d text; n int;
begin
  for x in select * from (values
    ('ing_ordine_auto', $q$select coalesce(array_agg(x), '{}') into v_pos from jsonb_array_elements_text(pa->'pos') x;$q$, $q$v_pos := _ric_posizioni(v_ric);$q$),
    ('ing_ordini', 'from ingressi_ordini x', 'from (select * from ingressi_ordini where not solo_controllo) x'),
    ('ing_veicolo', 'from ingressi_ordini where targa = v_targa', 'from ingressi_ordini where not solo_controllo and targa = v_targa'),
    ('lav_dati', 'from ingressi_ordini o where o.targa = s.targa', 'from ingressi_ordini o where not o.solo_controllo and o.targa = s.targa'),
    ('_ing_avviso_filtro', 'from ingressi_ordini o where o.targa', 'from ingressi_ordini o where not o.solo_controllo and o.targa'),
    ('ing_ordine', 'from ingressi_ordini where targa = v_targa and chi', 'from ingressi_ordini where not solo_controllo and targa = v_targa and chi'),
    ('ric_prendi', $q$interval '80 seconds'$q$, $q$interval '115 seconds'$q$),
    -- estensione vecchia: non legge i filtri (non vanno salvati come "non trovati") né le altre marche (da rileggere la volta dopo)
    ('ric_esito', $q$if jsonb_typeof(p_esito->'posizioni'->v_pos) = 'array' then$q$, $q$if jsonb_typeof(p_esito->'posizioni'->v_pos) = 'array' and (v_pos in ('ant', 'post') or coalesce((p_esito->>'filtri')::boolean, false)) then$q$),
    ('ric_esito', $q$p_esito->'posizioni'->v_pos, now())$q$, $q$p_esito->'posizioni'->v_pos, case when coalesce((p_esito->>'filtri')::boolean, false) then now() else now() - interval '366 days' end)$q$),
    ('ric_esito', 'varianti = excluded.varianti, letto_at = now()', 'varianti = excluded.varianti, letto_at = excluded.letto_at')
  ) t(fn, a, b) loop
    select pg_get_functiondef(oid) into strict d from pg_proc where proname = x.fn and pronamespace = 'public'::regnamespace;
    if position(x.a in d) = 0 then raise exception 'testo non trovato in %: %', x.fn, x.a; end if;
    execute replace(d, x.a, x.b);
  end loop;
end $do$;
