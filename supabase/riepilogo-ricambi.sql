-- Ricambi che entrano nel riepilogo della scheda man mano che arrivano (richiesta di Gianluca, 28/12/2026).
-- DDT automatici, magazzino e maschera interventi scrivono i rapportini nella scheda: il trigger in fondo
-- porta i ricambi nuovi nel riepilogo (quello che fa totale, stampa e ProMEK) e ricalcola il totale.
create or replace function public._riep_cat(p_descr text, p_cod text) returns text language sql immutable set search_path to 'public' as $f$
  -- stesse regole di categoriaRicambio() in scheda.html
  select case
    when d ~ 'filtr' then 'filtri' when d ~ 'disch|disco' then 'dischi' when d ~ 'pastigli' then 'pastiglie'
    when (c like 'LIQ\_OLIO%' or d ~ '\m(olio|olii)\M')
      and d !~ 'coppa|tappo|sensore|spia|pressione|guarnizione|paraolio|para[- ]?olio|pompa\s+olio|astina|livello'
      and d !~ '\m(cambio|automatic|idraulic|fren|servo|trasmission|differenzial|atf|cvt|dsg|dct|riduttor|catena)' then 'olio'
    when c like 'LIQ\_%' then 'liquidi' else 'altro' end
  from (select lower(coalesce(p_descr, '')) d, upper(coalesce(p_cod, '')) c) x
$f$;

create or replace function public._riep_num(p text) returns numeric language sql immutable set search_path to 'public' as $f$
  select case when replace(coalesce(p, ''), ',', '.') ~ '^\s*-?[0-9]+(\.[0-9]*)?\s*$' then replace(p, ',', '.')::numeric else 0 end
$f$;

-- stesso pezzo scritto con parole diverse ("BATTERIA 45 AH" / "BATT.VARTA BLU 45AH")
create or replace function public._riep_simili(a text, b text) returns boolean language plpgsql immutable set search_path to 'public' as $f$
declare pa text[]; pb text[];
begin
  select array_agg(left(w, 4) order by o) into pa from regexp_split_to_table(upper(coalesce(a, '')), '[^A-Z]+') with ordinality t(w, o) where length(w) >= 4;
  select array_agg(left(w, 4) order by o) into pb from regexp_split_to_table(upper(coalesce(b, '')), '[^A-Z]+') with ordinality t(w, o) where length(w) >= 4;
  if pa is null or pb is null or pa[1] <> pb[1] then return false; end if;
  -- parole generiche: serve anche una seconda parola uguale (filtro olio / filtro aria sono pezzi diversi)
  if pa[1] = any (array['FILT','DISC','PAST','POMP','GUAR','CING','SENS','TUBO','SERI','LAMP','AMMO','BRAC','CUSC','KITD','SUPP','MANI','FASC']) then
    return cardinality(pa) = 1 or cardinality(pb) = 1 or pa[2:] && pb[2:];
  end if;
  return true;
end $f$;

-- p_rip = riepilogo della scheda; p_raps = [{numero, elementi}], TUTTI i rapportini. Restituisce il riepilogo con i ricambi nuovi.
--  visti = ricambi gia' passati di qui (cosi' una riga cancellata a mano non torna)
--  forse = arrivati, ma simili a una riga scritta a mano: la pagina chiede, per non metterli due volte in conto
--  mano  = riga scritta a mano
create or replace function public.riep_unisci(p_rip jsonb, p_raps jsonb) returns jsonb language plpgsql immutable set search_path to 'public' as $f$
declare ric jsonb; visti jsonb; forse jsonb; prima boolean; rap jsonb; el jsonb; x jsonb; cont jsonb; acc text;
  i int; j int; k text; cod text; des text; q numeric; p numeric; cat text; liq boolean;
