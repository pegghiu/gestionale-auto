-- Ore che mancano all'appello nei riepiloghi settimanali (27/12/2026). Rieseguibile. Eseguire PRIMA di riepilogo-settimanale.sql.
-- attese = operatori.ore_giorno (default 8) x giorni lavorativi lun-ven non festivi, fino a ieri;
-- mancano = attese - ferie - ore segnate (veicoli + varie), mai sotto zero. Conto sulla settimana, non giorno per giorno.

alter table public.operatori add column if not exists ore_giorno numeric not null default 8;

create or replace function public._festivo(d date) returns boolean
language plpgsql immutable set search_path to 'public' as $f$
declare y int := extract(year from d)::int; a int; b int; c int; dd int; e int; f int; g int; h int; i int; k int; l int; m int; pasqua date;
begin
  if to_char(d, 'MM-DD') in ('01-01','01-06','04-25','05-01','06-02','08-15','11-01','12-08','12-25','12-26') then return true; end if;
  a := y % 19; b := y / 100; c := y % 100; dd := b / 4; e := b % 4; f := (b + 8) / 25; g := (b - f + 1) / 3;
  h := (19 * a + b - dd - g + 15) % 30; i := c / 4; k := c % 4; l := (32 + 2 * e + 2 * i - h - k) % 7; m := (a + 11 * h + 22 * l) / 451;
  pasqua := make_date(y, (h + l - 7 * m + 114) / 31, (h + l - 7 * m + 114) % 31 + 1);
  return d = pasqua + 1;  -- lunedì dell'Angelo
end $f$;

drop function if exists public._ore_mancanti(text, date, date);
create function public._ore_mancanti(p_nome text, p_dal date, p_al date)
returns table(attese numeric, ferie numeric, segnate numeric, mancanti numeric)
language sql security definer set search_path to 'public', 'extensions' as $f$
  with g as (select count(*) n from generate_series(p_dal::timestamp, least(p_al, (now() at time zone 'Europe/Rome')::date - 1)::timestamp, interval '1 day') d
              where extract(isodow from d) <= 5 and not _festivo(d::date)),
       o as (select coalesce((select ore_giorno from operatori where nome = p_nome), 8) h),
       s as (select coalesce(sum(q.ferie), 0) fe, coalesce(sum(q.veicoli + q.varie), 0) se from _ore_periodo(p_dal, p_al) q where q.operatore = p_nome)
  select g.n * o.h, s.fe, s.se, greatest(g.n * o.h - s.fe - s.se, 0) from g, o, s;
$f$;
revoke all on function public._ore_mancanti(text, date, date) from public, anon, authenticated;
