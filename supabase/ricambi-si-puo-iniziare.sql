-- "Si può iniziare il lavoro?" (Gianluca, 2/1/2027): già applicato al database, questa è la copia.
-- Conta cosa c'è in casa tra i pezzi che si montano da sotto o a ruote smontate: filtro olio, pastiglie e, per le marche in ric_gasolio_sotto, filtro gasolio.
alter table public.ingressi_ordini add column if not exists inizio_stato text check (inizio_stato in ('si','controlla','no'));
alter table public.ingressi_ordini add column if not exists inizio_txt text;
create table if not exists public.ric_gasolio_sotto (marca text primary key, dove text not null, sempre boolean not null default true);
alter table public.ric_gasolio_sotto enable row level security;
revoke all on public.ric_gasolio_sotto from anon, authenticated;
insert into public.ric_gasolio_sotto (marca, dove, sempre) values
  ('BMW', 'sotto il pianale', true), ('AUDI', 'sotto il pianale', false), ('RENAULT', 'sotto il passaruota', true), ('DACIA', 'sotto il passaruota', true)
on conflict (marca) do nothing;

CREATE OR REPLACE FUNCTION public._ric_componi(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r public.ingressi_ordini; pa jsonb; fi jsonb; v_pos text; v_var jsonb; v jsonb; v_codes text[]; v_q int; n_tot int; n_ok int;
  v_restano text[] := '{}'; v_esito text[] := '{}'; v_righe text[] := '{}'; v_ric text; v_testo text; v_wa uuid;
  v_lbl text; v_det text[]; v_cod text[]; v_err text; v_primo text; v_nota text; v_disco text; v_tutte boolean := true; v_nuova text;
  v_past boolean := false; v_filtro boolean; v_casa text[] := '{}'; v_tolti text[] := '{}'; v_solo_compl boolean; v_compl boolean; i int; f text; tp text[];
  v_ord text; v_ordm text; v_st jsonb := '{}'; v_ini jsonb;
begin
  select * into r from ingressi_ordini where id = p_id and stato_invio = 'controllo' for update;
  if not found then return; end if;
  pa := _ric_pastiglie(r.ricambi); fi := _ric_filtri(r.ricambi);
  v_err := nullif(r.controllo->>'errore', '');
  v_ric := r.ricambi;
  v_ord := case when r.solo_controllo then '' else ' Ordinate.' end;
  v_ordm := case when r.solo_controllo then '' else ' Ordinato.' end;
  foreach v_pos in array coalesce(r.posizioni, '{}') loop
    v_filtro := v_pos not in ('ant', 'post');
    if not v_filtro then v_past := true; end if;
    v_lbl := case v_pos when 'ant' then 'Pastiglie anteriori' when 'post' then 'Pastiglie posteriori' when 'olio' then 'Filtro olio'
                        when 'aria' then 'Filtro aria' when 'abit' then 'Antipolline' else 'Filtro gasolio' end;
    select g.varianti into v_var from gcat_pastiglie g where g.targa = r.targa and g.posizione = v_pos;
    if not found then
      v_st := v_st || jsonb_build_object(v_pos, 'ignoto');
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
    v_st := v_st || jsonb_build_object(v_pos, case when n_tot = 0 then 'assente' when n_ok = n_tot then 'casa' when n_ok = 0 then 'manca' else 'forse' end);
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
      if v_tutte then v_esito := v_esito || case when r.solo_controllo then 'Pastiglie in casa: se le hai già chieste al ricambista, digli di non mandarle.' else 'Le pastiglie NON sono state ordinate: prendile dal magazzino.' end; end if;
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
      v_esito := v_esito || case when r.solo_controllo then 'Filtri in casa: se li hai già chiesti al ricambista, digli di non mandarli.' else 'I filtri in casa NON sono stati ordinati: prendili dal magazzino.' end;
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

  v_ini := _ric_inizio(r.ricambi, r.targa, r.modello, v_st);
  update ingressi_ordini set inizio_stato = v_ini->>'stato', inizio_txt = v_ini->>'testo' where id = p_id;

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
end $function$
;

CREATE OR REPLACE FUNCTION public._ric_elenco(p text[])
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case when cardinality(p) < 2 then coalesce(p[1], '') else array_to_string(p[1:cardinality(p)-1], ', ') || ' e ' || p[cardinality(p)] end $function$
;

CREATE OR REPLACE FUNCTION public._ric_inizio(p_ric text, p_targa text, p_modello text, p_st jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pa jsonb := _ric_pastiglie(p_ric); fi jsonb := _ric_filtri(p_ric); g public.ric_gasolio_sotto; v_veic text; x text; s text; l text; v jsonb;
  v_si text[] := '{}'; v_no text[] := '{}'; v_dub text[] := '{}'; v_dopo text[] := '{}'; v_resto text := coalesce(p_ric, ''); v_dub_past boolean; t text;
begin
  select concat_ws(' ', p_modello, (select a.marca from veicoli_anagrafica a where a.targa = p_targa limit 1),
         (select string_agg(c.veicolo, ' ') from gcat_pastiglie c where c.targa = p_targa)) into v_veic;
  select r.* into g from ric_gasolio_sotto r where v_veic ~* ('\m' || r.marca || '\M') order by r.sempre desc limit 1;
  -- "pastiglie" senza dire quali: se ci sono solo davanti o solo dietro bisogna guardare quali servono
  v_dub_past := not coalesce((pa->>'esplicite')::boolean, false) and p_st ? 'ant' and p_st ? 'post' and (p_st->>'ant' = 'casa' or p_st->>'post' = 'casa');
  foreach x in array array['olio', 'ant', 'post', 'gasolio', 'aria', 'abit'] loop
    s := p_st->>x; continue when s is null;
    l := case x when 'olio' then 'filtro olio' when 'ant' then 'pastiglie anteriori' when 'post' then 'pastiglie posteriori' when 'gasolio' then 'filtro gasolio'
                when 'aria' then 'filtro aria' else 'antipolline' end;
    if x in ('aria', 'abit') or (x = 'gasolio' and g.marca is null) then
      if s in ('manca', 'forse', 'ignoto') then v_dopo := v_dopo || l; end if;
    elsif s = 'assente' and x = 'gasolio' and (fi->>'generico')::boolean then continue;      -- "tagliando" su un benzina
    elsif s = 'casa' then v_si := v_si || l;
    elsif s = 'manca' and x = 'gasolio' and not g.sempre then v_dub := v_dub || (l || ' (non c''è, e su ' || g.marca || ' spesso è ' || g.dove || ': guarda dov''è)');
    elsif s = 'manca' and x in ('ant', 'post') and v_dub_past then v_dub := v_dub || (l || ' (non ci sono: servono?)');
    elsif s = 'manca' then v_no := v_no || (l || case when x = 'gasolio' then ' (su ' || g.marca || ' è ' || g.dove || ')' else '' end);
    elsif s = 'forse' then v_dub := v_dub || (l || ' (confronta il codice)');
    else v_dub := v_dub || (l || ' (non sono riuscito a controllare)');
    end if;
  end loop;
  if cardinality(v_si) + cardinality(v_no) + cardinality(v_dub) = 0 then return null; end if;      -- niente pezzi da sotto nella richiesta

  -- il resto della richiesta (dischi, bracci...) non viene cercato: va detto
  if pa ? 'frase' then v_resto := replace(v_resto, pa->>'frase', ' '); end if;
  for v in select * from jsonb_array_elements(fi->'voci') loop v_resto := replace(v_resto, v->>'frase', ' '); end loop;
  v_resto := regexp_replace(v_resto, '\m(tagliando|completo|filtri|kit|serie|set|di|dei|del|con|pi[uù]|n|nr|pz|[0-9]+\s*x?)\M', ' ', 'gi');
  v_resto := regexp_replace(v_resto, '\s{2,}', ' ', 'g');
  v_resto := trim(regexp_replace(v_resto, '^([\s.,;+/&:-]|\me\M)+|([\s.,;+/&:-]|\me\M)+$', '', 'gi'));
  if v_resto !~ '[[:alpha:]]{2}' then v_resto := ''; end if;

  s := case when cardinality(v_no) > 0 then 'no' when cardinality(v_dub) > 0 or v_resto <> '' then 'controlla' else 'si' end;
  t := case s when 'si' then 'SI PUÒ INIZIARE: in casa ' || _ric_elenco(v_si) || '.'
              when 'no' then 'MEGLIO INIZIARE PRIMA UN ALTRO VEICOLO. Qui manca: ' || _ric_elenco(v_no) || '.'
              else 'GUARDA PRIMA DI INIZIARE' || case when cardinality(v_dub) > 0 then ': ' || _ric_elenco(v_dub) || '.' else '.' end end
    || case when s <> 'si' and cardinality(v_si) > 0 then ' In casa: ' || _ric_elenco(v_si) || '.' else '' end
    || case when s = 'no' and cardinality(v_dub) > 0 then ' Da guardare: ' || _ric_elenco(v_dub) || '.' else '' end
    || case when v_resto <> '' then ' Non ho controllato: ' || v_resto || '.' else '' end
    || case when s <> 'no' and cardinality(v_dopo) > 0 then ' Può arrivare dopo: ' || _ric_elenco(v_dopo) || '.' else '' end;
  -- marca con il filtro gasolio sotto, ma nella richiesta non c'è
  if g.marca is not null and p_st ? 'olio' and not p_st ? 'gasolio' then
    t := t || ' Se va cambiato anche il filtro gasolio ordinalo ora: su ' || g.marca || case when g.sempre then ' è ' else ' spesso è ' end || g.dove || '.';
  end if;
  if s = 'no' then t := t || ' Se va riconsegnato in mezza giornata, comincia lo stesso.'; end if;
  return jsonb_build_object('stato', s, 'testo', t);
end $function$
;

CREATE OR REPLACE FUNCTION public._ric_inizio_veicolo(p_targa text, p_scheda uuid, p_entrato timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.inizio_stato from ingressi_ordini o
   where o.targa = p_targa and o.inizio_stato is not null and o.created_at >= p_entrato - interval '15 days'
     and not exists (select 1 from rapportini_giornalieri g where g.scheda_id = p_scheda and g.stato_sync = 'attivo' and g.note like 'Ricambi DDT%' and g.created_at > o.created_at)
   order by o.created_at desc limit 1 $function$
;

CREATE OR REPLACE FUNCTION public._ric_vista(o ingressi_ordini)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('id', o.id, 'auto', o.auto, 'destinatario', coalesce(o.dest_nome, ''), 'esito', coalesce(o.esito_txt, c.esito_txt, ''),
    'inizio', coalesce(o.inizio_stato, c.inizio_stato, ''), 'inizio_txt', coalesce(o.inizio_txt, c.inizio_txt, ''),
    'fase', case when o.solo_controllo then o.stato_invio
                 when not o.auto then null
                 when o.stato_invio = 'controllo' then 'controllo'
                 when o.stato_invio = 'non_serve' then 'non_serve'
                 else coalesce((select case w.stato when 'inviato' then 'inviato' when 'da_inviare' then 'in_partenza' when 'in_invio' then 'in_partenza' else 'non_inviato' end
                                  from wa_coda w where w.id = o.wa_id), 'non_inviato') end,
    'errore', (select w.errore from wa_coda w where w.id = o.wa_id and w.stato in ('errore', 'scaduto', 'annullato')))
    || case when o.solo_controllo then jsonb_build_object('resto', coalesce(o.testo_inviato, o.ricambi)) else '{}'::jsonb end
  from (select 1) u left join lateral (select k.esito_txt, k.inizio_stato, k.inizio_txt from ingressi_ordini k
     where not o.auto and not o.solo_controllo and k.solo_controllo and k.stato_invio = 'controllato' and k.targa = o.targa and k.ricambi = o.ricambi
       and k.created_at between o.created_at - interval '1 minute' and o.created_at + interval '1 day' order by k.created_at desc limit 1) c on true;
$function$
;

CREATE OR REPLACE FUNCTION public.ing_dati(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_chi text; v_uff boolean; v_oggi date := (now() at time zone 'Europe/Rome')::date;
begin
  v_chi := _ing_chi(p_token);
  v_uff := p_token is null;
  return jsonb_build_object(
    'chi', v_chi, 'ufficio', v_uff,
    'veicoli', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', i.id, 'targa', i.targa, 'modello', _veicolo_nome(i.targa, s.modello), 'cliente', coalesce(s.cliente_nome, ''),
          'numero', coalesce(s.numero, i.scheda_numero), 'scheda_id', i.scheda_id, 'vendita', coalesce(s.divisione = 'VENDITE', false), 'problema', coalesce(s.problema, i.note, ''), 'km', coalesce(i.km, nullif(s.km, 0)), 'chiusa', coalesce(s.tipo, '') <> '', 'lav_tot', (select count(*) from lavori l where l.scheda_id = i.scheda_id), 'lav_fatti', (select count(*) from lavori l where l.scheda_id = i.scheda_id and l.fatto_at is not null),
          'entrato', to_char(i.entrato_at at time zone 'Europe/Rome', 'DD/MM HH24:MI'),
          'giorni', v_oggi - (i.entrato_at at time zone 'Europe/Rome')::date,
          'da', i.registrato_da, 'origine', i.origine,
          'foto', case when v_uff then i.foto end,
          'mio', i.registrato_da = v_chi and i.entrato_at > now() - interval '1 hour',
          'visto_oggi', coalesce((i.visto_at at time zone 'Europe/Rome')::date = v_oggi, false),
          'inizio', case when coalesce(o.ore, 0) = 0 and coalesce(s.tipo, '') = '' then _ric_inizio_veicolo(i.targa, i.scheda_id, i.entrato_at) end,
          'ore', coalesce(o.ore, 0), 'ultimo', to_char(o.ultimo, 'DD/MM'),
          'fermo', _ing_giorni_lav(greatest((i.entrato_at at time zone 'Europe/Rome')::date, coalesce(o.ultimo, date '2000-01-01')), v_oggi)
        ) order by i.entrato_at desc), '[]'::jsonb)
      from ingressi i
      left join rapportini s on s.id = i.scheda_id
      left join lateral (select sum(g.h_totali) as ore, max(g.data) filter (where jsonb_array_length(g.ore) > 0) as ultimo
                           from rapportini_giornalieri g where g.scheda_id = i.scheda_id and g.stato_sync = 'attivo') o on true
     where i.uscito_at is null),
    'giro', (select jsonb_build_object('da', g.fatto_da, 'ora', to_char(g.fatto_at at time zone 'Europe/Rome', 'HH24:MI'),
                                       'presenti', g.presenti, 'usciti', g.usciti, 'non_trovati', g.non_trovati, 'aggiunti', g.aggiunti)
               from ingressi_giri g where g.giorno = v_oggi order by g.fatto_at desc limit 1),
    'avvisi', case when v_uff then (select coalesce(jsonb_agg(jsonb_build_object('giorno', to_char(a.giorno, 'DD/MM'), 'tipo', a.tipo, 'testo', a.testo)
                                                    order by a.created_at desc), '[]'::jsonb)
                                      from ingressi_avvisi a where a.giorno > v_oggi - 7) else '[]'::jsonb end,
    'avvisi_dal', (select valore from int_impostazioni where chiave = 'ingressi_avvisi_dal')
  );
end $function$
;

revoke all on function public._ric_elenco(text[]) from public, anon, authenticated;
revoke all on function public._ric_inizio(text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public._ric_inizio_veicolo(text, uuid, timestamptz) from public, anon, authenticated;
