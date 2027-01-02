-- Mail all'ufficio quando arriva una richiesta di noleggio dal link del cliente (02/01/2027)
insert into public.int_impostazioni (chiave, valore) values ('noleggio_mail', 'amministrazione.paghera@gmail.com,officina.paghera@gmail.com')
on conflict (chiave) do update set valore = excluded.valore;

create or replace function public._nol_avviso_richiesta()
returns trigger language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare seg jsonb; v_a text; v_auto text; v_ogg text; v_testo text;
begin
  -- qualsiasi problema con la mail non deve mai bloccare la prenotazione del cliente
  begin
    seg := _avvisi_segreti();
    if coalesce(seg->'segreti'->>'avvisi_mail_url', '') = '' or (seg->'config'->>'mail_attiva') is distinct from 'true' then return null; end if;
    select modello || coalesce(' ' || targa, '') into v_auto from nol_flotta where id = new.car_id;
    v_ogg := left('Richiesta di noleggio da confermare: ' || new.cliente, 150);
    v_testo := left('È arrivata una richiesta di noleggio dal link.' || E'\n\n'
      || 'Cliente: ' || new.cliente || E'\n' || 'Telefono: ' || coalesce(new.tel, '-') || E'\n' || 'Veicolo: ' || coalesce(v_auto, '-') || E'\n'
      || 'Ritiro: ' || to_char(new.dal, 'DD/MM/YYYY') || coalesce(' ore ' || new.ora_dal, '') || E'\n'
      || 'Riconsegna: ' || to_char(new.al, 'DD/MM/YYYY') || coalesce(' ore ' || new.ora_al, '') || E'\n\n'
      || 'Il veicolo resta occupato finché la richiesta non viene confermata o eliminata.' || E'\n'
      || 'Apri: https://pegghiu.github.io/gestionale-auto/noleggio.html?apri=' || new.id || E'\n\n' || 'Mail automatica del gestionale, mandata a Enrico e Gianluca.', 1500);
    for v_a in select btrim(x) from int_impostazioni i, unnest(string_to_array(i.valore, ',')) x where i.chiave = 'noleggio_mail' and btrim(x) <> '' loop
      perform net.http_post(url := seg->'segreti'->>'avvisi_mail_url', headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 30000,
        body := jsonb_build_object('chiave', seg->'segreti'->>'avvisi_mail_chiave', 'a', v_a, 'oggetto', v_ogg, 'testo', v_testo));
      insert into wa_coda (canale, email, oggetto, testo, cliente, richiesto_da, stato, tentativi, inviato_at)
      values ('mail', v_a, v_ogg, v_testo, 'Avviso all''ufficio', 'Gestionale', 'inviato', 1, now());
    end loop;
  exception when others then raise warning 'avviso richiesta noleggio: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public._nol_avviso_richiesta() from public, anon, authenticated;
drop trigger if exists nol_avviso_richiesta on public.nol_prenotazioni;
create trigger nol_avviso_richiesta after insert on public.nol_prenotazioni for each row
  when (new.origine = 'online' and new.stato = 'opzione') execute function public._nol_avviso_richiesta();
