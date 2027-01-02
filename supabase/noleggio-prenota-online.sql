-- Prenotazione noleggio fatta dal cliente (pagina noleggio-prenota.html), 02/01/2027
-- Il cliente non legge mai le tabelle: passa solo da queste due funzioni. La richiesta entra come OPZIONE, origine «online».

-- controlla le date; torna null se vanno bene, altrimenti il codice dell'errore
create or replace function public._nol_online_date(p_dal date, p_ora_dal text, p_al date, p_ora_al text)
returns text language sql stable set search_path to 'public' as $$
  select case
    when p_dal is null or p_al is null or coalesce(p_ora_dal,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(p_ora_al,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then 'date'
    when p_dal::text || ' ' || p_ora_dal < to_char(now() at time zone 'Europe/Rome', 'YYYY-MM-DD HH24:MI') then 'passata'
    when p_al::text || ' ' || p_ora_al <= p_dal::text || ' ' || p_ora_dal then 'ordine'
    when p_al - p_dal > 92 or p_dal > current_date + 365 then 'lunga'
  end;
$$;

-- vetture libere per intero nel periodo (senza righe extra e solo se «prenotabile online»)
create or replace function public._nol_online_vetture(p_dal date, p_ora_dal text, p_al date, p_ora_al text)
returns setof nol_flotta language sql stable set search_path to 'public' as $$
  select c.* from nol_flotta c
   where c.attiva and c.online and not c.riga_extra
     and not exists (select 1 from nol_prenotazioni b where b.car_id = c.id and b.stato <> 'chiusa'
       and b.dal::text || ' ' || coalesce(nullif(b.ora_dal,''), '00:00') < p_al::text || ' ' || p_ora_al
       and p_dal::text || ' ' || p_ora_dal < b.al::text || ' ' || coalesce(nullif(b.ora_al,''), '23:59'));
$$;

create or replace function public._nol_listino_di(p_modello text)
returns nol_listino language sql stable set search_path to 'public' as $$
  select l.* from nol_listino l where exists (select 1 from unnest(l.corrispondenze) k where lower(p_modello) like '%' || k || '%') order by l.ord limit 1;
$$;

-- modelli liberi con il listino: niente targhe, niente clienti
create or replace function public.nol_online_libere(p_dal date, p_ora_dal text, p_al date, p_ora_al text)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare e text; j jsonb;
begin
  e := _nol_online_date(p_dal, p_ora_dal, p_al, p_ora_al);
  if e is not null then return jsonb_build_object('ok', false, 'errore', e); end if;
  select coalesce(jsonb_agg(jsonb_build_object('modello', m.modello, 'categoria', m.categoria,
      'listino', case when (l.r).id is null then null else jsonb_build_object('giorno',(l.r).giorno,'settimana',(l.r).settimana,'mese',(l.r).mese,'weekend',(l.r).weekend,
        'km_giorno',(l.r).km_giorno,'km_settimana',(l.r).km_settimana,'km_mese',(l.r).km_mese,'km_weekend',(l.r).km_weekend) end) order by m.ord), '[]'::jsonb) into j
    from (select modello, min(categoria) categoria, min(ord) ord from _nol_online_vetture(p_dal, p_ora_dal, p_al, p_ora_al) group by modello) m
    cross join lateral (select _nol_listino_di(m.modello) r) l;
  return jsonb_build_object('ok', true, 'auto', j, 'km_extra', (select valore from nol_parametri where chiave = 'km_extra'), 'franchigia', (select valore from nol_parametri where chiave = 'franchigia'));
end $$;

-- il cliente manda la richiesta: nasce un'opzione e torna il codice per inserire dati e foto
create or replace function public.nol_online_prenota(p_modello text, p_dal date, p_ora_dal text, p_al date, p_ora_al text, p_nome text, p_tel text, p_tipo text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare e text; c nol_flotta; l nol_listino; b nol_prenotazioni; v_nome text; v_tel text; t text; iv numeric; per text; km int; kmper text; v_iva numeric; v_occ jsonb; v_b text; j jsonb; v_dati text; a jsonb;
begin
  e := _nol_online_date(p_dal, p_ora_dal, p_al, p_ora_al);
  if e is not null then return jsonb_build_object('ok', false, 'errore', e); end if;
  v_nome := left(btrim(regexp_replace(coalesce(p_nome,''), '[[:cntrl:]<>]+', ' ', 'g')), 120);
  v_tel := regexp_replace(coalesce(p_tel,''), '[^0-9+]', '', 'g');
  if length(v_nome) < 3 then return jsonb_build_object('ok', false, 'errore', 'nome'); end if;
  if v_tel !~ '^\+?[0-9]{8,15}$' then return jsonb_build_object('ok', false, 'errore', 'telefono'); end if;
  perform pg_advisory_xact_lock(hashtext('nol_online_prenota'));
  -- freni contro gli abusi: 3 richieste al giorno per numero, 30 in tutto
  if (select count(*) from nol_prenotazioni where origine = 'online' and creato_il > now() - interval '1 day' and right(regexp_replace(coalesce(tel,''), '[^0-9]', '', 'g'), 9) = right(regexp_replace(v_tel, '[^0-9]', '', 'g'), 9)) >= 3
     or (select count(*) from nol_prenotazioni where origine = 'online' and creato_il > now() - interval '1 day') >= 30 then
    return jsonb_build_object('ok', false, 'errore', 'troppe'); end if;
  select * into c from _nol_online_vetture(p_dal, p_ora_dal, p_al, p_ora_al) where modello = p_modello order by ord limit 1;
  if c.id is null then return jsonb_build_object('ok', false, 'errore', 'occupata'); end if;
  -- stessa scelta della tariffa del noleggio guidato
  l := _nol_listino_di(c.modello);
  if l.id is not null then
    if extract(isodow from p_dal) = 5 and p_al - p_dal = 3 then t:='w'; iv:=l.weekend; per:='totale'; km:=l.km_weekend; kmper:='noleggio';
    elsif p_al - p_dal + 1 >= 28 then t:='m'; iv:=l.mese; per:='mese'; km:=l.km_mese; kmper:='mese';
    elsif p_al - p_dal + 1 >= 7 then t:='s'; iv:=l.settimana; per:='settimana'; km:=l.km_settimana; kmper:='settimana';
    else t:='g'; iv:=l.giorno; per:='giorno'; km:=l.km_giorno; kmper:='giorno'; end if;
  end if;
  select valore into v_iva from nol_parametri where chiave = 'iva';
  insert into nol_prenotazioni (car_id, cliente, tipo_cliente, tel, dal, ora_dal, al, ora_al, stato, origine, prezzo, prezzo_per, tariffa, dati)
  values (c.id, v_nome, case when p_tipo = 'azienda' then 'azienda' else 'privato' end, v_tel, p_dal, p_ora_dal, p_al, p_ora_al, 'opzione', 'online',
    round(iv / (1 + coalesce(v_iva, 22) / 100), 2), per, t,
    jsonb_strip_nulls(jsonb_build_object('franchigia', (select valore from nol_parametri where chiave = 'franchigia'), 'kmExtra', (select valore from nol_parametri where chiave = 'km_extra'),
      'kmLimite', km, 'kmPer', kmper, 'pagamento', 'posticipato', 'riparazione', false, 'note', 'Richiesta fatta dal cliente con il link online: da confermare')))
  returning * into b;
  -- codice per dati e foto: stessi token, firma e scadenza di nol_link_prenotazione
  v_b := b.id::text;
  select coalesce(jsonb_agg(jsonb_build_array(o.dal::text || ' ' || coalesce(o.ora_dal, '00:00'), o.al::text || ' ' || coalesce(o.ora_al, '23:59'))), '[]'::jsonb) into v_occ
    from (select * from nol_prenotazioni where car_id = b.car_id and id <> b.id and stato <> 'chiusa' and al >= current_date order by dal limit 15) o;
  j := jsonb_build_object('t', left(_nol_firma('token|' || v_b), 32), 'b', v_b, 'n', b.cliente, 'v', c.modello, 'dal', b.dal::text, 'al', b.al::text, 'od', b.ora_dal, 'oa', b.ora_al, 'occ', v_occ,
    'x', (extract(epoch from least(greatest(now() + interval '10 days', (b.dal + 3)::timestamptz), now() + interval '60 days')) * 1000)::bigint);
  v_dati := translate(encode(convert_to(j::text, 'utf8'), 'base64'), E'+/=\n\r', '-_');
  a := nol_prepara(v_dati, _nol_firma('cliente|' || v_dati));
  return jsonb_build_object('ok', true, 'codice', case when coalesce((a->>'ok')::boolean, false) then a->>'codice' end);
end $$;

revoke all on function public._nol_online_date(date,text,date,text), public._nol_online_vetture(date,text,date,text), public._nol_listino_di(text) from public, anon, authenticated;
revoke all on function public.nol_online_libere(date,text,date,text), public.nol_online_prenota(text,date,text,date,text,text,text,text) from public;
grant execute on function public.nol_online_libere(date,text,date,text), public.nol_online_prenota(text,date,text,date,text,text,text,text) to anon, authenticated;
