-- ============================================================
-- CONFERMA ORE e RAPPORTO DI RENDIMENTO  (Paghera Auto) — 27/12/2026. Rieseguibile senza danni.
--  • ore_conferme: una riga per scheda, scritta dal tasto "Conferma ore" di scheda.html (conferma-ore.js).
--    segnate = ore dei rapportini attivi; fatturate = ore fissate dall'ufficio; differenza = segnate − fatturate;
--    persone = [{operatore, ore, quota}] con la differenza divisa in proporzione alle ore segnate.
--  • rendimento_mese(anno, mese): dati del rapporto mensile (rendimento.html), solo per l'ufficio (login gestionale).
-- ============================================================
create table if not exists public.ore_conferme (
  scheda_id uuid primary key references public.rapportini(id) on delete cascade,
  segnate numeric not null default 0,
  fatturate numeric not null default 0,
  differenza numeric not null default 0,
  persone jsonb not null default '[]'::jsonb,
  motivo text not null default '',
  confermato_at timestamptz not null default now(),
  confermato_da text,
  valutata boolean not null default false,          -- differenza già discussa con il dipendente
  nota_valutazione text not null default '',
  valutata_at timestamptz
);
create index if not exists ore_conferme_at_idx on public.ore_conferme (confermato_at desc);
alter table public.ore_conferme enable row level security;
drop policy if exists ore_conferme_auth on public.ore_conferme;
create policy ore_conferme_auth on public.ore_conferme for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.ore_conferme to authenticated;

create or replace function public.rendimento_mese(p_anno int, p_mese int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_dal date := make_date(p_anno, p_mese, 1);
  v_al date := (make_date(p_anno, p_mese, 1) + interval '1 month')::date;   -- escluso
begin
  return jsonb_build_object(
    'dal', v_dal, 'al', v_al - 1,
    -- una riga per persona: ore sui veicoli (stagista già al 30%), ferie, varie, ore in più rispetto al fatturato
    'persone', (
      select coalesce(jsonb_agg(jsonb_build_object('operatore', p.n, 'veicoli', round(p.veicoli, 2), 'ferie', round(p.ferie, 2),
               'varie', round(p.varie, 2), 'eccesso', round(p.eccesso, 2)) order by p.n), '[]'::jsonb)
      from (
        select u.n, sum(u.veicoli) veicoli, sum(u.ferie) ferie, sum(u.varie) varie, sum(u.eccesso) eccesso from (
          select e ->> 'operatore' n, (e ->> 'ore')::numeric veicoli, 0::numeric ferie, 0::numeric varie, 0::numeric eccesso
            from rapportini_giornalieri g, jsonb_array_elements(g.ore) e
           where g.stato_sync = 'attivo' and g.data >= v_dal and g.data < v_al
          union all
          select e ->> 'operatore', 0, case when i.tipo = 'ferie' then (e ->> 'ore')::numeric else 0 end,
                 case when i.tipo = 'varie' then (e ->> 'ore')::numeric else 0 end, 0
            from int_inserimenti i, jsonb_array_elements(i.ore) e
           where i.tipo in ('ferie', 'varie') and i.annullato_at is null
             and (i.created_at at time zone 'Europe/Rome')::date >= v_dal and (i.created_at at time zone 'Europe/Rome')::date < v_al
          union all
          select e ->> 'operatore', 0, 0, 0, coalesce((e ->> 'quota')::numeric, 0)
            from ore_conferme c, jsonb_array_elements(c.persone) e
           where c.differenza > 0
             and (c.confermato_at at time zone 'Europe/Rome')::date >= v_dal and (c.confermato_at at time zone 'Europe/Rome')::date < v_al
        ) u where coalesce(u.n, '') <> '' group by u.n
      ) p),
    -- schede confermate nel mese con più ore segnate che fatturate
    'differenze', (
      select coalesce(jsonb_agg(jsonb_build_object('scheda_id', c.scheda_id, 'numero', s.numero, 'targa', s.targa, 'modello', coalesce(s.modello, ''),
               'cliente', coalesce(s.cliente_nome, ''), 'data', (c.confermato_at at time zone 'Europe/Rome')::date,
               'segnate', c.segnate, 'fatturate', c.fatturate, 'differenza', c.differenza, 'persone', c.persone, 'motivo', c.motivo,
               'valutata', c.valutata, 'nota', c.nota_valutazione) order by c.confermato_at), '[]'::jsonb)
        from ore_conferme c join rapportini s on s.id = c.scheda_id
       where c.differenza > 0
         and (c.confermato_at at time zone 'Europe/Rome')::date >= v_dal and (c.confermato_at at time zone 'Europe/Rome')::date < v_al),
    'conferme', (select count(*) from ore_conferme c
                  where (c.confermato_at at time zone 'Europe/Rome')::date >= v_dal and (c.confermato_at at time zone 'Europe/Rome')::date < v_al),
    -- voci varie (da giustificare) e ferie/permessi segnati dalla maschera
    'varie', (
      select coalesce(jsonb_agg(jsonb_build_object('data', (i.created_at at time zone 'Europe/Rome')::date, 'da', i.operatore, 'ore', i.ore, 'motivo', coalesce(i.note, '')) order by i.created_at), '[]'::jsonb)
        from int_inserimenti i where i.tipo = 'varie' and i.annullato_at is null
         and (i.created_at at time zone 'Europe/Rome')::date >= v_dal and (i.created_at at time zone 'Europe/Rome')::date < v_al),
    'ferie', (
      select coalesce(jsonb_agg(jsonb_build_object('data', (i.created_at at time zone 'Europe/Rome')::date, 'da', i.operatore, 'ore', i.ore, 'motivo', coalesce(i.note, '')) order by i.created_at), '[]'::jsonb)
        from int_inserimenti i where i.tipo = 'ferie' and i.annullato_at is null
         and (i.created_at at time zone 'Europe/Rome')::date >= v_dal and (i.created_at at time zone 'Europe/Rome')::date < v_al)
  );
end $$;
revoke all on function public.rendimento_mese(int, int) from public, anon;
grant execute on function public.rendimento_mese(int, int) to authenticated;
