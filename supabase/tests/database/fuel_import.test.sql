-- Import transakcji paliwowych (wymaganie 5, Z-13, Z-14; F5; D-013, D-032):
-- - import tylko przez public.import_fuel_transactions() i tylko dla aktywnego admina; pracownik, księgowość
--   i bezpośredni zapis do tabel dostają odmowę;
-- - wiersze błędne formalnie odrzucone z numerem linii (także te, które przeszłyby parser aplikacji: obrona
--   w głąb), podejrzane (52 l, karta innego auta, nieznana karta) zaimportowane;
-- - ten sam plik drugi raz i ten sam wiersz w innym pliku nie tworzą duplikatów (klucz naturalny: auto, karta,
--   chwila, litry, kwota; bez stacji i podpisu, które bywają różnie zapisane);
-- - transakcja trafia do rezerwacji, która ją pokrywa: ±30 min od okresu i period_set_at WCZEŚNIEJ niż
--   transakcja (D-032); anulowana i dopisana po fakcie nie pokrywają. Od tego zależy, czyje to „swoje” dane (RLS);
-- - historia importów i błędów: admin i księgowość; dziennik zmian z autorem; TRUNCATE zablokowany.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(50);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;
-- Wiersz tak, jak wysyła go aplikacja po parsowaniu (lib/csv/parse-fuel.ts).
create function pg_temp.row(p_line int, p_at text, p_plate text, p_card text, p_liters text, p_amount text,
                            p_station text default 'Orlen, Rzeszów', p_signature text default null)
returns jsonb language sql as $$
  select jsonb_build_object('line', p_line, 'occurred_at', p_at, 'plate', p_plate, 'card_last4', p_card,
                            'station', p_station, 'liters', p_liters, 'amount_pln', p_amount, 'signature', p_signature)
$$;
create function pg_temp.sha(p_seed text) returns text language sql as $$ select encode(sha256(p_seed::bytea), 'hex') $$;

-- Test nie zależy od danych z seeda: dane floty z seeda znikają w tej transakcji (rollback na końcu).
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
insert into public.invitations (email, role, bootstrap, expires_at) values ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000002', 'ewa@firma.pl');
insert into public.invitations (email, role, invited_by, expires_at)
  values ('ksiegowa@firma.pl', 'accounting', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000003', 'RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0);
insert into public.fuel_cards (vehicle_id, last4) values
  ('b0000000-0000-0000-0000-000000000001', '4417'),
  ('b0000000-0000-0000-0000-000000000003', '1111');

-- r1: Jan, 10.11 08:00–17:00, ustawiona dzień wcześniej (pokrywa 07:50 w tolerancji).
-- r2: Ewa, 12.11 08:00–16:00, okres ustawiony 15:40, czyli PO tankowaniu 15:30 (D-032: nie pokrywa).
-- r3: Jan, 13.11 20:00–23:00, anulowana (nie pokrywa).
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at) values
  ('d3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   '[2026-11-10 08:00+01, 2026-11-10 17:00+01)', 'Oddział firmy', 'returned', '2026-11-09 12:00+01'),
  ('d3000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   '[2026-11-12 08:00+01, 2026-11-12 16:00+01)', 'Klient w Tarnowie', 'returned', '2026-11-12 15:40+01'),
  ('d3000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   '[2026-11-13 20:00+01, 2026-11-13 23:00+01)', 'Wieczór', 'cancelled', '2026-11-01 12:00+01');

-- Plik A: transakcje Octavii z zadania (czas w UTC, jak po parsowaniu), nieznany numer, błąd z parsera.
create temp table file_a as select jsonb_build_array(
  pg_temp.row(2, '2026-11-03T07:10:00.000Z', 'RZ 1234A', '4417', '38.00', '231.80', 'Orlen, Rzeszów', 'Tomasz R.'),
  pg_temp.row(3, '2026-11-07T09:15:00.000Z', 'RZ 1234A', '4417', '52.00', '317.20', 'Shell, Kraków', 'Tomasz R.'),
  pg_temp.row(4, '2026-11-10T06:50:00.000Z', 'RZ 1234A', '4417', '35.00', '213.50', 'Orlen, Rzeszów', 'Marek W.'),
  pg_temp.row(5, '2026-11-12T14:30:00.000Z', 'RZ 1234A', '4417', '41.00', '250.10', 'Orlen, Tarnów', 'Tomasz R.'),
  pg_temp.row(6, '2026-11-13T20:10:00.000Z', 'RZ 1234A', '4417', '48.00', '292.80', 'Orlen, Rzeszów', 'Tomasz R.'),
  pg_temp.row(8, '2026-11-14T10:00:00.000Z', 'KR 99999', '4417', '30.00', '183.00')
) as rows_json;
grant select on file_a to authenticated;

select has_function('public', 'import_fuel_transactions', array['text', 'text', 'jsonb', 'jsonb'], 'funkcja importu istnieje');

-- 1. Kto może importować.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.import_fuel_transactions('a.csv', pg_temp.sha('a'), (select rows_json from file_a), '[]') $$,
  '42501', null, 'pracownik nie importuje'
);
select throws_ok(
  $$ insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln)
     values ('b0000000-0000-0000-0000-000000000001', '4417', now(), 'x', 1, 1) $$,
  '42501', null, 'pracownik nie dopisuje transakcji bezpośrednio'
);
reset role;

select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.import_fuel_transactions('a.csv', pg_temp.sha('a'), (select rows_json from file_a), '[]') $$,
  '42501', null, 'księgowość nie importuje (tylko odczyt)'
);
reset role;

