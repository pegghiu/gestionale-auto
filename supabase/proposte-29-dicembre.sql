-- 29/12/2026: ore di giorni precedenti, targhe nel promemoria, modifica ingresso, chiusura Vendite
alter table public.int_inserimenti add column if not exists giorno date;
update public.int_inserimenti set giorno = (created_at at time zone 'Europe/Rome')::date where giorno is null;
alter table public.int_inserimenti alter column giorno set default ((now() at time zone 'Europe/Rome')::date);
alter table public.int_inserimenti alter column giorno set not null;

create or replace function public._giorno_ok(p date) returns text language sql stable set search_path to 'public' as $f$
  select case when p is null then null
              when p > (now() at time zone 'Europe/Rome')::date then 'Il giorno scelto deve ancora arrivare.'
              when p < (now() at time zone 'Europe/Rome')::date - 60 then 'Si possono segnare ore fino a 60 giorni fa.' end;
$f$;

-- sostituzione controllata: se il testo atteso non c'e' (o non c'e' il numero giusto di volte) si ferma tutto
create function public._sost_tmp(p_def text, p_da text, p_a text, p_volte int) returns text language plpgsql as $f$
declare n int := (length(p_def) - length(replace(p_def, p_da, ''))) / length(p_da);
begin
  if n <> p_volte then raise exception 'sostituzione: attese % trovate % per: %', p_volte, n, left(p_da, 120); end if;
  return replace(p_def, p_da, p_a);
end $f$;

