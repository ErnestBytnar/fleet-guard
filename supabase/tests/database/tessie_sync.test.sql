-- Synchronizacja z Tessie (F7, D-004, D-012, Z-10, Z-14):
-- - dane Tesli zapisuje tylko public.record_tessie_sync() i tylko klucz secret (service_role); sesja admina
--   i pracownika dostaje odmowę, a service_role nie pisze do tabel Tesli bezpośrednio;
-- - upsert po external_id: ponowna synchronizacja nie tworzy duplikatów, a przejazd bez kotwicy licznika nie kasuje
--   wcześniej zakotwiczonego licznika; przejazd dostaje rezerwację, która go pokrywa;
-- - odczyt licznika z /state trafia do łańcucha tesla_api; ten sam stan nie dubluje wiersza, a odczyt odrzucony
--   przez trigger monotoniczności (F4) nie przerywa synchronizacji;
-- - nieznany VIN i błąd pobrania zostają w historii jako nieudane uruchomienie (krótki kod błędu);
-- - historię widzi tylko admin; tabele Tesli nie mają kolumn na współrzędne, adresy ani nazwy miejsc.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(35);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;
create function pg_temp.as_service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role": "service_role"}', true)
$$;
-- Paczka tak, jak wysyła ją lib/tessie/sync.ts.
create function pg_temp.run(p_drives jsonb default '[]', p_charges jsonb default '[]', p_reading jsonb default null,
                            p_vin text default '5YJ3E7EA1PF000777', p_trigger text default 'cron',
                            p_actor text default null, p_error text default null)
returns jsonb language sql as $$
  select jsonb_build_object('trigger', p_trigger, 'triggered_by', p_actor, 'vin', p_vin,
                            'window_from', '2026-10-01T00:00:00Z', 'window_to', '2026-12-01T00:00:00Z',
                            'error_code', p_error, 'records_invalid', 0,
                            'drives', p_drives, 'charges', p_charges, 'reading', p_reading)
$$;
create function pg_temp.drive(p_id text, p_start text, p_end text, p_km numeric, p_odo_start numeric, p_odo_end numeric)
returns jsonb language sql as $$
  select jsonb_build_object('external_id', p_id, 'started_at', p_start, 'ended_at', p_end, 'distance_km', p_km,
                            'odometer_start_km', p_odo_start, 'odometer_end_km', p_odo_end)
$$;
grant execute on function pg_temp.run(jsonb, jsonb, jsonb, text, text, text, text) to service_role, authenticated;
grant execute on function pg_temp.drive(text, text, text, numeric, numeric, numeric) to service_role, authenticated;

-- Dane floty z seeda i historia synchronizacji (np. z e2e) znikają w tej transakcji (rollback na końcu).
delete from public.sync_runs;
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
insert into public.invitations (email, role, invited_by, expires_at)
  values ('ksiegowa@firma.pl', 'accounting', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, tessie_vin) values
  ('b0000000-0000-0000-0000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5, null),
  ('b0000000-0000-0000-0000-000000000002', 'RZ 7777E', 'Tesla Model 3', 'ev', null, null, '5YJ3E7EA1PF000777');
insert into public.vehicles (id, plate, name, kind, tessie_vin, is_active) values
  ('b0000000-0000-0000-0000-000000000003', 'RZ 8888E', 'Tesla wycofana', 'ev', '5YJ3E7EA1PF000888', false);
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at) values
  ('d3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
   '[2026-11-16 07:30+01, 2026-11-16 17:00+01)', 'Klient w Krakowie', 'returned', '2026-11-10 12:00+01');

select has_function('public', 'record_tessie_sync', array['jsonb'], 'public.record_tessie_sync(jsonb) istnieje');
select has_table('public', 'sync_runs', 'public.sync_runs istnieje');

-- Minimalizacja wymuszona schematem (Z-14): żadnych kolumn na miejsce.
select is(
  (select array_agg(table_name || '.' || column_name order by 1) from information_schema.columns
    where table_schema = 'public' and table_name in ('tesla_drives', 'tesla_charges', 'sync_runs')
      and column_name ~ '(lat|lon|lng|location|address|place|coord|path|speed)'),
  null, 'tabele Tesli i historia synchronizacji bez współrzędnych, adresów, ścieżek i prędkości');

