-- Dane floty: RLS, ograniczenia i funkcje (wymagania 3, 6, 8; Z-03, Z-06, Z-07, Z-08, Z-14; analiza §6; D-030).
-- - pracownik widzi zajętość aut (vehicle_availability: auto i okres, bez osoby), a rezerwacje, użycia, liczniki,
--   paliwo, przejazdy i ładowania tylko swoje (przez rezerwację);
-- - księgowość tylko czyta; alerty widzą tylko admin i księgowość; zamknięcie alertu tylko funkcją, z komentarzem,
--   nie we własnej sprawie;
-- - nakładanie rezerwacji odrzuca baza (EXCLUDE), anulowana rezerwacja nie blokuje auta;
-- - created_at, created_by i status nadaje baza (rezerwacja „po fakcie” nie zmieni daty utworzenia, Z-06);
-- - tabele Tesli nie mają kolumn na lokalizację (minimalizacja wymuszona schematem, Z-14).
-- Progi [Z] (rezerwacje wstecz, długość, limit licznika na dobę) i wydanie/zwrot dochodzą w F4 (D-020).
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(92);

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

-- Konta: admin (zaproszenie startowe), drugi admin, dwoje pracowników, księgowa (zaproszenie od admina).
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

-- Dane (jako właściciel bazy; ścieżki zapisu wydania, zwrotu, importu i synchronizacji dochodzą w F4–F7).
insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, tessie_vin) values
  ('b0000000-0000-0000-0000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5, null),
  ('b0000000-0000-0000-0000-000000000002', 'RZ 7777E', 'Tesla Model 3', 'ev', null, null, '5YJ3E1EA7KF000001');
insert into public.fuel_cards (vehicle_id, last4) values ('b0000000-0000-0000-0000-000000000001', '4417');

insert into public.reservations (id, vehicle_id, user_id, period, purpose, status) values
  ('d0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   '[2026-11-02 08:00+01, 2026-11-02 12:30+01)', 'Klient w Tarnowie', 'returned'),
  ('d0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   '[2026-11-03 08:00+01, 2026-11-03 16:00+01)', 'Oddział firmy', 'returned'),
  ('d0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '2 days', now() + interval '2 days 4 hours', '[)'), 'Klient', 'booked'),
  ('d0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() + interval '3 days', now() + interval '3 days 4 hours', '[)'), 'Urząd', 'booked'),
  ('d0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
   '[2026-11-16 08:00+01, 2026-11-16 15:00+01)', 'Oddział firmy', 'returned'),
  ('d0000000-0000-0000-0000-000000000006', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '1 hour', now() + interval '3 hours', '[)'), 'W trakcie', 'booked');

insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by) values
  ('a1000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', '2026-11-02 08:00+01', 'e0000000-0000-0000-0000-000000000001', '2026-11-02 12:30+01', 'e0000000-0000-0000-0000-000000000001'),
  ('a1000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000002', '2026-11-03 08:00+01', 'e0000000-0000-0000-0000-000000000002', '2026-11-03 16:00+01', 'e0000000-0000-0000-0000-000000000002');

insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source, recorded_by) values
  ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', '2026-11-02 08:00+01', 45000, 'manual', 'e0000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', '2026-11-02 12:30+01', 45170, 'manual', 'e0000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', '2026-11-03 08:00+01', 45170, 'manual', 'e0000000-0000-0000-0000-000000000002'),
  ('b0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', '2026-11-03 16:00+01', 45360, 'manual', 'e0000000-0000-0000-0000-000000000002'),
  ('b0000000-0000-0000-0000-000000000002', null, '2026-11-18 09:05+01', 13088, 'tesla_api', null);

insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln, receipt_signature, reservation_id) values
  ('b0000000-0000-0000-0000-000000000001', '4417', '2026-11-03 08:10+01', 'Orlen, Rzeszów', 38, 231.80, 'Tomasz R.', 'd0000000-0000-0000-0000-000000000002'),
  ('b0000000-0000-0000-0000-000000000001', '4417', '2026-11-07 10:15+01', 'Shell, Kraków', 52, 317.20, 'Tomasz R.', null);

insert into public.tesla_drives (vehicle_id, external_id, started_at, ended_at, distance_km, odometer_end_km, reservation_id) values
  ('b0000000-0000-0000-0000-000000000002', 'drive-1', '2026-11-16 08:05+01', '2026-11-16 09:50+01', 94, 12494, 'd0000000-0000-0000-0000-000000000005'),
  ('b0000000-0000-0000-0000-000000000002', 'drive-5', '2026-11-17 20:30+01', '2026-11-17 22:10+01', 162, 12923, null);
insert into public.tesla_charges (vehicle_id, external_id, started_at, ended_at, energy_kwh, cost_pln, charger_type, reservation_id) values
  ('b0000000-0000-0000-0000-000000000002', 'charge-1', '2026-11-16 15:10+01', '2026-11-16 16:10+01', 36, 28.80, 'company', 'd0000000-0000-0000-0000-000000000005'),
  ('b0000000-0000-0000-0000-000000000002', 'charge-2', '2026-11-17 22:20+01', '2026-11-17 22:50+01', 38, 95.00, 'supercharger', null);

insert into public.alerts (id, rule_code, vehicle_id, period, explanation, evidence, dedupe_key) values
  ('a2000000-0000-0000-0000-000000000001', 'R-02', 'b0000000-0000-0000-0000-000000000001',
   '[2026-11-07 09:45+01, 2026-11-07 10:45+01)', 'Transakcja poza rezerwacją.', '{"fuel_transaction_ids": []}', 'R-02:test-1'),
  ('a2000000-0000-0000-0000-000000000002', 'R-06', 'b0000000-0000-0000-0000-000000000002',
   '[2026-11-17 20:30+01, 2026-11-17 22:10+01)', 'Przejazd bez rezerwacji.', '{}', 'R-06:test-1');
insert into public.alert_people (alert_id, user_id, basis) values
  ('a2000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', 'najbliższa rezerwacja');

-- 1. Pracownik: tylko swoje dane, zajętość bez osób.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(
  (select array_agg(id order by id) from public.reservations),
  array['d0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000006']::uuid[],
  'pracownik widzi tylko swoje rezerwacje'
);
select is((select count(*) from public.reservations where id = 'd0000000-0000-0000-0000-000000000002'), 0::bigint, 'pracownik nie odczyta cudzej rezerwacji po id');
select is((select count(*) from public.reservations where user_id = 'e0000000-0000-0000-0000-000000000002'), 0::bigint, 'pracownik nie odczyta cudzych rezerwacji po user_id');
select is((select array_agg(id) from public.vehicle_usages), array['a1000000-0000-0000-0000-000000000001']::uuid[], 'pracownik widzi tylko swoje użycia');
select is((select array_agg(km::int order by km) from public.odometer_readings), array[45000, 45170], 'pracownik widzi tylko swoje odczyty licznika');
select is((select count(*) from public.fuel_transactions), 0::bigint, 'pracownik nie widzi cudzych ani nieprzypisanych transakcji paliwowych');
select is((select count(*) from public.tesla_drives) + (select count(*) from public.tesla_charges), 0::bigint, 'pracownik nie widzi cudzych ani nieprzypisanych przejazdów i ładowań');
select is((select count(*) from public.vehicles), 2::bigint, 'pracownik widzi auta');
select is((select count(*) from public.fuel_cards), 0::bigint, 'pracownik nie widzi kart paliwowych');
select is((select count(*) from public.alerts) + (select count(*) from public.alert_people), 0::bigint, 'pracownik nie widzi alertów, także o sobie (Z-08)');
select is((select count(*) from public.audit_log), 0::bigint, 'pracownik nie widzi dziennika');
select is(
  (select count(*) from public.vehicle_availability(now(), now() + interval '7 days')),
  3::bigint, 'zajętość: pracownik widzi wszystkie aktywne rezerwacje na okres'
);
select ok(
  exists (select 1 from public.vehicle_availability(now(), now() + interval '7 days') a
          where a.period = (select tstzrange(now() + interval '3 days', now() + interval '3 days 4 hours', '[)'))),
  'zajętość obejmuje cudzą rezerwację (auto i okres)'
);
select throws_ok($$ select * from public.vehicle_availability(now(), now() + interval '63 days') $$, '22023', null, 'zajętość: okres > 62 dni odrzucony');
select throws_ok($$ select * from public.vehicle_availability(now(), now() - interval '1 day') $$, '22023', null, 'zajętość: koniec przed początkiem odrzucony');
reset role;

select is(
  (select proargnames from pg_proc where proname = 'vehicle_availability'),
  array['p_from', 'p_to', 'vehicle_id', 'period']::text[], 'zajętość zwraca tylko auto i okres (bez osoby i celu)'
);

-- Wyłączone konto: nic.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000003');
set local role authenticated;
select is((select count(*) from public.vehicles) + (select count(*) from public.reservations), 0::bigint, 'wyłączone konto nie widzi aut ani rezerwacji');
select throws_ok($$ select * from public.vehicle_availability(now(), now() + interval '1 day') $$, '42501', null, 'wyłączone konto: zajętość odrzucona');
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000003', tstzrange(now() + interval '10 days', now() + interval '10 days 1 hour', '[)'), 'x') $$,
  '42501', null, 'wyłączone konto: rezerwacja odrzucona'
);
reset role;

