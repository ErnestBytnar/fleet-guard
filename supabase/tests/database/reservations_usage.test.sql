-- F4: progi rezerwacji, wydanie i zwrot, licznik (wymagania 3 i 4; Z-04, Z-06; analiza §6; D-031).
-- - pracownik nie rezerwuje wstecz (tolerancja 15 min), najwyżej 14 dni (doby lokalne, także przy zmianie czasu),
--   co najmniej 15 min, najwyżej 5 aktywnych rezerwacji; admin (korekty) bez tych progów;
-- - statusy in_use i returned ustawiają tylko funkcje check_out i check_in; przez API nikt ich nie zmienia;
-- - wydanie: tylko własna rezerwacja, od 15 min przed początkiem do końca, licznik obowiązkowy dla aut spalinowych,
--   jedno auto wydane najwyżej raz naraz;
-- - zwrot: licznik nie mniejszy niż przy wydaniu; wcześniejszy zwrot skraca okres i zwalnia auto;
-- - licznik nie cofa się względem odczytów wcześniejszych i późniejszych, przyrost najwyżej 1000 km na rozpoczętą
--   dobę; dla Tesli łańcuch tworzą tylko odczyty z API (wpis ręczny służy do porównania, R-05);
-- - skrócenie okresu nie zmienia period_set_at (zdarzenia z trwania rezerwacji nadal są pokryte);
-- - unieważnienie odczytu: tylko admin, z powodem, nie własnego odczytu; nic poza kolumnami unieważnienia.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(71);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

-- Test nie zależy od danych z seeda: auta z seeda znikają w tej transakcji (rollback na końcu).
delete from public.alert_people;
delete from public.alerts;
delete from public.fuel_transactions;
delete from public.tesla_drives;
delete from public.tesla_charges;
delete from public.odometer_readings;
delete from public.vehicle_usages;
delete from public.reservations;
delete from public.fuel_cards;
delete from public.vehicles;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values
  ('szef@firma.pl', 'admin', true, now() + interval '1 day'),
  ('zastepca@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000002', 'zastepca@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000002', 'ewa@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000003', 'byly@firma.pl');
insert into public.invitations (email, role, invited_by, expires_at)
  values ('ksiegowa@firma.pl', 'accounting', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');
update public.profiles set is_active = false where id = 'e0000000-0000-0000-0000-000000000003';

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, tessie_vin) values
  ('b0000000-0000-0000-0000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5, null),
  ('b0000000-0000-0000-0000-000000000002', 'RZ 7777E', 'Tesla Model 3', 'ev', null, null, '5YJ3E1EA7KF000001'),
  ('b0000000-0000-0000-0000-000000000003', 'RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0, null);

-- Historia Octavii z zadania (rezerwacje 4 i 5): zwrot 06.11 18:00 przy 45 585 km.
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status) values
  ('d0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   '[2026-11-06 12:00+01, 2026-11-06 18:00+01)', 'Oddział firmy', 'returned');
insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by) values
  ('a1000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000004', '2026-11-06 12:00+01',
   'e0000000-0000-0000-0000-000000000002', '2026-11-06 18:00+01', 'e0000000-0000-0000-0000-000000000002');
insert into public.odometer_readings (id, vehicle_id, usage_id, read_at, km, source, recorded_by) values
  ('a3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004',
   '2026-11-06 12:00+01', 45395, 'manual', 'e0000000-0000-0000-0000-000000000002'),
  ('a3000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004',
   '2026-11-06 18:00+01', 45585, 'manual', 'e0000000-0000-0000-0000-000000000002');

-- =====================================================================================================================
-- 1. Licznik: monotoniczność i limit na dobę (także dla właściciela bazy; ścieżki zapisu to funkcje i F7).
-- =====================================================================================================================

select lives_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source)
     values ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004', '2026-11-09 08:00+01', 45915, 'manual') $$,
  'luka 330 km przez weekend (06.11 18:00 → 09.11 08:00) przyjęta: to sygnał dla R-04, a nie błąd wpisu'
);
select throws_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source)
     values ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004', '2026-11-09 13:00+01', 45900, 'manual') $$,
  'FG021', null, 'licznik nie cofa się względem wcześniejszego odczytu'
);
select throws_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source)
     values ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004', '2026-11-07 12:00+01', 45950, 'manual') $$,
  'FG025', null, 'odczyt wstawiony między innymi nie przekracza późniejszego (dane nie po kolei; osobny kod, D2)'
);
select lives_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source)
     values ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004', '2026-11-07 12:00+01', 45700, 'manual') $$,
  'odczyt między wcześniejszym i późniejszym przyjęty'
);
select throws_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source)
     values ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004', '2026-11-09 20:00+01', 999999, 'manual') $$,
  'FG022', null, 'absurdalny licznik (999 999) odrzucony: limit 1000 km na dobę (Z-04)'
);
select throws_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source)
     values ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004', '2026-11-09 20:00+01', 46916, 'manual') $$,
  'FG022', null, '1001 km w ciągu jednej rozpoczętej doby odrzucone'
);
select lives_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source)
     values ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004', '2026-11-09 20:00+01', 46915, 'manual') $$,
  '1000 km w ciągu doby przyjęte (granica)'
);
select throws_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source)
     values ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000004', now() + interval '1 hour', 47000, 'manual') $$,
  'FG023', null, 'odczyt z przyszłości odrzucony'
);
select throws_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source)
     values ('b0000000-0000-0000-0000-000000000001', null, '2026-11-10 08:00+01', 47000, 'tesla_api') $$,
  'FG020', null, 'odczyt z API Tesli dla auta spalinowego odrzucony'
);