-- Sesja użytkownika nie zapisuje danych Tesli.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.record_tessie_sync(pg_temp.run()) $$, '42501', null, 'admin (sesja) nie wykonuje record_tessie_sync');
select throws_ok($$ insert into public.sync_runs (trigger, status) values ('cron', 'ok') $$, '42501', null, 'admin nie dopisuje historii synchronizacji');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.record_tessie_sync(pg_temp.run()) $$, '42501', null, 'pracownik nie wykonuje record_tessie_sync');
reset role;

-- Klucz secret: pierwsza synchronizacja.
set local role service_role;
select pg_temp.as_service();
create temp table results (n int, r jsonb);
grant insert, select on results to service_role;
insert into results values (1, public.record_tessie_sync(pg_temp.run(
  jsonb_build_array(
    pg_temp.drive('tessie-drive-1', '2026-11-16T07:05:00Z', '2026-11-16T08:50:00Z', 94, 12400, 12494),
    pg_temp.drive('tessie-drive-5', '2026-11-17T19:30:00Z', '2026-11-17T21:10:00Z', 162, 12761, 12923)),
  jsonb_build_array(jsonb_build_object('external_id', 'tessie-charge-2', 'started_at', '2026-11-17T21:20:00Z',
                                       'ended_at', '2026-11-17T21:50:00Z', 'energy_kwh', 38, 'cost_pln', 95,
                                       'charger_type', 'supercharger')),
  jsonb_build_object('read_at', '2026-11-30T08:00:00Z', 'km', 13118.04))));
select is((select r ->> 'status' from results where n = 1), 'ok', 'synchronizacja zakończona');
select is((select (r ->> 'drives_new')::int from results where n = 1), 2, 'dwa nowe przejazdy');
select is((select (r ->> 'charges_new')::int from results where n = 1), 1, 'jedno nowe ładowanie');
select is((select r ->> 'odometer_status' from results where n = 1), 'recorded', 'odczyt licznika zapisany');

-- Druga synchronizacja tego samego okna: bez duplikatów; przejazd 1 bez kotwicy nie traci licznika.
insert into results values (2, public.record_tessie_sync(pg_temp.run(
  jsonb_build_array(
    pg_temp.drive('tessie-drive-1', '2026-11-16T07:05:00Z', '2026-11-16T08:50:00Z', 94, null, null),
    pg_temp.drive('tessie-drive-5', '2026-11-17T19:30:00Z', '2026-11-17T21:10:00Z', 162, 12761, 12923)),
  '[]', jsonb_build_object('read_at', '2026-12-01T08:00:00Z', 'km', 13118))));
select is((select (r ->> 'drives_new')::int from results where n = 2), 0, 'ponowna synchronizacja: zero nowych przejazdów');
select is((select (r ->> 'drives_existing')::int from results where n = 2), 2, 'ponowna synchronizacja: dwa istniejące');
select is((select r ->> 'odometer_status' from results where n = 2), 'unchanged', 'ten sam licznik: bez nowego odczytu');

-- Licznik niższy niż zapisany: odczyt odrzucony przez trigger F4, przejazdy zapisane.
insert into results values (3, public.record_tessie_sync(pg_temp.run(
  jsonb_build_array(pg_temp.drive('tessie-drive-9', '2026-11-20T07:00:00Z', '2026-11-20T07:30:00Z', 20, null, null)),
  '[]', jsonb_build_object('read_at', '2026-12-02T08:00:00Z', 'km', 100))));
select is((select r ->> 'status' from results where n = 3), 'ok', 'odczyt odrzucony nie przerywa synchronizacji');
select is((select r ->> 'odometer_status' from results where n = 3), 'rejected', 'spadek licznika: odczyt odrzucony');

-- Nieznany VIN i błąd pobrania: wpis w historii.
insert into results values (4, public.record_tessie_sync(pg_temp.run(p_vin => '5YJ3E7EA1PF000999')));
select is((select r ->> 'error_code' from results where n = 4), 'unknown_vin', 'nieznany VIN: nieudane uruchomienie');
insert into results values (6, public.record_tessie_sync(pg_temp.run(p_vin => '5YJ3E7EA1PF000888')));
select is((select r ->> 'error_code' from results where n = 6), 'unknown_vin', 'auto nieaktywne: nieudane uruchomienie (przegląd F7, L4)');
insert into results values (5, public.record_tessie_sync(pg_temp.run(p_error => 'rate_limited')));
select is((select r ->> 'status' from results where n = 5), 'failed', 'błąd pobrania: nieudane uruchomienie');