-- 2. Pracownik: zapis rezerwacji.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '5 days', now() + interval '7 days', '[)'), 'Wyjazd kilkudniowy') $$,
  'pracownik rezerwuje dla siebie (kilka dni)'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
             tstzrange(now() + interval '8 days', now() + interval '9 days', '[)'), 'Za koleżankę') $$,
  '42501', null, 'pracownik nie rezerwuje dla innej osoby'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose, created_at)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '8 days', now() + interval '9 days', '[)'), 'Data wstecz', now() - interval '30 days') $$,
  '42501', null, 'pracownik nie ustawia created_at (Z-06)'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose, status)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '8 days', now() + interval '9 days', '[)'), 'Od razu zwrócona', 'returned') $$,
  '42501', null, 'pracownik nie ustawia statusu przy dodaniu'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose, created_by)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '8 days', now() + interval '9 days', '[)'), 'Podszycie', 'a0000000-0000-0000-0000-000000000001') $$,
  '42501', null, 'pracownik nie ustawia created_by'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '3 days 2 hours', now() + interval '3 days 6 hours', '[)'), 'Nakłada się') $$,
  '23P01', null, 'nakładanie na cudzą rezerwację odrzucone przez bazę (EXCLUDE)'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '8 days', now() + interval '9 days', '(]'), 'Zły zakres') $$,
  '23514', null, 'zakres inny niż [) odrzucony'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '8 days', null, '[)'), 'Bez końca') $$,
  '23514', null, 'zakres bez końca odrzucony'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '8 days', now() + interval '9 days', '[)'), '   ') $$,
  '23514', null, 'pusty cel odrzucony'
);
select is(
  (select created_at = now() and created_by = 'e0000000-0000-0000-0000-000000000001' and status = 'booked'
     from public.reservations where purpose = 'Wyjazd kilkudniowy'),
  true, 'created_at, created_by i status nadaje baza'
);

