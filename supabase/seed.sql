-- Dane wyłącznie dla lokalnej bazy: wykonuje je `pnpm supabase db reset`.
-- `supabase db push` seeda nie wykonuje; nigdy nie używaj `db push --include-seed` na produkcji.

-- Rejestracja e-mailem i hasłem dla lokalnych testów API (D-026). W produkcji flaga zostaje wyłączona,
-- więc hook przepuszcza tylko Google.
update private.auth_settings set allow_email_signup = true;

-- Auta z treści zadania: Octavia (bak 50 l, 6,5 l/100 km; numer i karta z przykładu CSV) i Tesla Model 3 (RZ 7777E).
-- Zadanie mówi o trzech autach spalinowych, ale opisuje tylko Octavię: dwa pozostałe to dane przykładowe [Z]
-- (nazwa, numer, bak i norma wymyślone). VIN Tesli: ten sam co w atrapie Tessie (lib/tessie/mock-data.ts, F7).
insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, tessie_vin) values
  ('10000000-0000-4000-8000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5, null),
  ('10000000-0000-4000-8000-000000000002', 'RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0, null),
  ('10000000-0000-4000-8000-000000000003', 'RZ 3456C', 'Skoda Fabia', 'ice', 45, 5.8, null),
  ('10000000-0000-4000-8000-000000000004', 'RZ 7777E', 'Tesla Model 3', 'ev', null, null, '5YJ3E7EA1PF000777');

insert into public.fuel_cards (vehicle_id, last4) values ('10000000-0000-4000-8000-000000000001', '4417');

-- Dane do /auta i raportu kosztów (D-044): typ nadwozia, cena paliwa lub energii, zużycie Tesli [Z]. Norma spalania
-- aut spalinowych bez zmian (czytają ją R-01 i R-03; Octavia 6,5 l z zadania).
update public.vehicles set body_type = 'kombi',     fuel_price_pln = 6.10 where plate = 'RZ 1234A';
update public.vehicles set body_type = 'sedan',     fuel_price_pln = 6.10 where plate = 'RZ 2345B';
update public.vehicles set body_type = 'hatchback', fuel_price_pln = 6.10 where plate = 'RZ 3456C';
update public.vehicles set body_type = 'sedan',     fuel_price_pln = 0.80, energy_kwh_100km = 15.0 where plate = 'RZ 7777E';

-- Miejsce postoju aut (D-042) [Z]: parking firmy w Rzeszowie, te same współrzędne co ładowarka firmowa w atrapie
-- Tessie (lib/tessie/mock-data.ts). To stałe miejsce odbioru auta, nie położenie z Tessie.
update public.vehicles set parking_lat = 50.0413, parking_lng = 21.999, parking_label = 'Parking firmy, Rzeszów'
 where kind = 'ice';
update public.vehicles set parking_lat = 50.0413, parking_lng = 21.999, parking_label = 'Parking firmy, Rzeszów (przy ładowarce)'
 where kind = 'ev';

-- Lista celów rezerwacji (D-042): cele z tabeli rezerwacji w treści zadania.
insert into public.reservation_purposes (name) values
  ('Klient w Tarnowie'), ('Klient w Rzeszowie'), ('Oddział firmy'), ('Urząd w Rzeszowie');

-- =====================================================================================================================
-- Dane z tabel treści zadania (F6). Te same identyfikatory i wartości co tests/golden/task-data.ts: test golden
-- liczy alerty z danych w pamięci, a test API (tests/api/rules-engine.test.ts) z tej bazy; oba muszą dać to samo.
-- Zmiana tutaj = zmiana task-data.ts i oczekiwań testu golden.
-- =====================================================================================================================

-- Osoby z arkusza jako fikcyjne konta bez hasła (domena .invalid, logowanie niemożliwe). Profil i rola wprost:
-- zaproszenie wymagałoby admina, a admin w seedzie zmieniłby ścieżkę pierwszego admina (bootstrap) w testach.
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at) values
  ('20000000-0000-4000-8000-000000000001', 'anna.k@przyklad.invalid', '{"provider": "google"}', '{"full_name": "Anna K."}', 'authenticated', 'authenticated', '2026-10-01 09:00+02', '2026-10-01 09:00+02'),
  ('20000000-0000-4000-8000-000000000002', 'tomasz.r@przyklad.invalid', '{"provider": "google"}', '{"full_name": "Tomasz R."}', 'authenticated', 'authenticated', '2026-10-01 09:00+02', '2026-10-01 09:00+02'),
  ('20000000-0000-4000-8000-000000000003', 'ewa.s@przyklad.invalid', '{"provider": "google"}', '{"full_name": "Ewa S."}', 'authenticated', 'authenticated', '2026-10-01 09:00+02', '2026-10-01 09:00+02'),
  ('20000000-0000-4000-8000-000000000004', 'marek.w@przyklad.invalid', '{"provider": "google"}', '{"full_name": "Marek W."}', 'authenticated', 'authenticated', '2026-10-01 09:00+02', '2026-10-01 09:00+02');
insert into public.profiles (id, email, display_name, created_at)
select id, email, raw_user_meta_data ->> 'full_name', created_at from auth.users where email like '%@przyklad.invalid';
insert into public.user_roles (user_id, role)
select id, 'employee' from auth.users where email like '%@przyklad.invalid';

-- Arkusz rezerwacji: n, auto, osoba, dzień, od, do, cel, licznik przy wydaniu i zwrocie. Arkusz nie podaje chwili
-- utworzenia rezerwacji: dzień przed początkiem [Z] (period_set_at = created_at, D-032). Zwrot o czasie z arkusza.
create temp table seed_sheet (n int, vehicle uuid, person uuid, day date, t_from time, t_to time, purpose text, km_out numeric, km_in numeric);
insert into seed_sheet values
  (1,  '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '2026-11-02', '08:00', '12:30', 'Klient w Tarnowie',  45000, 45170),
  (2,  '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '2026-11-03', '08:00', '16:00', 'Oddział firmy',      45170, 45360),
  (3,  '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', '2026-11-05', '09:00', '11:00', 'Klient w Rzeszowie', 45360, 45395),
  (4,  '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '2026-11-06', '12:00', '18:00', 'Oddział firmy',      45395, 45585),
  (5,  '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '2026-11-09', '08:00', '13:00', 'Klient w Tarnowie',  45915, 46085),
  (6,  '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004', '2026-11-10', '08:00', '17:00', 'Oddział firmy',      46085, 46275),
  (7,  '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '2026-11-12', '08:00', '16:00', 'Klient w Tarnowie',  46275, 46445),
  (8,  '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', '2026-11-13', '10:00', '12:00', 'Urząd w Rzeszowie',  46445, 46465),
  (11, '10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000003', '2026-11-16', '08:00', '15:00', 'Oddział firmy',      12400, 12590),
  (12, '10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002', '2026-11-17', '09:00', '17:00', 'Klient w Tarnowie',  12590, 12760),
  (13, '10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', '2026-11-19', '08:00', '12:00', 'Klient w Rzeszowie', 12760, 12790);

create function pg_temp.seed_id(p_prefix int, p_n int) returns uuid language sql immutable as $$
  select (p_prefix::text || '0000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$$;
create function pg_temp.warsaw(p_day date, p_time time) returns timestamptz language sql immutable as $$
  select (p_day + p_time) at time zone 'Europe/Warsaw'
$$;

-- Jako postgres: rezerwacje w przeszłości i status „zwrócona” są dozwolone (triggery progów pomijają właściciela bazy).
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at, created_by)
select pg_temp.seed_id(3, n), vehicle, person,
       tstzrange(pg_temp.warsaw(day, t_from), pg_temp.warsaw(day, t_to), '[)'), purpose, 'returned',
       pg_temp.warsaw(day, t_from) - interval '1 day', person
from seed_sheet order by n;

insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by)
select pg_temp.seed_id(4, n), pg_temp.seed_id(3, n), pg_temp.warsaw(day, t_from), person, pg_temp.warsaw(day, t_to), person
from seed_sheet order by n;

-- Odczyt przy wydaniu: id(5, n·10 + 1), przy zwrocie: id(5, n·10 + 2). W Tesli to wpis ręczny do porównania (R-05).
insert into public.odometer_readings (id, vehicle_id, usage_id, read_at, km, source, recorded_by)
select pg_temp.seed_id(5, n * 10 + k), vehicle, pg_temp.seed_id(4, n),
       case k when 1 then pg_temp.warsaw(day, t_from) else pg_temp.warsaw(day, t_to) end,
       case k when 1 then km_out else km_in end, 'manual', person
from seed_sheet cross join (values (1), (2)) v(k) order by n, k;

-- Transakcje kartą (plik operatora z zadania), przypisane do rezerwacji jak przy imporcie (D-032).
insert into public.fuel_transactions (id, vehicle_id, card_last4, occurred_at, station, liters, amount_pln, receipt_signature, reservation_id)
select pg_temp.seed_id(6, n), '10000000-0000-4000-8000-000000000001', '4417', pg_temp.warsaw(day, t), station, liters, amount, signature,
       private.covering_reservation('10000000-0000-4000-8000-000000000001', pg_temp.warsaw(day, t))
from (values
  (1, date '2026-11-03', time '08:10', 'Orlen, Rzeszów', 38.00, 231.80, 'Tomasz R.'),
  (2, date '2026-11-07', time '10:15', 'Shell, Kraków',  52.00, 317.20, 'Tomasz R.'),
  (3, date '2026-11-10', time '07:50', 'Orlen, Rzeszów', 35.00, 213.50, 'Marek W.'),
  (4, date '2026-11-12', time '15:30', 'Orlen, Tarnów',  41.00, 250.10, 'Tomasz R.'),
  (5, date '2026-11-13', time '21:10', 'Orlen, Rzeszów', 48.00, 292.80, 'Tomasz R.')
) t(n, day, t, station, liters, amount, signature);

-- Przejazdy Tesli z Tessie: licznik po przejeździe z zadania, przed = po − km. external_id = „tessie-drive-<id>”
-- z atrapy Tessie (lib/tessie/mock-data.ts, id 1–8): synchronizacja rozpoznaje je jako już zapisane (F7).
insert into public.tesla_drives (id, vehicle_id, external_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km, reservation_id)
select pg_temp.seed_id(7, n), '10000000-0000-4000-8000-000000000004', 'tessie-drive-' || n,
       pg_temp.warsaw(d1, t1), pg_temp.warsaw(d2, t2), km, odo - km, odo,
       private.covering_reservation('10000000-0000-4000-8000-000000000004', pg_temp.warsaw(d1, t1))
from (values
  (1, date '2026-11-16', time '08:05', date '2026-11-16', time '09:50',  94, 12494),
  (2, date '2026-11-16', time '13:10', date '2026-11-16', time '14:55',  96, 12590),
  (3, date '2026-11-17', time '09:10', date '2026-11-17', time '10:15',  85, 12675),
  (4, date '2026-11-17', time '15:40', date '2026-11-17', time '16:45',  86, 12761),
  (5, date '2026-11-17', time '20:30', date '2026-11-17', time '22:10', 162, 12923),
  (6, date '2026-11-18', time '07:20', date '2026-11-18', time '09:05', 165, 13088),
  (7, date '2026-11-19', time '08:15', date '2026-11-19', time '08:40',  15, 13103),
  (8, date '2026-11-19', time '11:20', date '2026-11-19', time '11:40',  15, 13118)
) d(n, d1, t1, d2, t2, km, odo);

-- Ładowania: zadanie podaje tylko początek (koniec = początek).
insert into public.tesla_charges (id, vehicle_id, external_id, started_at, ended_at, energy_kwh, cost_pln, charger_type, reservation_id)
select pg_temp.seed_id(8, n), '10000000-0000-4000-8000-000000000004', 'tessie-charge-' || n,
       pg_temp.warsaw(day, t), pg_temp.warsaw(day, t), kwh, cost, charger::public.charger_type,
       private.covering_reservation('10000000-0000-4000-8000-000000000004', pg_temp.warsaw(day, t))
from (values
  (1, date '2026-11-16', time '15:10', 36, 28.80, 'company'),
  (2, date '2026-11-17', time '22:20', 38, 95.00, 'supercharger')
) c(n, day, t, kwh, cost, charger);
