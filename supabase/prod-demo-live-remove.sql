-- Usunięcie danych z supabase/prod-demo-live.sql (D-062). Uruchamiane ręcznie w panelu Supabase (SQL Editor, rola
-- postgres). Jedna transakcja; ponowne uruchomienie nic nie zmienia. Kolejność: ten skrypt PRZED prod-demo-data-remove.sql
-- i prod-demo-history-remove.sql (rezerwacje z tego skryptu mają osoby z tamtych).
--
-- Usuwa tylko wiersze „eK000000-0000-4000-8000-…” i alerty, które na nie wskazują (dowody, klucz, osoba dodana tym
-- skryptem). Poprawione wartości historii IX–X i nazwy oraz parametry Corolli i Fabii wracają do stanu sprzed
-- wgrania, o ile admin ich od tego czasu nie zmienił. Nie rusza danych zadania, prawdziwych kont, ról ani zaproszeń.
-- Cel z listy użyty w prawdziwej rezerwacji zostaje. Dziennik zmian zachowuje wpisy wgrania i usunięcia.
-- Po usunięciu: Alerty → „Uruchom reguły” (alert zadania policzony już z tymi danymi mógł wskazywać na usunięty
-- odczyt; reguły utworzą go od nowa).

begin;

create or replace function pg_temp.rnd(p_text text, p_k int) returns int language sql immutable as $$
  select get_byte(decode(md5(p_text), 'hex'), p_k)
$$;

create temp table live_ids (kind int, id uuid primary key) on commit drop;
insert into live_ids
select 1, id from public.reservation_purposes where id::text like 'e1000000-0000-4000-8000-%'
union all select 2, id from auth.users where id::text like 'e2000000-0000-4000-8000-%'
union all select 3, id from public.reservations where id::text like 'e3000000-0000-4000-8000-%'
union all select 4, id from public.vehicle_usages where id::text like 'e4000000-0000-4000-8000-%'
union all select 5, id from public.odometer_readings where id::text like 'e5000000-0000-4000-8000-%'
union all select 6, id from public.fuel_transactions where id::text like 'e6000000-0000-4000-8000-%'
union all select 7, id from public.tesla_drives where id::text like 'e7000000-0000-4000-8000-%'
union all select 8, id from public.tesla_charges where id::text like 'e8000000-0000-4000-8000-%'
union all select 9, id from public.vehicle_prices where id::text like 'e9000000-0000-4000-8000-%';

create temp table live_alerts on commit drop as
select a.id, a.status from public.alerts a
 where a.dedupe_key ~ 'e[3-8]000000-0000-4000-8000-' or a.evidence::text ~ 'e[3-8]000000-0000-4000-8000-'
    or exists (select 1 from public.alert_people p join live_ids d on d.kind = 2 and d.id = p.user_id where p.alert_id = a.id);

do $$
declare
  v_count integer;
begin
  if exists (select 1 from auth.users where id::text like 'e2000000-0000-4000-8000-%' and email not like '%@przyklad.invalid') then
    raise exception 'Identyfikator konta demo należy do konta spoza @przyklad.invalid. Nic nie zmieniono.';
  end if;
  -- Decyzja admina (zamknięcie, sprawa, wyjaśnienie) nie znika po cichu razem z demo (S-7).
  select count(*) into v_count from live_alerts a
   where a.status <> 'open' or exists (select 1 from public.case_alerts c where c.alert_id = a.id)
      or exists (select 1 from public.alert_explanations e where e.alert_id = a.id);
  if v_count > 0 then
    raise exception 'Alerty z danymi demo już obsłużone (zamknięte, w sprawie albo z wyjaśnieniem): %. Sprawdź je przed usunięciem; nic nie zmieniono.', v_count;
  end if;
end;
$$;

delete from public.alert_people where alert_id in (select id from live_alerts);
delete from public.alerts where id in (select id from live_alerts);

-- Prawdziwe zdarzenie przypisane do usuwanej rezerwacji zostaje; przypisanie liczy się od nowa.
create temp table repoint (tbl text, id uuid) on commit drop;
with f as (
  update public.fuel_transactions set reservation_id = null
   where reservation_id in (select id from live_ids where kind = 3) and id not in (select id from live_ids) returning id
), d as (
  update public.tesla_drives set reservation_id = null
   where reservation_id in (select id from live_ids where kind = 3) and id not in (select id from live_ids) returning id
), c as (
  update public.tesla_charges set reservation_id = null
   where reservation_id in (select id from live_ids where kind = 3) and id not in (select id from live_ids) returning id
)
insert into repoint select 'fuel', id from f union all select 'drive', id from d union all select 'charge', id from c;

delete from public.tesla_charges where id in (select id from live_ids where kind = 8);
delete from public.tesla_drives where id in (select id from live_ids where kind = 7);
delete from public.fuel_transactions where id in (select id from live_ids where kind = 6);
delete from public.odometer_readings where id in (select id from live_ids where kind = 5);
delete from public.vehicle_usages where id in (select id from live_ids where kind = 4);
delete from public.reservations where id in (select id from live_ids where kind = 3);