-- Zmiany: tylko swoje, przyszłe, w stanie booked; bez statusów in_use/returned.
select lives_ok(
  $$ update public.reservations set purpose = 'Klient w Krośnie' where id = 'd0000000-0000-0000-0000-000000000003' $$,
  'pracownik zmienia cel swojej przyszłej rezerwacji'
);
update public.reservations set purpose = 'Przejęta' where id = 'd0000000-0000-0000-0000-000000000004';
update public.reservations set purpose = 'Zmiana historii' where id = 'd0000000-0000-0000-0000-000000000001';
update public.reservations set purpose = 'Zmiana trwającej' where id = 'd0000000-0000-0000-0000-000000000006';
select throws_ok(
  $$ update public.reservations set status = 'returned' where id = 'd0000000-0000-0000-0000-000000000003' $$,
  'FG005', null, 'pracownik nie ustawia statusu returned (F4: trigger przed polityką)'
);
select throws_ok(
  $$ update public.reservations set user_id = 'e0000000-0000-0000-0000-000000000002' where id = 'd0000000-0000-0000-0000-000000000003' $$,
  '42501', null, 'pracownik nie przepisuje rezerwacji na inną osobę'
);
select throws_ok(
  $$ update public.reservations set created_at = now() - interval '1 year' where id = 'd0000000-0000-0000-0000-000000000003' $$,
  '42501', null, 'pracownik nie zmienia created_at'
);
select throws_ok(
  $$ delete from public.reservations where id = 'd0000000-0000-0000-0000-000000000003' $$,
  '42501', null, 'pracownik nie usuwa rezerwacji (tylko anuluje)'
);
select lives_ok(
  $$ update public.reservations set status = 'cancelled' where id = 'd0000000-0000-0000-0000-000000000003' $$,
  'pracownik anuluje swoją przyszłą rezerwację'
);
select throws_ok(
  $$ insert into public.odometer_readings (vehicle_id, read_at, km, source) values ('b0000000-0000-0000-0000-000000000001', now(), 1, 'manual') $$,
  '42501', null, 'pracownik nie dopisuje odczytu licznika bezpośrednio (wydanie i zwrot w F4)'
);
select throws_ok(
  $$ insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln)
     values ('b0000000-0000-0000-0000-000000000001', '4417', now(), 'x', 1, 1) $$,
  '42501', null, 'pracownik nie dopisuje transakcji paliwowej'
);
select throws_ok(
  $$ insert into public.vehicles (plate, name, kind) values ('RZ 0001E', 'Nowe', 'ev') $$,
  '42501', null, 'pracownik nie dodaje auta'
);
select throws_ok(
  $$ update public.alerts set status = 'closed' $$,
  '42501', null, 'pracownik nie zmienia alertów'
);
reset role;