begin
  if p_rip is null or jsonb_typeof(p_rip->'ricambi') is distinct from 'array' or jsonb_typeof(p_raps) is distinct from 'array' then return p_rip; end if;
  ric := p_rip->'ricambi'; visti := coalesce(p_rip->'visti', '[]'); forse := coalesce(p_rip->'forse', '[]');
  prima := not (p_rip ? 'visti');           -- riepilogo nato prima di questa funzione: quello che c'e' gia' e' gia' contato
  for rap in select * from jsonb_array_elements(p_raps) loop
    if coalesce(rap->>'numero', '') = '' or jsonb_typeof(rap->'elementi') is distinct from 'array' then continue; end if;
    cont := '{}'; acc := null;
    for el in select * from jsonb_array_elements(rap->'elementi') loop
      if el->>'tipo' is distinct from 'ricambio' then continue; end if;
      cod := trim(coalesce(el->>'codice', '')); des := trim(coalesce(el->>'descrizione', ''));
      -- chiave: rapportino | codice | quante volte e' gia' comparso in quel rapportino (stessa regola di _chiaviRicambi in scheda.html)
      cont := jsonb_set(cont, array[upper(cod)], to_jsonb(coalesce((cont->>upper(cod))::int, 0) + 1));
      k := (rap->>'numero') || '|' || upper(cod) || '|' || (cont->>upper(cod));
      if visti ? k then continue; end if;
      q := _riep_num(el->>'qty'); p := _riep_num(el->>'prezzo');
      if (el->>'reso_confermato') = 'true' or q <= 0 then continue; end if;
      visti := visti || to_jsonb(k);
      cat := _riep_cat(des, cod); liq := upper(cod) like 'LIQ\_OLIO%';
      -- 1. stessa riga gia' nel riepilogo
      i := null;
      for j in 0 .. jsonb_array_length(ric) - 1 loop
        x := ric->j;
        if x->>'tipo_riga' = 'testo' then continue; end if;
        if (cod <> '' and upper(trim(coalesce(x->>'codice', ''))) = upper(cod)
              and (coalesce(x->>'descrizione', '') ~* 'addebito|contribut|trasporto') = (des ~* 'addebito|contribut|trasporto'))   -- la spesa di trasporto puo' avere lo stesso codice del pezzo
           or (cod = '' and coalesce(x->>'codice', '') = '' and lower(trim(coalesce(x->>'descrizione', ''))) = lower(des)) then i := j; exit; end if;
      end loop;
      if i is not null then
        if not prima and coalesce(ric->i->>'mano', '') <> 'true' then
          ric := jsonb_set(ric, array[i::text, 'qty'], to_jsonb(_riep_num(ric->i->>'qty') + q));
          if _riep_num(ric->i->>'prezzo') = 0 and p > 0 then ric := jsonb_set(ric, array[i::text, 'prezzo'], to_jsonb(p)); end if;
        end if;
        continue;
      end if;
      -- 2. olio: litri segnati dai ragazzi + olio del DDT = una riga sola (come nel riepilogo generato)
      if cat = 'olio' and cod <> '' then
        i := null;
        for j in 0 .. jsonb_array_length(ric) - 1 loop
          x := ric->j;
          if liq and (x->>'fuso') = 'true' then i := j; exit; end if;
          if liq and x->>'categoria' = 'olio' and coalesce(x->>'codice', '') <> '' and upper(x->>'codice') not like 'LIQ\_%' and coalesce(x->>'mano', '') <> 'true' then i := j; exit; end if;
          if not liq and upper(coalesce(x->>'codice', '')) like 'LIQ\_OLIO%' then i := j; exit; end if;
        end loop;
        if i is not null then
          x := ric->i;
          if liq and (x->>'fuso') = 'true' then
            if not prima then ric := jsonb_set(ric, array[i::text], x || jsonb_build_object('qty', _riep_num(x->>'qty') + q)); end if;
          elsif liq then
            ric := jsonb_set(ric, array[i::text], x || jsonb_build_object('qty', q, 'fuso', true, '_qtyForm', q, '_qtyDdt', x->'qty'));
          else
            ric := jsonb_set(ric, array[i::text], x || jsonb_build_object('codice', cod, 'descrizione', des, 'prezzo', case when p > 0 then to_jsonb(p) else x->'prezzo' end, 'categoria', 'olio', 'fuso', true, '_qtyForm', x->'qty', '_qtyDdt', q));
          end if;
          continue;
        end if;
      end if;
      -- 3. somiglia a una riga scritta a mano: si chiede. Le spese dello stesso DDT (trasporto batterie, eco-contributo) la seguono
      i := null;
      for j in 0 .. jsonb_array_length(ric) - 1 loop
        x := ric->j;
        if coalesce(x->>'tipo_riga', '') <> 'testo' and (coalesce(x->>'codice', '') = '' or x->>'mano' = 'true') and _riep_simili(x->>'descrizione', des) then i := j; exit; end if;
      end loop;
      if i is not null then acc := ric->i->>'descrizione'; end if;
      if i is not null or (acc is not null and des ~* 'addebito|contribut|trasporto') then
        forse := forse || jsonb_build_array(jsonb_build_object('k', k, 'codice', cod, 'descrizione', des, 'qty', q, 'prezzo', p, 'categoria', cat, 'simile', acc));
        continue;
      end if;
      -- 4. riga nuova
      ric := ric || jsonb_build_array(jsonb_build_object('codice', cod, 'descrizione', des, 'qty', q, 'prezzo', p, 'sconto', 0, 'sconto_tipo', 'pct', 'categoria', cat));
    end loop;
  end loop;
  return p_rip || jsonb_build_object('ricambi', ric, 'visti', visti) || case when jsonb_array_length(forse) > 0 or p_rip ? 'forse' then jsonb_build_object('forse', forse) else '{}'::jsonb end;