-- Tesla: łańcuch tylko z odczytów API. Wpis ręczny z 19.11 (12 760, „przepisany” z poprzedniego wiersza) jest
-- zapisany do porównania (R-05) i nie blokuje późniejszych danych z auta.
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status) values
  ('d0000000-0000-0000-0000-000000000009', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
   '[2026-11-19 08:00+01, 2026-11-19 12:00+01)', 'Klient w Rzeszowie', 'returned');
insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by) values
  ('a1000000-0000-0000-0000-000000000009', 'd0000000-0000-0000-0000-000000000009', '2026-11-19 08:00+01',
   'e0000000-0000-0000-0000-000000000002', '2026-11-19 12:00+01', 'e0000000-0000-0000-0000-000000000002');
select lives_ok(
  $$ insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source) values
       ('b0000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000009', '2026-11-19 08:00+01', 12760, 'manual') $$,
  'Tesla: wpis ręczny 12 760 zapisany do porównania'
);
select lives_ok(
  $$ insert into public.odometer_readings (vehicle_id, read_at, km, source) values
       ('b0000000-0000-0000-0000-000000000002', '2026-11-18 09:05+01', 13088, 'tesla_api'),
       ('b0000000-0000-0000-0000-000000000002', '2026-11-19 11:40+01', 13118, 'tesla_api') $$,
  'Tesla: odczyty z auta (13 088, 13 118) przyjęte mimo niższego wpisu ręcznego'
);
select throws_ok(
  $$ insert into public.odometer_readings (vehicle_id, read_at, km, source) values
       ('b0000000-0000-0000-0000-000000000002', '2026-11-20 08:00+01', 13000, 'tesla_api') $$,
  'FG021', null, 'Tesla: odczyt z API też nie cofa się względem wcześniejszego z API'
);