select is(
  (select array_agg(purpose order by id) from public.reservations
    where id in ('d0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000006')),
  array['Klient w Tarnowie', 'Urząd', 'W trakcie'],
  'cudza, historyczna i trwająca rezerwacja bez zmian'
);
select is(
  (select status::text from public.reservations where id = 'd0000000-0000-0000-0000-000000000003'),
  'cancelled', 'rezerwacja anulowana'
);

-- Anulowana rezerwacja nie blokuje auta.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
             tstzrange(now() + interval '2 days', now() + interval '2 days 4 hours', '[)'), 'Termin po anulowanej') $$,
  'termin anulowanej rezerwacji jest wolny'
);
update public.reservations set status = 'booked' where id = 'd0000000-0000-0000-0000-000000000003';
reset role;
select is(
  (select status::text from public.reservations where id = 'd0000000-0000-0000-0000-000000000003'),
  'cancelled', 'cudzej anulowanej nie da się przywrócić (RLS: 0 wierszy)'
);

-- 3. Księgowość: tylko odczyt.
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*) from public.reservations), 8::bigint, 'księgowość widzi wszystkie rezerwacje');
select is((select count(*) from public.odometer_readings), 5::bigint, 'księgowość widzi wszystkie odczyty');
select is((select count(*) from public.fuel_transactions), 2::bigint, 'księgowość widzi wszystkie transakcje');
select is((select count(*) from public.tesla_drives) + (select count(*) from public.tesla_charges), 4::bigint, 'księgowość widzi przejazdy i ładowania');
select is((select count(*) from public.alerts), 2::bigint, 'księgowość widzi alerty');
select is((select count(*) from public.fuel_cards), 1::bigint, 'księgowość widzi karty');
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '20 days', now() + interval '21 days', '[)'), 'x') $$,
  '42501', null, 'księgowość nie dodaje rezerwacji'
);
update public.reservations set purpose = 'Zmiana księgowej' where id = 'd0000000-0000-0000-0000-000000000004';
select throws_ok($$ select public.close_alert('a2000000-0000-0000-0000-000000000002', 'Wyjaśnione z kierowcą.') $$, '42501', null, 'księgowość nie zamyka alertu');
update public.vehicles set tank_capacity_l = 80;
reset role;
select is((select tank_capacity_l from public.vehicles where plate = 'RZ 1234A'), 50.0, 'księgowość nie zmienia aut (RLS: 0 wierszy)');
select is((select purpose from public.reservations where id = 'd0000000-0000-0000-0000-000000000004'), 'Urząd', 'księgowość nie zmienia rezerwacji');