-- 2. Admin: plik A.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
create temp table result_a on commit drop as
  select public.import_fuel_transactions(
    'transakcje-listopad.csv', pg_temp.sha('a'), (select rows_json from file_a),
    '[{"line": 7, "message": "litry: liczba większa od zera, najwyżej 2 miejsca po przecinku (np. 52,00)."}]'
  ) as r;
select is((select (r ->> 'inserted')::int from result_a), 5, 'plik A: 5 transakcji z zadania zapisanych');
select is((select (r ->> 'duplicates')::int from result_a), 0, 'plik A: bez duplikatów');
select is((select (r ->> 'rejected')::int from result_a), 2, 'plik A: 2 wiersze odrzucone (parser i nieznany numer)');
select is(
  (select jsonb_agg(e ->> 'line' order by (e ->> 'line')::int) from result_a, jsonb_array_elements(r -> 'errors') e),
  '["7", "8"]'::jsonb, 'raport podaje numery linii odrzuconych wierszy'
);
select matches(
  (select e ->> 'message' from result_a, jsonb_array_elements(r -> 'errors') e where (e ->> 'line')::int = 8),
  'nr_rejestracyjny', 'nieznany numer rejestracyjny: opis błędu'
);
select is((select (r ->> 'previous_imports')::int from result_a), 0, 'plik A wgrany pierwszy raz');
select is(
  (select liters from public.fuel_transactions where occurred_at = '2026-11-07 10:15+01'), 52.00::numeric(6, 2),
  '52 l przy baku 50 l zaimportowane (podejrzane, nie błędne)'
);

-- 3. Ten sam plik drugi raz: 0 nowych, wszystkie jako duplikaty, informacja o wcześniejszym wgraniu.
create temp table result_again on commit drop as
  select public.import_fuel_transactions('transakcje-listopad (1).csv', pg_temp.sha('a'), (select rows_json from file_a), '[]') as r;
select is((select (r ->> 'inserted')::int from result_again), 0, 'ten sam plik drugi raz: 0 nowych transakcji');
select is((select (r ->> 'duplicates')::int from result_again), 5, 'ten sam plik drugi raz: 5 duplikatów');
select is(
  (select r -> 'duplicate_lines' from result_again), '[2, 3, 4, 5, 6]'::jsonb, 'duplikaty z numerami linii'
);
select is((select (r ->> 'previous_imports')::int from result_again), 1, 'raport: ten plik był już wgrany');
select is((select count(*)::int from public.fuel_transactions), 5, 'w bazie nadal 5 transakcji');

-- 4. Ten sam wiersz w innym pliku (inny zapis stacji i podpisu): duplikat. Plus podejrzane, ale poprawne formalnie.
create temp table result_b on commit drop as
  select public.import_fuel_transactions('inny-plik.csv', pg_temp.sha('b'), jsonb_build_array(
    pg_temp.row(2, '2026-11-07T10:15:00+01:00', 'RZ 1234A', '4417', '52', '317.2', 'SHELL KRAKÓW', 'T. R.'),
    pg_temp.row(3, '2026-11-15T09:00:00.000Z', 'RZ 1234A', '1111', '20.00', '122.00'),
    pg_temp.row(4, '2026-11-15T10:00:00.000Z', 'RZ 1234A', '9999', '20.00', '122.00'),
    pg_temp.row(5, '2026-11-15T11:00:00.000Z', 'RZ 1234A', '4417', '20.00', '122.00'),
    pg_temp.row(6, '2026-11-15T11:00:00.000Z', 'RZ 1234A', '4417', '20.00', '122.00')
  ), '[]') as r;