update public.fuel_transactions t set reservation_id = private.covering_reservation(t.vehicle_id, t.occurred_at)
 where t.id in (select id from repoint where tbl = 'fuel');
update public.tesla_drives t set reservation_id = private.covering_reservation(t.vehicle_id, t.started_at)
 where t.id in (select id from repoint where tbl = 'drive');
update public.tesla_charges t set reservation_id = private.covering_reservation(t.vehicle_id, t.started_at)
 where t.id in (select id from repoint where tbl = 'charge');

-- Cena bieżąca auta wraca z historii cen (trigger vehicle_prices_sync_current).
delete from public.vehicle_prices where id in (select id from live_ids where kind = 9);

-- Auta: tylko gdy mają dalej wartości z prod-demo-live.sql.
update public.vehicles set name = 'Toyota Corolla' where plate = 'RZ 2345B' and name = 'Toyota Corolla 1.5 Sedan';
update public.vehicles set name = 'Skoda Fabia', tank_capacity_l = 45, fuel_norm_l_100km = 5.8
 where plate = 'RZ 3456C' and name = 'Skoda Fabia 1.0 TSI' and tank_capacity_l = 40 and fuel_norm_l_100km = 5.6;

-- Historia IX–X: te same wzory co w prod-demo-history.sql.
create temp table hist on commit drop as
select r.id, r.user_id, md5(v.plate || (lower(r.period) at time zone 'Europe/Warsaw')::date::text) as h
  from public.reservations r join public.vehicles v on v.id = r.vehicle_id
 where r.id::text like 'd3000000-0000-4000-8000-%';
update public.reservations r set purpose = x.purpose
  from (select id, (array['Klient w Tarnowie', 'Klient w Rzeszowie', 'Oddział firmy', 'Urząd w Rzeszowie'])[pg_temp.rnd(h, 6) % 4 + 1] as purpose from hist) x
 where x.id = r.id and r.purpose is distinct from x.purpose;
update public.fuel_transactions t set station = x.station, amount_pln = x.amount, receipt_signature = x.signature
  from (select f.id, (array['Orlen, Rzeszów', 'Shell, Rzeszów', 'BP, Tarnów', 'Orlen, Kraków'])[pg_temp.rnd(s.h, 9) % 4 + 1] as station,
               round(f.liters * (5.95 + (pg_temp.rnd(s.h, 8) % 31) / 100.0), 2) as amount,
               left(p.display_name, 1) || '. ' || split_part(p.display_name, ' ', 2) as signature
          from public.fuel_transactions f join hist s on s.id = f.reservation_id join public.profiles p on p.id = s.user_id
         where f.id::text like 'd6000000-0000-4000-8000-%') x
 where x.id = t.id and (t.station, t.amount_pln, t.receipt_signature) is distinct from (x.station, x.amount, x.signature);

delete from public.reservation_purposes p
 where p.id in (select id from live_ids where kind = 1)
   and not exists (select 1 from public.reservations r, unnest(string_to_array(r.purpose, ',')) as x where lower(btrim(x)) = lower(p.name));
update public.reservation_purposes p
   set use_count = coalesce(c.n, 0), last_used_at = c.last_at
  from public.reservation_purposes p2
  left join (select lower(btrim(x)) as name, count(*)::int as n, max(r.created_at) as last_at
               from public.reservations r, unnest(string_to_array(r.purpose, ',')) as x
              where r.status in ('in_use', 'returned')
              group by 1) c on c.name = lower(p2.name)
 where p2.id = p.id
   and (p.use_count, p.last_used_at) is distinct from (coalesce(c.n, 0), c.last_at);

delete from public.user_roles where user_id in (select id from live_ids where kind = 2);
delete from public.profiles where id in (select id from live_ids where kind = 2);
delete from auth.users where id in (select id from live_ids where kind = 2);

-- Kontrola: same zera (poza „cele zostawione”: użyte w prawdziwych rezerwacjach, i „przypisane od nowa”).
select 'osoby demo' as dane, count(*) as wiersze from auth.users where id::text like 'e2000000-0000-4000-8000-%'
union all select 'rezerwacje', count(*) from public.reservations where id::text like 'e3000000-0000-4000-8000-%'
union all select 'wydania i zwroty', count(*) from public.vehicle_usages where id::text like 'e4000000-0000-4000-8000-%'
union all select 'odczyty licznika', count(*) from public.odometer_readings where id::text like 'e5000000-0000-4000-8000-%'
union all select 'transakcje kartą', count(*) from public.fuel_transactions where id::text like 'e6000000-0000-4000-8000-%'
union all select 'przejazdy Tesli', count(*) from public.tesla_drives where id::text like 'e7000000-0000-4000-8000-%'
union all select 'ładowania Tesli', count(*) from public.tesla_charges where id::text like 'e8000000-0000-4000-8000-%'
union all select 'ceny od dnia', count(*) from public.vehicle_prices where id::text like 'e9000000-0000-4000-8000-%'
union all select 'alerty z danymi demo (zostało)', count(*) from public.alerts where id in (select id from live_alerts)
union all select 'cele zostawione', count(*) from public.reservation_purposes where id::text like 'e1000000-0000-4000-8000-%'
union all select 'przypisane od nowa', count(*) from repoint;

commit;
