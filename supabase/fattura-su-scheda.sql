-- Fattura officina dalla scheda (02/01/2027): quando parte, la scheda prende -F e il numero; se lo SdI la scarta, il numero si toglie
-- (la scheda torna tra quelle con problemi) e torna quando la fattura corretta riparte. Non deve mai fermare l'invio.
create or replace function public.fattura_su_scheda() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_doc text := 'Fattura ' || fattura_numero_testo(new.numero_base, new.serie); s rapportini; v_parti text[]; v_tipo text;
begin
  if new.scheda_id is null or new.tipo <> 'fattura' or new.tipo_doc is distinct from 'TD01' or new.numero_base <= 0 or new.sdi_stato is not distinct from old.sdi_stato then return null; end if;
  if new.sdi_stato not in ('inviata', 'scartata') then return null; end if;
  begin
    select * into s from rapportini where id = new.scheda_id for update;
    if not found then return null; end if;
    v_parti := array_remove(array_remove(string_to_array(coalesce(s.doc_promek, ''), ' + '), v_doc), '');
    if new.sdi_stato = 'scartata' then
      update rapportini set doc_promek = nullif(array_to_string(v_parti, ' + '), '') where id = s.id;
    else
      v_tipo := case when s.divisione = 'AYVENS' then 'YF' else 'F' end;
      update rapportini set doc_promek = array_to_string(v_parti || v_doc, ' + '), doc_promek_data = new.data, tipo = v_tipo,
        numero = case when coalesce(s.numero_base, '') <> '' then s.numero_base || '-' || v_tipo else s.numero end where id = s.id;
    end if;
  exception when others then raise warning 'fattura su scheda %: %', new.scheda_id, sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.fattura_su_scheda() from public, anon, authenticated;
create trigger fattura_su_scheda after update of sdi_stato on public.documenti for each row execute function public.fattura_su_scheda();