-- 4. Admin.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*) from public.reservations), 8::bigint, 'admin widzi wszystkie rezerwacje');
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
             tstzrange(now() + interval '20 days', now() + interval '21 days', '[)'), 'Rezerwacja przez admina') $$,
  'admin rezerwuje dla pracownika'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000003',
             tstzrange(now() + interval '22 days', now() + interval '23 days', '[)'), 'Dla wyłączonego') $$,
  '42501', null, 'admin nie rezerwuje dla wyłączonego konta'
);
select throws_ok($$ delete from public.reservations where purpose = 'Rezerwacja przez admina' $$, '42501', null, 'admin nie usuwa rezerwacji');
select lives_ok($$ update public.vehicles set tank_capacity_l = 55 where plate = 'RZ 1234A' $$, 'admin zmienia pojemność baku');
select lives_ok(
  $$ insert into public.vehicles (plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values ('RZ 2000B', 'Fabia', 'ice', 45, 5.8) $$,
  'admin dodaje auto'
);
select throws_ok($$ delete from public.vehicles where plate = 'RZ 2000B' $$, '42501', null, 'admin nie usuwa auta (historia)');
select throws_ok($$ update public.alerts set status = 'closed' $$, '42501', null, 'admin nie zmienia alertu bezpośrednio');
select throws_ok($$ delete from public.alerts $$, '42501', null, 'admin nie usuwa alertów');

-- Zamknięcie alertu: komentarz, nie we własnej sprawie (Z-07).
select throws_ok(
  $$ select public.close_alert('a2000000-0000-0000-0000-000000000002', 'za krótki') $$,
  '22023', null, 'komentarz krótszy niż 10 znaków odrzucony'
);
select lives_ok(
  $$ select public.close_alert('a2000000-0000-0000-0000-000000000002', '  Przestawienie auta na parkingu, potwierdzone.  ') $$,
  'admin zamyka alert z komentarzem'
);
select throws_ok(
  $$ select public.close_alert('a2000000-0000-0000-0000-000000000002', 'Drugie zamknięcie tego samego.') $$,
  'P0002', null, 'zamknięty alert nie zamyka się drugi raz'
);
reset role;

select results_eq(
  $$ select status::text, closed_by, close_comment, closed_at = now() from public.alerts where id = 'a2000000-0000-0000-0000-000000000002' $$,
  $$ values ('closed', 'a0000000-0000-0000-0000-000000000001'::uuid, 'Przestawienie auta na parkingu, potwierdzone.', true) $$,
  'alert zamknięty: kto, kiedy, komentarz'
);
select is(
  (select actor_id from public.audit_log where table_name = 'alerts' and operation = 'UPDATE'
     and row_id = 'a2000000-0000-0000-0000-000000000002'),
  'a0000000-0000-0000-0000-000000000001'::uuid, 'zamknięcie alertu w dzienniku z autorem'
);

select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.close_alert('a2000000-0000-0000-0000-000000000001', 'Zamykam alert, w którym jestem.') $$,
  '42501', null, 'admin nie zamyka alertu, w którym jest osobą powiązaną'
);
reset role;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.close_alert('a2000000-0000-0000-0000-000000000001', 'Pracownik zamyka alert.') $$,
  '42501', null, 'pracownik nie zamyka alertu'
);
reset role;