-- Unieważnienie odczytu: tylko admin, z powodem, nie własnego; poza tym odczyt jest niezmienny.
select throws_ok(
  $$ update public.odometer_readings set km = 45000 where id = 'a3000000-0000-0000-0000-000000000002' $$,
  'FG024', null, 'odczytu nie da się zmienić (także właścicielowi bazy), tylko unieważnić'
);
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.void_odometer_reading('a3000000-0000-0000-0000-000000000002', 'Pomyłka przy wpisie, poprawny stan 45 585.') $$,
  '42501', null, 'pracownik nie unieważnia odczytu'
);
select throws_ok(
  $$ update public.odometer_readings set voided_reason = 'Sam sobie unieważniam ten odczyt.' $$,
  '42501', null, 'pracownik nie zmienia odczytów bezpośrednio'
);
reset role;
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.void_odometer_reading('a3000000-0000-0000-0000-000000000002', 'Księgowość unieważnia odczyt.') $$,
  '42501', null, 'księgowość nie unieważnia odczytu'
);
reset role;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.void_odometer_reading('a3000000-0000-0000-0000-000000000002', 'za krótki') $$,
  '22023', null, 'unieważnienie wymaga powodu (co najmniej 10 znaków)'
);
select lives_ok(
  $$ select public.void_odometer_reading('a3000000-0000-0000-0000-000000000002', '  Pomyłka przy wpisie, potwierdzona z kierowcą.  ') $$,
  'admin unieważnia odczyt z powodem'
);
select throws_ok(
  $$ select public.void_odometer_reading('a3000000-0000-0000-0000-000000000002', 'Drugie unieważnienie tego samego.') $$,
  'P0002', null, 'unieważniony odczyt nie unieważnia się drugi raz'
);
reset role;
select results_eq(
  $$ select km::int, voided_reason, voided_by, voided_at = now() from public.odometer_readings where id = 'a3000000-0000-0000-0000-000000000002' $$,
  $$ values (45585, 'Pomyłka przy wpisie, potwierdzona z kierowcą.', 'a0000000-0000-0000-0000-000000000001'::uuid, true) $$,
  'unieważniony odczyt zostaje z wartością, powodem, autorem i chwilą'
);
select is(
  (select count(*) from public.audit_log where table_name = 'odometer_readings' and operation = 'UPDATE'
     and row_id = 'a3000000-0000-0000-0000-000000000002' and actor_id = 'a0000000-0000-0000-0000-000000000001'),
  1::bigint, 'unieważnienie w dzienniku z autorem'
);
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status) values
  ('d0000000-0000-0000-0000-000000000010', 'b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000002',
   '[2026-11-01 08:00+01, 2026-11-01 10:00+01)', 'Zastępca: przegląd', 'returned');
insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by) values
  ('a1000000-0000-0000-0000-000000000010', 'd0000000-0000-0000-0000-000000000010', '2026-11-01 08:00+01', 'a0000000-0000-0000-0000-000000000002');
insert into public.odometer_readings (id, vehicle_id, usage_id, read_at, km, source, recorded_by) values
  ('a3000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000003', 'a1000000-0000-0000-0000-000000000010', '2026-11-01 08:00+01', 1000, 'manual', 'a0000000-0000-0000-0000-000000000002');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.void_odometer_reading('a3000000-0000-0000-0000-000000000003', 'Unieważniam własny odczyt licznika.') $$,
  '42501', null, 'admin nie unieważnia własnego odczytu (Z-07, dwie pary oczu)'
);
reset role;