-- Paczka błędna: odrzucona w całości.
select throws_ok($$ select public.record_tessie_sync(pg_temp.run(jsonb_build_array(
  pg_temp.drive('tessie-drive-20', '2026-11-21T07:00:00Z', '2026-11-21T07:30:00Z', 20, null, null),
  pg_temp.drive('tessie-drive-21', 'wczoraj', '2026-11-21T07:30:00Z', 20, null, null)))) $$,
  '22023', null, 'paczka z błędnym przejazdem odrzucona w całości');
select throws_ok($$ select public.record_tessie_sync(pg_temp.run(p_charges => jsonb_build_array(jsonb_build_object(
  'external_id', 'tessie-charge-9', 'started_at', '2026-11-21T07:00:00Z', 'ended_at', '2026-11-21T07:30:00Z',
  'energy_kwh', 10, 'cost_pln', 1, 'charger_type', 'domowa')))) $$, '22023', null, 'nieznany typ ładowarki odrzucony');
select throws_ok($$ select public.record_tessie_sync(pg_temp.run(jsonb_build_array(
  pg_temp.drive('tessie-drive-22', '2026-11-21T07:00:00Z', '2026-11-21T07:30:00Z', -5, null, null)))) $$,
  '22023', null, 'ujemny dystans odrzucony');
select throws_ok($$ select public.record_tessie_sync(pg_temp.run(jsonb_build_array(
  pg_temp.drive('drive 1; drop', '2026-11-21T07:00:00Z', '2026-11-21T07:30:00Z', 5, null, null)))) $$,
  '22023', null, 'identyfikator spoza wzorca odrzucony');
select throws_ok($$ select public.record_tessie_sync(pg_temp.run(p_trigger => 'manual')) $$,
  '22023', null, 'synchronizacja ręczna wymaga autora');

-- Bezpośredni zapis do tabel Tesli i historii: odmowa.
select throws_ok($$ insert into public.tesla_drives (vehicle_id, external_id, started_at, ended_at, distance_km)
                    values ('b0000000-0000-0000-0000-000000000002', 'x', now(), now(), 1) $$,
  '42501', null, 'service_role nie wstawia przejazdów bezpośrednio');
select throws_ok($$ select id from public.sync_runs $$, '42501', null, 'service_role nie czyta historii wprost');

-- Token innej roli przy roli bazy service_role (obrona w głąb).
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.record_tessie_sync(pg_temp.run()) $$, '42501', null, 'record_tessie_sync wymaga tokenu roli service_role');
reset role;

-- Stan bazy po synchronizacjach.
select is((select count(*)::int from public.tesla_drives), 3, 'trzy przejazdy, bez duplikatów');
select is((select odometer_start_km from public.tesla_drives where external_id = 'tessie-drive-1'), 12400.0::numeric(8, 1),
  'licznik zakotwiczony wcześniej zostaje, gdy nowa paczka go nie ma');
select is((select reservation_id from public.tesla_drives where external_id = 'tessie-drive-1'),
  'd3000000-0000-0000-0000-000000000001'::uuid, 'przejazd w czasie rezerwacji przypisany do niej');
select is((select reservation_id from public.tesla_drives where external_id = 'tessie-drive-5'), null,
  'przejazd bez rezerwacji bez przypisania');
select is((select array_agg(km order by read_at) from public.odometer_readings where source = 'tesla_api'),
  array[13118.0]::numeric[], 'jeden odczyt z API (zaokrąglony do 0,1 km)');
select is((select count(*)::int from public.sync_runs), 6, 'sześć wpisów w historii');

-- Historia: tylko admin.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.sync_runs), 6, 'admin widzi historię synchronizacji');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.sync_runs), 0, 'pracownik nie widzi historii');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.sync_runs), 0, 'księgowość nie widzi historii');
reset role;

select * from finish();
rollback;