select is((select r -> 'duplicate_lines' from result_b), '[2, 6]'::jsonb,
  'ten sam wiersz w innym pliku i powtórzony w tym samym pliku: duplikaty');
select is((select (r ->> 'inserted')::int from result_b), 3, 'karta innego auta i nieznana karta zaimportowane (reguła R-08)');

-- 5. Obrona w głąb: wiersze, które przeszłyby obok parsera aplikacji (wywołanie API wprost).
create temp table result_c on commit drop as
  select public.import_fuel_transactions('zle.csv', pg_temp.sha('c'), jsonb_build_array(
    pg_temp.row(2, to_char(now() + interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'RZ 1234A', '4417', '10.00', '61.00'),
    pg_temp.row(3, '2026-11-16T10:00:00.000Z', 'RZ 1234A', '4417', '10.005', '61.00'),
    pg_temp.row(4, '2026-11-16T10:00:00.000Z', 'RZ 1234A', '4417', '-10.00', '61.00'),
    pg_temp.row(5, '2026-11-16 10:00', 'RZ 1234A', '4417', '10.00', '61.00'),
    pg_temp.row(6, 'jutro', 'RZ 1234A', '4417', '10.00', '61.00'),
    pg_temp.row(7, '2026-11-16T10:00:00.000Z', 'RZ 1234A', '44', '10.00', '61.00'),
    pg_temp.row(8, '2026-11-16T10:00:00.000Z', 'RZ 1234A', '4417', '10.00', '61.00', ''),
    pg_temp.row(9, '2026-11-16T10:00:00.000Z', 'RZ 1234A', '4417', 'dużo', '61.00')
  ), '[]') as r;
select is((select (r ->> 'inserted')::int from result_c), 0, 'API wprost: żaden błędny wiersz nie przeszedł');
select is((select (r ->> 'rejected')::int from result_c), 8, 'API wprost: 8 wierszy odrzuconych z opisem');
select matches(
  (select e ->> 'message' from result_c, jsonb_array_elements(r -> 'errors') e where (e ->> 'line')::int = 2),
  'przyszłości', 'data z przyszłości odrzucona'
);
select matches(
  (select e ->> 'message' from result_c, jsonb_array_elements(r -> 'errors') e where (e ->> 'line')::int = 5),
  'strefy', 'data bez strefy odrzucona (nie zgadujemy strefy sesji)'
);

-- 6. Wejście całego wywołania.
select throws_ok(
  $$ select public.import_fuel_transactions('a.csv', 'nie-hash', (select rows_json from file_a), '[]') $$,
  '22023', null, 'skrót pliku musi być SHA-256 (hex)'
);
select throws_ok(
  $$ select public.import_fuel_transactions(E'a\n.csv', pg_temp.sha('a'), (select rows_json from file_a), '[]') $$,
  '22023', null, 'nazwa pliku bez znaków sterujących'
);
select throws_ok(
  $$ select public.import_fuel_transactions('a.csv', pg_temp.sha('a'),
       (select jsonb_agg(pg_temp.row(g, '2026-11-03T07:10:00Z', 'RZ 1234A', '4417', '1.00', '1.00')) from generate_series(2, 5002) g), '[]') $$,
  '22023', null, 'najwyżej 5000 wierszy w jednym imporcie'
);
select throws_ok(
  $$ select public.import_fuel_transactions('a.csv', pg_temp.sha('a'), jsonb_build_array(pg_temp.row(0, '2026-11-03T07:10:00Z', 'RZ 1234A', '4417', '1.00', '1.00')), '[]') $$,
  '22023', null, 'numer linii co najmniej 2 (1 to nagłówek)'
);
select throws_ok(
  $$ select public.import_fuel_transactions('a.csv', pg_temp.sha('a'), '[]', '[]') $$,
  '22023', null, 'pusty import odrzucony'
);

-- 7. Admin też nie pisze do tabel bezpośrednio (tylko funkcją: walidacja, przypisanie, raport, dziennik).
select throws_ok(
  $$ insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln)
     values ('b0000000-0000-0000-0000-000000000001', '4417', now(), 'x', 1, 1) $$,
  '42501', null, 'admin nie dopisuje transakcji z pominięciem importu'
);
select throws_ok($$ update public.fuel_transactions set liters = 1 $$, '42501', null, 'admin nie zmienia transakcji');
select throws_ok($$ delete from public.fuel_transactions $$, '42501', null, 'admin nie usuwa transakcji');
select throws_ok(
  $$ insert into public.fuel_imports (file_name, file_sha256, imported_by, rows_total) values ('x', pg_temp.sha('x'), auth.uid(), 1) $$,
  '42501', null, 'admin nie dopisuje importu z pominięciem funkcji'
);
select throws_ok($$ update public.fuel_imports set rows_inserted = 0 $$, '42501', null, 'admin nie zmienia historii importów');
reset role;