-- =====================================================================================================================
-- 2. Progi rezerwacji pracownika (Z-06, przeciw blokowaniu floty)
-- =====================================================================================================================

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() - interval '10 minutes', now() + interval '2 hours', '[)'), 'Teraz') $$,
  'rezerwacja „od teraz” z opóźnieniem do 15 min przyjęta'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() - interval '16 minutes', now() + interval '2 hours', '[)'), 'Wstecz') $$,
  'FG001', null, 'rezerwacja zaczynająca się ponad 15 min temu odrzucona (Z-06)'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
             '[2026-11-07 08:00+01, 2026-11-07 12:00+01)', 'Przykrycie soboty') $$,
  'FG001', null, 'rezerwacja po fakcie na miniony weekend odrzucona'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '1 day', now() + interval '1 day 10 minutes', '[)'), 'Za krótko') $$,
  'FG003', null, 'rezerwacja krótsza niż 15 min odrzucona'
);
-- 14 dni liczone w dobach lokalnych: 24.03.2030 12:00 → 07.04.2030 12:00 to 14 dni, ale 335 h (zmiana czasu 31.03).
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
             '[2030-03-24 12:00+01, 2030-04-07 12:00+02)', 'Dwa tygodnie przez zmianę czasu') $$,
  '14 dni lokalnych (335 h przez zmianę czasu) przyjęte'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
             '[2030-05-01 12:00+02, 2030-05-15 12:01+02)', 'Ponad dwa tygodnie') $$,
  'FG002', null, 'rezerwacja dłuższa niż 14 dni odrzucona'
);
select is(
  (select upper(period) - lower(period) from public.reservations where purpose = 'Dwa tygodnie przez zmianę czasu'),
  interval '335 hours', 'baza przechowuje chwile: 14 dni lokalnych przez zmianę czasu = 335 h'
);
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose) values
       ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001', tstzrange(now() + interval '20 days', now() + interval '20 days 1 hour', '[)'), 'Trzecia'),
       ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001', tstzrange(now() + interval '21 days', now() + interval '21 days 1 hour', '[)'), 'Czwarta'),
       ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001', tstzrange(now() + interval '22 days', now() + interval '22 days 1 hour', '[)'), 'Piąta') $$,
  'pięć aktywnych rezerwacji przyjętych'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '23 days', now() + interval '23 days 1 hour', '[)'), 'Szósta') $$,
  'FG004', null, 'szósta aktywna rezerwacja odrzucona (blokowanie floty)'
);
select throws_ok(
  $$ update public.reservations set period = tstzrange(now() + interval '20 days', now() + interval '35 days', '[)')
     where purpose = 'Trzecia' $$,
  'FG002', null, 'wydłużenie zmianą okresu ponad 14 dni odrzucone'
);
select throws_ok(
  $$ update public.reservations set status = 'in_use' where purpose = 'Trzecia' $$,
  'FG005', null, 'pracownik nie ustawia statusu in_use bezpośrednio'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000002',
             tstzrange(now() + interval '60 days', now() + interval '80 days', '[)'), 'Serwis (admin)') $$,
  'admin rezerwuje ponad 14 dni (korekty i serwis bez progów pracownika)'
);
select throws_ok(
  $$ update public.reservations set status = 'returned' where purpose = 'Serwis (admin)' $$,
  'FG005', null, 'admin też nie ustawia statusu returned z pominięciem zwrotu'
);
select throws_ok(
  $$ update public.reservations set status = 'booked' where id = 'd0000000-0000-0000-0000-000000000004' $$,
  'FG005', null, 'admin nie cofa zwróconej rezerwacji do booked'
);
reset role;

-- =====================================================================================================================
-- 3. Wydanie
-- =====================================================================================================================

-- Rezerwacje do wydania (jako właściciel; progi pracownika sprawdzono wyżej).
insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  ('d1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '1 hour', now() + interval '3 hours', '[)'), 'Ewa: trwa'),
  ('d1000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() + interval '10 minutes', now() + interval '2 hours', '[)'), 'Ewa: Tesla za chwilę'),
  ('d1000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() + interval '1 day', now() + interval '1 day 2 hours', '[)'), 'Ewa: Tesla jutro');

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.check_out('d1000000-0000-0000-0000-000000000001', 50000) $$,
  'P0002', null, 'pracownik nie wydaje sobie cudzej rezerwacji (jak brak rezerwacji)'
);
select throws_ok(
  $$ insert into public.vehicle_usages (reservation_id) values ('d1000000-0000-0000-0000-000000000001') $$,
  '42501', null, 'pracownik nie dopisuje użycia bezpośrednio'
);
reset role;

select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.check_out('d1000000-0000-0000-0000-000000000001', 50000) $$,
  '42501', null, 'księgowość nie wydaje aut'
);
reset role;

select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.check_out('d1000000-0000-0000-0000-000000000001', null) $$,
  'FG013', null, 'auto spalinowe: wydanie bez licznika odrzucone'
);
select throws_ok(
  $$ select public.check_out('d1000000-0000-0000-0000-000000000003', null) $$,
  'FG011', null, 'wydanie wcześniej niż 15 min przed początkiem odrzucone'
);
select lives_ok(
  $$ select public.check_out('d1000000-0000-0000-0000-000000000001', 1000) $$,
  'pracownik wydaje sobie auto z licznikiem'
);
select lives_ok(
  $$ select public.check_out('d1000000-0000-0000-0000-000000000002', null) $$,
  'Tesla: wydanie 10 min przed początkiem, bez wpisu licznika (licznik z API)'
);
select throws_ok(
  $$ select public.check_out('d1000000-0000-0000-0000-000000000001', 1000) $$,
  'FG010', null, 'drugie wydanie tej samej rezerwacji odrzucone'
);
reset role;