do $mig$
declare d text; g text := '(i.created_at at time zone ''Europe/Rome'')::date';
begin
  d := pg_get_functiondef('public._int_registra(text,text,text,integer,jsonb,text,numeric,text,text)'::regprocedure);
  d := _sost_tmp(d, 'p_note text, p_tipo text)', 'p_note text, p_tipo text, p_giorno date DEFAULT NULL::date)', 1);
  d := _sost_tmp(d, E'  v_anno text := to_char(', E'  v_giorno date := coalesce(p_giorno, (now() at time zone ''Europe/Rome'')::date);\n  v_anno text := to_char(', 1);
  d := _sost_tmp(d, E'begin\n  if length(v_targa) < 4', E'begin\n  if _giorno_ok(p_giorno) is not null then return jsonb_build_object(''ok'', false, ''errore'', _giorno_ok(p_giorno)); end if;\n  if length(v_targa) < 4', 1);
  d := _sost_tmp(d, 'and annullato_at is null and created_at >', 'and giorno = v_giorno and annullato_at is null and created_at >', 1);
  d := _sost_tmp(d, 'values (s.id, v_rap, v_oggi, v_tecnico,', 'values (s.id, v_rap, v_giorno, v_tecnico,', 1);
  d := _sost_tmp(d, 'scheda_nuova, rapportino_numero)', 'scheda_nuova, rapportino_numero, giorno)', 1);
  d := _sost_tmp(d, E's.numero, v_nuova, v_rap)\n', E's.numero, v_nuova, v_rap, v_giorno)\n', 1);
  drop function public._int_registra(text,text,text,integer,jsonb,text,numeric,text,text);
  execute d;

  d := pg_get_functiondef('public.int_registra(uuid,text,text,integer,jsonb,text,numeric,text,text)'::regprocedure);
  d := _sost_tmp(d, E'p_tipo text DEFAULT ''lavoro''::text)', E'p_tipo text DEFAULT ''lavoro''::text, p_giorno date DEFAULT NULL::date)', 1);
  d := _sost_tmp(d, 'p_note, p_tipo);', 'p_note, p_tipo, p_giorno);', 1);
  drop function public.int_registra(uuid,text,text,integer,jsonb,text,numeric,text,text);
  execute d;

  d := pg_get_functiondef('public.int_registra_altro(uuid,text,jsonb,text)'::regprocedure);
  d := _sost_tmp(d, E'p_note text DEFAULT ''''::text)', E'p_note text DEFAULT ''''::text, p_giorno date DEFAULT NULL::date)', 1);
  d := _sost_tmp(d, E'  o := _op_da_token(p_token);\n', E'  o := _op_da_token(p_token);\n  if _giorno_ok(p_giorno) is not null then return jsonb_build_object(''ok'', false, ''errore'', _giorno_ok(p_giorno)); end if;\n', 1);
  d := _sost_tmp(d, 'and annullato_at is null and created_at >', 'and giorno = coalesce(p_giorno, (now() at time zone ''Europe/Rome'')::date) and annullato_at is null and created_at >', 1);
  d := _sost_tmp(d, 'targa, ore, note)', 'targa, ore, note, giorno)', 1);
  d := _sost_tmp(d, 'v_segnate, v_note)', 'v_segnate, v_note, coalesce(p_giorno, (now() at time zone ''Europe/Rome'')::date))', 1);
  drop function public.int_registra_altro(uuid,text,jsonb,text);
  execute d;

  execute _sost_tmp(pg_get_functiondef('public._ore_periodo(date,date)'::regprocedure), g, 'i.giorno', 2);
  execute _sost_tmp(pg_get_functiondef('public._riepilogo_generale_testo(date,date)'::regprocedure), g, 'i.giorno', 2);
  execute _sost_tmp(pg_get_functiondef('public.rendimento_mese(integer,integer)'::regprocedure), g, 'i.giorno', 8);

  d := _sost_tmp(pg_get_functiondef('public._push_da_avvisare()'::regprocedure), g, 'i.giorno', 1);
  d := _sost_tmp(d, '''iscrizioni'', t.subs)', '''iscrizioni'', t.subs, ''targhe'', (select coalesce(jsonb_agg(q.targa), ''[]''::jsonb) from (
      select ig.targa from ingressi ig join rapportini s on s.id = ig.scheda_id
       where ig.uscito_at is null and s.stato = ''bozza'' and coalesce(s.tipo, '''') = '''' order by ig.entrato_at desc limit 12) q))', 1);
  execute d;

  d := pg_get_functiondef('public.int_dati(uuid)'::regprocedure);
  d := _sost_tmp(d, g || ' = v_oggi', '(' || g || ' = v_oggi or i.giorno = v_oggi)', 1);
  d := _sost_tmp(d, 'jsonb_build_object(''id'', i.id, ', 'jsonb_build_object(''id'', i.id, ''giorno'', i.giorno, ', 1);
  execute d;

  d := pg_get_functiondef('public._scelta_trg_ore()'::regprocedure);
  d := _sost_tmp(d, '''Segnate ore: ''', '''Segnate ore'' || case when new.data <> (now() at time zone ''Europe/Rome'')::date then '' del '' || to_char(new.data, ''DD/MM'') else '''' end || '': ''', 1);
  execute d;

  d := pg_get_functiondef('public.ing_dati(uuid)'::regprocedure);
  d := _sost_tmp(d, '''problema'', coalesce(s.problema, i.note, ''''),', '''problema'', coalesce(s.problema, i.note, ''''), ''km'', coalesce(i.km, nullif(s.km, 0)), ''chiusa'', coalesce(s.tipo, '''') <> '''',', 1);
  execute d;
end $mig$;
drop function public._sost_tmp(text,text,text,int);

revoke all on function public._int_registra(text,text,text,integer,jsonb,text,numeric,text,text,date) from public, anon, authenticated;
revoke all on function public._giorno_ok(date) from public, anon, authenticated;
grant execute on function public.int_registra(uuid,text,text,integer,jsonb,text,numeric,text,text,date) to anon, authenticated;
grant execute on function public.int_registra_altro(uuid,text,jsonb,text,date) to anon, authenticated;

create or replace function public.ing_modifica(p_token uuid, p_id uuid, p_targa text, p_km integer default null, p_note text default '')
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare v_chi text; i record; s record; a record; c public.clienti; v_mod text := ''; v_cli text;
  v_targa text := upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_note text := left(trim(coalesce(p_note, '')), 500);
begin
  v_chi := _ing_chi(p_token);
  if length(v_targa) < 4 or length(v_targa) > 17 then return jsonb_build_object('ok', false, 'errore', 'Controlla la targa: non sembra completa.'); end if;
  if p_km is not null and (p_km <= 0 or p_km > 2000000) then return jsonb_build_object('ok', false, 'errore', 'Controlla i km.'); end if;
  select * into i from ingressi where id = p_id and uscito_at is null for update;
  if not found then return jsonb_build_object('ok', false, 'errore', 'Questo veicolo risulta già uscito.'); end if;
  select * into s from rapportini where id = i.scheda_id for update;
  if found and (coalesce(s.tipo, '') <> '' or s.stato not in ('bozza', 'aperta')) then
    return jsonb_build_object('ok', false, 'errore', 'La scheda ' || s.numero || ' è chiusa: chiedi all''ufficio di riaprirla.');
  end if;
  if v_targa <> i.targa then
    if exists (select 1 from ingressi where targa = v_targa and uscito_at is null) then
      return jsonb_build_object('ok', false, 'errore', v_targa || ' risulta già in officina.'); end if;
    if s.id is not null and not i.scheda_nuova then
      return jsonb_build_object('ok', false, 'errore', 'La scheda ' || s.numero || ' esisteva già prima dell''ingresso: per cambiare la targa chiedi all''ufficio.'); end if;
    if exists (select 1 from rapportini where targa = v_targa and stato = 'bozza' and coalesce(tipo, '') = '' and id is distinct from s.id) then
      return jsonb_build_object('ok', false, 'errore', v_targa || ' ha già una scheda aperta: annulla questo ingresso e registralo di nuovo.'); end if;
    if s.id is not null then
      select trim(coalesce(v.marca, '') || ' ' || coalesce(v.modello, '')) as modello, v.cliente_id into a from veicoli_anagrafica v where v.targa = v_targa;
      if found then
        v_mod := coalesce(a.modello, '');
        if a.cliente_id is not null and s.divisione <> 'VENDITE' then
          select * into c from clienti where id = a.cliente_id;
          if found then v_cli := _cli_nome(c); end if;
        end if;
      end if;
      update rapportini set targa = v_targa, modello = v_mod,
             cliente_id = case when v_cli is not null then c.id else cliente_id end,
             cliente_nome = coalesce(v_cli, cliente_nome) where id = s.id;
      update int_inserimenti set targa = v_targa where scheda_id = s.id and targa = i.targa;
    end if;
  end if;
  update ingressi set targa = v_targa, km = coalesce(p_km, km), note = nullif(v_note, '') where id = i.id;
  if s.id is not null then
    update rapportini set problema = v_note, km = coalesce(p_km, km) where id = s.id;
  end if;
  return jsonb_build_object('ok', true, 'targa', v_targa, 'numero', s.numero);
end $f$;
revoke all on function public.ing_modifica(uuid,uuid,text,integer,text) from public;
grant execute on function public.ing_modifica(uuid,uuid,text,integer,text) to anon, authenticated;

update public.divisioni set tipi_ammessi = array['','C'] where codice = 'VENDITE';