-- 5. Ograniczenia (także dla właściciela bazy).
select throws_ok(
  $$ update public.alerts set status = 'closed', closed_at = now(), closed_by = 'a0000000-0000-0000-0000-000000000001'
     where id = 'a2000000-0000-0000-0000-000000000001' $$,
  '23514', null, 'zamknięty alert bez komentarza odrzucony (CHECK)'
);
select throws_ok(
  $$ insert into public.vehicles (plate, name, kind) values ('RZ 3000C', 'Bez baku', 'ice') $$,
  '23514', null, 'auto spalinowe bez pojemności baku i normy odrzucone'
);
select throws_ok(
  $$ insert into public.vehicles (plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values ('rz 3000c', 'Fabia', 'ice', 45, 5.8) $$,
  '23514', null, 'numer rejestracyjny w postaci kanonicznej (wielkie litery, spacja)'
);
select throws_ok(
  $$ insert into public.fuel_cards (vehicle_id, last4) values ('b0000000-0000-0000-0000-000000000001', '44a7') $$,
  '23514', null, 'karta: tylko 4 cyfry'
);
select throws_ok(
  $$ insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln)
     values ('b0000000-0000-0000-0000-000000000001', '4417', now(), 'x', -5, 1) $$,
  '23514', null, 'transakcja: litry > 0'
);
select throws_ok(
  $$ insert into public.tesla_drives (vehicle_id, external_id, started_at, ended_at, distance_km)
     values ('b0000000-0000-0000-0000-000000000002', 'drive-1', now(), now(), 1) $$,
  '23505', null, 'przejazd: external_id unikalny (ponowne pobranie bez duplikatów)'
);
select throws_ok(
  $$ insert into public.odometer_readings (vehicle_id, read_at, km, source) values ('b0000000-0000-0000-0000-000000000002', '2026-11-01 08:00+01', -1, 'tesla_api') $$,
  '23514', null, 'licznik nieujemny (auto bez odczytów, więc decyduje CHECK, a nie trigger F4)'
);
select col_type_is('public', 'fuel_transactions', 'liters', 'numeric(6,2)', 'litry jako numeric, nie float');

-- 6. Minimalizacja danych Tesli (Z-14): brak kolumn na lokalizację.
select is(
  (select array_agg(table_name || '.' || column_name order by 1) from information_schema.columns
    where table_schema = 'public' and table_name in ('tesla_drives', 'tesla_charges')
      and column_name ~* '(lat|lon|lng|coord|address|location|place|city|route|path|gps|geo|station|name)'),
  null, 'tabele Tesli bez kolumn na lokalizację'
);

-- 7. Dziennik: tabele audytowane mają trigger audytu.
select is(
  (select array_agg(t order by t) from unnest(array[
     'reservations', 'vehicle_usages', 'odometer_readings', 'alerts', 'alert_people', 'vehicles', 'fuel_cards'
   ]) as t
   where not exists (
     select 1 from pg_trigger tg join pg_proc p on p.oid = tg.tgfoid
     where tg.tgrelid = ('public.' || t)::regclass and p.proname = 'audit_row_change' and not tg.tgisinternal
   )),
  null, 'tabele floty audytowane'
);

-- 8. Przegląd F3, W1 (Z-06): przesunięcie rezerwacji w przeszłość. Pracownik nie ustawi okresu zaczynającego się
--    przed chwilą zmiany, a każda zmiana okresu zapisuje period_set_at (reguły porównują z nim chwilę zdarzenia).
update public.reservations set created_at = now() - interval '2 days', period_set_at = now() - interval '2 days'
 where id = 'd0000000-0000-0000-0000-000000000004';