end $f$;

-- imponibile del riepilogo con sconti di riga, sconto manodopera e sconto sul totale (come aggiornaTotali() in scheda.html)
create or replace function public._riep_imponibile(p_rip jsonb) returns numeric language plpgsql immutable set search_path to 'public' as $f$
declare t numeric := 0; md numeric; s numeric; l numeric; x jsonb;
begin
  for x in select * from jsonb_array_elements(p_rip->'ricambi') loop
    l := _riep_num(x->>'qty') * _riep_num(x->>'prezzo'); s := _riep_num(x->>'sconto');
    if l > 0 and s > 0 then l := greatest(0, case when x->>'sconto_tipo' = 'eur' then l - s else l * (1 - s / 100) end); end if;
    t := t + l;
  end loop;
  md := _riep_num(p_rip->>'manodopera_totale'); s := _riep_num(p_rip->>'manodopera_sconto');
  if md > 0 and s > 0 then md := greatest(0, case when p_rip->>'manodopera_sconto_tipo' = 'eur' then md - s else md * (1 - s / 100) end); end if;
  t := t + md; s := _riep_num(p_rip->>'sconto_totale');
  if t > 0 and s > 0 then
    t := case p_rip->>'sconto_totale_tipo' when 'eur' then greatest(0, t * 1.22 - s) / 1.22 when 'finale' then s / 1.22 else t * (1 - least(100, s) / 100) end;
  end if;
  return t;
end $f$;

create or replace function public._riep_trigger() returns trigger language plpgsql set search_path to 'public' as $f$
declare imp numeric;
begin
  if new.stato not in ('bozza', 'aperta', 'pronta') or jsonb_typeof(new.riepilogo_override->'ricambi') is distinct from 'array' then return new; end if;
  begin
    -- ore arrivate da maschera o foglio Google (aggiornato_da_sync_at piu' recente): non toccano la manodopera
    -- di una scheda chiusa, ne' quella corretta a mano (manodopera_mano). La pagina mostra l'avviso.
    if tg_op = 'UPDATE' and jsonb_typeof(old.riepilogo_override->'ricambi') = 'array'
       and new.riepilogo_override->>'aggiornato_da_sync_at' is not null
       and (new.riepilogo_override->>'aggiornato_da_sync_at')::timestamptz > coalesce((old.riepilogo_override->>'aggiornato_da_sync_at')::timestamptz, '-infinity')
       and (coalesce(new.tipo, '') <> '' or old.riepilogo_override->>'manodopera_mano' = 'true') then
      new.riepilogo_override := new.riepilogo_override || jsonb_build_object(
        'manodopera_ore', old.riepilogo_override->'manodopera_ore', 'manodopera_totale', old.riepilogo_override->'manodopera_totale');
    end if;
    -- scheda chiusa (con suffisso -CA, -CP, -R, ...): non entra niente, si tiene solo giusto il totale
    if coalesce(new.tipo, '') = '' then
      new.riepilogo_override := riep_unisci(new.riepilogo_override, coalesce(new.rapportini_giornalieri, '[]'));
    end if;
    imp := _riep_imponibile(new.riepilogo_override);
    new.imponibile := round(imp, 2); new.totale := round(imp * 1.22, 2); new.iva := new.totale - new.imponibile;
  exception when others then
    raise warning 'riepilogo ricambi, scheda %: %', new.numero, sqlerrm;   -- il salvataggio della scheda non si ferma mai per questo
  end;
  return new;
end $f$;

revoke all on function public.riep_unisci(jsonb, jsonb), public._riep_cat(text, text), public._riep_num(text), public._riep_simili(text, text), public._riep_imponibile(jsonb), public._riep_trigger() from public, anon;
grant execute on function public.riep_unisci(jsonb, jsonb), public._riep_cat(text, text), public._riep_num(text), public._riep_simili(text, text), public._riep_imponibile(jsonb) to authenticated, service_role;

drop trigger if exists zz_riepilogo_ricambi on public.rapportini;
create trigger zz_riepilogo_ricambi before insert or update of rapportini_giornalieri, riepilogo_override, imponibile, iva, totale, tipo
  on public.rapportini for each row execute function public._riep_trigger();