select results_eq(
  $$ select r.status::text, u.checked_out_at = now(), u.checked_out_by, u.checked_in_at is null
       from public.reservations r join public.vehicle_usages u on u.reservation_id = r.id
      where r.id = 'd1000000-0000-0000-0000-000000000001' $$,
  $$ values ('in_use', true, 'e0000000-0000-0000-0000-000000000002'::uuid, true) $$,
  'wydanie: status in_use, użycie z chwilą i osobą'
);
select results_eq(
  $$ select o.km::int, o.source::text, o.read_at = now(), o.recorded_by from public.odometer_readings o
       join public.vehicle_usages u on u.id = o.usage_id where u.reservation_id = 'd1000000-0000-0000-0000-000000000001' $$,
  $$ values (1000, 'manual', true, 'e0000000-0000-0000-0000-000000000002'::uuid) $$,
  'wydanie: odczyt licznika zapisany jako wpis ręczny osoby wydającej'
);
select is(
  (select count(*) from public.audit_log
    where actor_id = 'e0000000-0000-0000-0000-000000000002' and occurred_at = now()
      and table_name in ('reservations', 'vehicle_usages', 'odometer_readings')),
  5::bigint, 'wydania w dzienniku z autorem (2 × użycie i rezerwacja, 1 odczyt)'
);

-- Jedno auto wydane najwyżej raz naraz: Ewa nie oddała Corolli, a kolejna rezerwacja chce ją wydać.
insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  ('d1000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '3 hours', now() + interval '5 hours', '[)'), 'Jan: po Ewie');
update public.reservations set period = tstzrange(now() - interval '1 hour', now() - interval '5 minutes', '[)')
 where id = 'd1000000-0000-0000-0000-000000000001';
update public.reservations set period = tstzrange(now() - interval '5 minutes', now() + interval '2 hours', '[)')
 where id = 'd1000000-0000-0000-0000-000000000004';
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.check_out('d1000000-0000-0000-0000-000000000004', 1100) $$,
  'FG014', null, 'auto niezwrócone przez poprzednią osobę nie wydaje się drugi raz'
);
reset role;

-- =====================================================================================================================
-- 4. Zwrot (wydanie cofnięte w czasie, bo w jednej transakcji now() jest stałe)
-- =====================================================================================================================

update public.vehicle_usages set checked_out_at = now() - interval '1 hour'
 where reservation_id = 'd1000000-0000-0000-0000-000000000001';
update public.reservations set period = tstzrange(now() + interval '3 hours', now() + interval '5 hours', '[)')
 where id = 'd1000000-0000-0000-0000-000000000004';
update public.reservations set period = tstzrange(now() - interval '1 hour', now() + interval '3 hours', '[)')
 where id = 'd1000000-0000-0000-0000-000000000001';
-- Odczyt przy wydaniu cofnięty razem z wydaniem (dla testu; zwykle robi to sam upływ czasu).
alter table public.odometer_readings disable trigger odometer_readings_guard_update;
update public.odometer_readings set read_at = now() - interval '1 hour'
 where usage_id = (select id from public.vehicle_usages where reservation_id = 'd1000000-0000-0000-0000-000000000001');
alter table public.odometer_readings enable trigger odometer_readings_guard_update;
update public.reservations set period_set_at = now() - interval '1 day' where id = 'd1000000-0000-0000-0000-000000000001';

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.check_in('d1000000-0000-0000-0000-000000000001', 1100) $$,
  'P0002', null, 'pracownik nie zwraca cudzej rezerwacji'
);
reset role;