select is(
  (select period_set_at from public.reservations where id = 'd0000000-0000-0000-0000-000000000004'),
  now() - interval '2 days', 'period_set_at bez zmiany okresu zostaje'
);
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ update public.reservations set period = tstzrange(now() - interval '1 day', now() - interval '20 hours', '[)')
     where id = 'd0000000-0000-0000-0000-000000000004' $$,
  'FG001', null, 'W1: pracownik nie przesuwa swojej rezerwacji w przeszłość (F4: trigger przed polityką)'
);
select throws_ok(
  $$ update public.reservations set period = tstzrange(now() - interval '1 minute', now() + interval '4 hours', '[)')
     where id = 'd0000000-0000-0000-0000-000000000004' $$,
  '42501', null, 'W1: ani na okres, który już się zaczął'
);
select lives_ok(
  $$ update public.reservations set period = tstzrange(now() + interval '4 days', now() + interval '4 days 2 hours', '[)')
     where id = 'd0000000-0000-0000-0000-000000000004' $$,
  'pracownik przesuwa swoją rezerwację na inny przyszły termin'
);
select throws_ok(
  $$ update public.reservations set period_set_at = now() - interval '1 year' where id = 'd0000000-0000-0000-0000-000000000004' $$,
  '42501', null, 'pracownik nie ustawia period_set_at'
);
reset role;
select results_eq(
  $$ select period_set_at = now(), created_at = now() - interval '2 days' from public.reservations
      where id = 'd0000000-0000-0000-0000-000000000004' $$,
  $$ values (true, true) $$,
  'W1: zmiana okresu ustawia period_set_at na chwilę zmiany, created_at bez zmian'
);
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
-- D-040 (W-1): admin też nie przenosi rezerwacji w przeszłość przez REST; przeszłość poprawia tylko
-- admin_amend_reservation (skrócenie albo anulowanie z komentarzem).
select throws_ok(
  $$ update public.reservations set period = tstzrange('2026-11-04 08:00+01', '2026-11-04 10:00+01', '[)')
     where id = 'd0000000-0000-0000-0000-000000000004' $$,
  'FG001', null, 'D-040: admin nie przenosi rezerwacji w przeszłość ...'
);
reset role;
select is(
  (select period_set_at from public.reservations where id = 'd0000000-0000-0000-0000-000000000004'),
  now(), '... a period_set_at pokazuje ostatnią udaną zmianę okresu'
);
select ok(
  (select period_set_at = created_at from public.reservations where id = 'd0000000-0000-0000-0000-000000000001'),
  'nowa rezerwacja: period_set_at = created_at'
);

-- 9. Przegląd F3, D5: rezerwacja wyłączonego auta odrzucona (zajętość go nie pokazuje).
update public.vehicles set is_active = false where plate = 'RZ 2000B';
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ((select id from public.vehicles where plate = 'RZ 2000B'), 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '40 days', now() + interval '41 days', '[)'), 'Wyłączone auto') $$,
  'FG017', null, 'D5: pracownik nie rezerwuje wyłączonego auta (D-047: trigger z blokadą auta przed RLS)'
);
reset role;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ((select id from public.vehicles where plate = 'RZ 2000B'), 'e0000000-0000-0000-0000-000000000001',
             tstzrange(now() + interval '40 days', now() + interval '41 days', '[)'), 'Wyłączone auto') $$,
  'FG017', null, 'D5: admin też nie rezerwuje wyłączonego auta (D-047: trigger z blokadą auta przed RLS)'
);
reset role;

-- 10. Przegląd F3, D8: TRUNCATE tabel audytowanych omija triggery wierszowe, więc jest blokowany (także właściciel).
select is(
  (select array_agg(t order by t) from unnest(array[
     'allowed_domains', 'invitations', 'profiles', 'user_roles',
     'reservations', 'vehicle_usages', 'odometer_readings', 'alerts', 'alert_people', 'vehicles', 'fuel_cards'
   ]) as t
   where not exists (
     select 1 from pg_trigger tg join pg_proc p on p.oid = tg.tgfoid
     where tg.tgrelid = ('public.' || t)::regclass and p.proname = 'audit_reject_change'
       and (tg.tgtype & 32) <> 0 and not tg.tgisinternal
   )),
  null, 'D8: każda tabela audytowana ma blokadę TRUNCATE'
);
set local role postgres;
select throws_ok($$ truncate public.alert_people $$, '42501', null, 'D8: właściciel nie czyści tabeli audytowanej TRUNCATE-em');
reset role;

select * from finish();
rollback;