-- 8. Przypisanie do rezerwacji (D-032).
select is(
  (select reservation_id from public.fuel_transactions where occurred_at = '2026-11-10 07:50+01'),
  'd3000000-0000-0000-0000-000000000001'::uuid, '10.11 07:50: rezerwacja Jana od 08:00 (tolerancja 30 min) pokrywa transakcję'
);
select is(
  (select reservation_id from public.fuel_transactions where occurred_at = '2026-11-12 15:30+01'), null,
  '12.11 15:30: rezerwacja dopisana po transakcji (period_set_at 15:40) jej nie pokrywa'
);
select is(
  (select reservation_id from public.fuel_transactions where occurred_at = '2026-11-13 21:10+01'), null,
  '13.11 21:10: anulowana rezerwacja nie pokrywa'
);
select is(
  (select reservation_id from public.fuel_transactions where occurred_at = '2026-11-07 10:15+01'), null,
  '07.11 10:15: bez rezerwacji'
);
select is(
  (select count(*)::int from public.fuel_transactions where import_id is not null and import_line is not null), 8,
  'każda transakcja zna swój import i linię pliku'
);

-- 9. Odczyt (RLS).
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*)::int from public.fuel_transactions), 1, 'Jan widzi tylko transakcję ze swojej rezerwacji');
select is((select count(*)::int from public.fuel_imports), 0, 'pracownik nie widzi historii importów');
select is((select count(*)::int from public.fuel_import_errors), 0, 'pracownik nie widzi błędów importu');
reset role;

select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select is((select count(*)::int from public.fuel_transactions), 0, 'Ewa nie widzi transakcji spoza swoich rezerwacji');
reset role;

select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*)::int from public.fuel_transactions), 8, 'księgowość widzi wszystkie transakcje');
select is((select count(*)::int from public.fuel_imports), 4, 'księgowość widzi historię importów');
select is((select count(*)::int from public.fuel_import_errors), 11, 'księgowość widzi błędy importu (linia 8 odrzucona przy obu wgraniach pliku A)');
reset role;

-- 10. Dziennik zmian i TRUNCATE.
select is(
  (select count(*)::int from public.audit_log
    where table_name = 'fuel_imports' and operation = 'INSERT' and actor_id = 'a0000000-0000-0000-0000-000000000001'),
  4, 'każdy import w dzienniku z autorem'
);
select is(
  (select count(*)::int from public.audit_log
    where table_name = 'fuel_transactions' and operation = 'INSERT' and actor_id = 'a0000000-0000-0000-0000-000000000001'),
  8, 'każda zaimportowana transakcja w dzienniku z autorem'
);
select is(
  (select rows_inserted || '/' || rows_duplicate || '/' || rows_rejected from public.fuel_imports where file_name = 'inny-plik.csv'),
  '3/2/0', 'historia importu: nowe, duplikaty, odrzucone'
);
set local role postgres;
select throws_ok($$ truncate public.fuel_transactions $$, '42501', null, 'TRUNCATE transakcji zablokowany (także właściciel)');
select throws_ok($$ truncate public.fuel_imports cascade $$, '42501', null, 'TRUNCATE historii importów zablokowany');
reset role;

-- 11. Pomocnicza funkcja pokrycia nie jest wołalna przez API.
select ok(
  not has_function_privilege('authenticated', 'private.covering_reservation(uuid, timestamp with time zone)', 'EXECUTE'),
  'private.covering_reservation niedostępna dla authenticated'
);

select * from finish();
rollback;