select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.check_in('d1000000-0000-0000-0000-000000000001', 999) $$,
  'FG021', null, 'zwrot z licznikiem niższym niż przy wydaniu odrzucony'
);
select throws_ok(
  $$ select public.check_in('d1000000-0000-0000-0000-000000000001', null) $$,
  'FG013', null, 'auto spalinowe: zwrot bez licznika odrzucony'
);
select throws_ok(
  $$ select public.check_in('d1000000-0000-0000-0000-000000000003', null) $$,
  'FG015', null, 'zwrot niewydanej rezerwacji odrzucony'
);
select lives_ok(
  $$ select public.check_in('d1000000-0000-0000-0000-000000000001', 1085) $$,
  'wcześniejszy zwrot z licznikiem'
);
reset role;

select results_eq(
  $$ select r.status::text, upper(r.period) = now(), lower(r.period) = now() - interval '1 hour',
            r.period_set_at = now() - interval '1 day', u.checked_in_at = now(), u.checked_in_by
       from public.reservations r join public.vehicle_usages u on u.reservation_id = r.id
      where r.id = 'd1000000-0000-0000-0000-000000000001' $$,
  $$ values ('returned', true, true, true, true, 'e0000000-0000-0000-0000-000000000002'::uuid) $$,
  'wcześniejszy zwrot skraca okres do chwili zwrotu; period_set_at bez zmian (skrócenie niczego nie pokrywa)'
);
select ok(
  not exists (select 1 from public.vehicle_availability(now(), now() + interval '3 hours') a
              where a.vehicle_id = 'b0000000-0000-0000-0000-000000000003'),
  'po wcześniejszym zwrocie zajętość nie pokazuje auta do końca pierwotnego okresu'
);

-- Jan ma już 5 aktywnych rezerwacji; dwie anulowane, żeby test dotyczył zwolnienia auta, a nie limitu.
update public.reservations set status = 'cancelled' where purpose in ('Czwarta', 'Piąta');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now(), now() + interval '2 hours', '[)'), 'Od chwili zwrotu') $$,
  'nowa rezerwacja od chwili zwrotu przechodzi (auto zwolnione)'
);
reset role;

-- Zwrot przed początkiem okresu (wydanie do 15 min wcześniej): okres skrócony do minuty od początku.
update public.vehicle_usages set checked_out_at = now() - interval '2 minutes'
 where reservation_id = 'd1000000-0000-0000-0000-000000000002';
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select lives_ok(
  $$ select public.check_in('d1000000-0000-0000-0000-000000000002', 12800) $$,
  'Tesla: zwrot z opcjonalnym wpisem licznika (do porównania z API)'
);
reset role;
select results_eq(
  $$ select status::text, upper(period) - lower(period), lower(period) = now() + interval '10 minutes'
       from public.reservations where id = 'd1000000-0000-0000-0000-000000000002' $$,
  $$ values ('returned', interval '1 minute', true) $$,
  'zwrot przed początkiem: okres skrócony do minuty, auto wolne'
);

-- Spóźniony zwrot: okres bez zmian (wydłużenie mogłoby nachodzić na kolejną rezerwację), czas zwrotu w użyciu.
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status) values
  ('d1000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '5 hours', now() - interval '1 hour', '[)'), 'Ewa: spóźniona', 'in_use');
insert into public.vehicle_usages (reservation_id, checked_out_at, checked_out_by) values
  ('d1000000-0000-0000-0000-000000000005', now() - interval '5 hours', 'e0000000-0000-0000-0000-000000000002');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select lives_ok(
  $$ select public.check_in('d1000000-0000-0000-0000-000000000005', 47100) $$,
  'spóźniony zwrot przyjęty'
);
reset role;
select results_eq(
  $$ select r.status::text, upper(r.period) = now() - interval '1 hour', u.checked_in_at = now()
       from public.reservations r join public.vehicle_usages u on u.reservation_id = r.id
      where r.id = 'd1000000-0000-0000-0000-000000000005' $$,
  $$ values ('returned', true, true) $$,
  'spóźniony zwrot: okres bez zmian, rzeczywisty czas zwrotu w użyciu'
);

-- =====================================================================================================================
-- 5. Anulowanie rozpoczętej, niewydanej rezerwacji (auto nieodebrane zwalnia się od razu; D-039: skrócenie do teraz)
-- =====================================================================================================================

insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  ('d1000000-0000-0000-0000-000000000006', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '30 minutes', now() + interval '5 minutes', '[)'), 'Jan: nie odebrał');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.cancel_reservation('d1000000-0000-0000-0000-000000000006') $$,
  'P0002', null, 'pracownik nie anuluje cudzej rezerwacji'
);
select throws_ok(
  $$ select public.cancel_reservation('d1000000-0000-0000-0000-000000000001') $$,
  'FG016', null, 'zwróconej rezerwacji nie da się anulować'
);
reset role;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ select public.cancel_reservation('d1000000-0000-0000-0000-000000000006') $$,
  'pracownik anuluje swoją rozpoczętą, niewydaną rezerwację'
);
reset role;
-- D-039: rozpoczęta rezerwacja nie dostaje statusu cancelled; koniec skrócony do teraz zwalnia auto.
select is(
  (select array[status::text, (upper(period) = now())::text] from public.reservations where id = 'd1000000-0000-0000-0000-000000000006'),
  array['booked', 'true'], 'rozpoczęta rezerwacja skrócona do teraz, nie anulowana (D-039)'
);
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.cancel_reservation('d1000000-0000-0000-0000-000000000003') $$,
  '42501', null, 'księgowość nie anuluje rezerwacji'
);
reset role;

-- =====================================================================================================================
-- 6. period_set_at: skrócenie zachowuje, przesunięcie albo wydłużenie ustawia chwilę zmiany (W1)
-- =====================================================================================================================

update public.reservations set period_set_at = now() - interval '1 day' where id = 'd1000000-0000-0000-0000-000000000003';
update public.reservations set period = tstzrange(now() + interval '1 day', now() + interval '1 day 1 hour', '[)')
 where id = 'd1000000-0000-0000-0000-000000000003';
select is(
  (select period_set_at from public.reservations where id = 'd1000000-0000-0000-0000-000000000003'),
  now() - interval '1 day', 'skrócenie okresu nie zmienia period_set_at'
);
update public.reservations set period = tstzrange(now() + interval '1 day', now() + interval '1 day 3 hours', '[)')
 where id = 'd1000000-0000-0000-0000-000000000003';
select is(
  (select period_set_at from public.reservations where id = 'd1000000-0000-0000-0000-000000000003'),
  now(), 'wydłużenie okresu ustawia period_set_at na chwilę zmiany'
);

-- =====================================================================================================================
-- 7. Konto wyłączone i funkcje bez roli
-- =====================================================================================================================

insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  ('d1000000-0000-0000-0000-000000000007', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000003',
   tstzrange(now() + interval '30 days', now() + interval '30 days 1 hour', '[)'), 'Były pracownik');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000003');
set local role authenticated;
select throws_ok(
  $$ select public.check_out('d1000000-0000-0000-0000-000000000007', 47200) $$,
  '42501', null, 'wyłączone konto nie wydaje auta mimo własnej rezerwacji'
);
select throws_ok(
  $$ select public.cancel_reservation('d1000000-0000-0000-0000-000000000007') $$,
  '42501', null, 'wyłączone konto nie anuluje'
);
reset role;

select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('check_out', 'check_in', 'cancel_reservation', 'void_odometer_reading')
      and p.prosecdef),
  array['cancel_reservation', 'check_in', 'check_out', 'void_odometer_reading'],
  'funkcje wydania, zwrotu, anulowania i unieważnienia istnieją jako SECURITY DEFINER'
);
select ok(
  not has_function_privilege('anon', 'public.check_out(uuid, numeric)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.check_in(uuid, numeric)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.cancel_reservation(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.void_odometer_reading(uuid, text)', 'EXECUTE'),
  'anon nie woła funkcji F4'
);

select * from finish();
rollback;
