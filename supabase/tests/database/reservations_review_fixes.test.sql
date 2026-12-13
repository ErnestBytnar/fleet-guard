-- Poprawki po przeglądzie bezpieczeństwa F4 (D-032):
-- - W1: auto niezwrócone (konto wyłączone, brak zwrotu) zwraca admin przez admin_check_in z powodem; pracownik,
--   księgowość i admin na własnej rezerwacji dostają odmowę; po zwrocie auto można wydać następnej osobie;
-- - W2: wydanie przed początkiem rezerwacji nie wchodzi w cudzą, jeszcze trwającą rezerwację;
-- - D1: progi i statusy (trigger reservations_rules) pomija tylko właściciel bazy, każda inna rola z prawem zapisu
--   (np. service_role w przyszłości) podlega kontrolom; zapis do reservations ma z ról API tylko authenticated;
-- - D3: admin nie wydaje i nie zwraca cudzej rezerwacji zwykłymi funkcjami; wyłączone konto nie zwraca.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(29);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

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
insert into public.invitations (email, role, invited_by, expires_at)
  values ('ksiegowa@firma.pl', 'accounting', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000003', 'RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0);
insert into public.vehicles (id, plate, name, kind) values
  ('b0000000-0000-0000-0000-000000000002', 'RZ 7777E', 'Tesla Model 3', 'ev');

-- Jan ma Corollę od godziny (wydanie przy 20 000 km); admin 1 ma wydaną Teslę.
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status) values
  ('d2000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '1 hour', now() + interval '2 hours', '[)'), 'Klient', 'in_use'),
  ('d2000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '1 hour', now() + interval '2 hours', '[)'), 'Admin w trasie', 'in_use');
insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by) values
  ('a2000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000001', now() - interval '1 hour',
   'e0000000-0000-0000-0000-000000000001'),
  ('a2000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000002', now() - interval '1 hour',
   'a0000000-0000-0000-0000-000000000001');
insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source, recorded_by) values
  ('b0000000-0000-0000-0000-000000000003', 'a2000000-0000-0000-0000-000000000001', now() - interval '1 hour', 20000,
   'manual', 'e0000000-0000-0000-0000-000000000001');
update public.reservations set period_set_at = now() - interval '1 day' where id = 'd2000000-0000-0000-0000-000000000001';

-- =====================================================================================================================
-- D3: zwykłe funkcje wydania i zwrotu działają tylko na własnej rezerwacji, także dla admina
-- =====================================================================================================================

select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.check_in('d2000000-0000-0000-0000-000000000001', 20050) $$,
  'P0002', null, 'admin nie zwraca cudzej rezerwacji przez check_in (do tego jest admin_check_in z powodem)'
);
select throws_ok(
  $$ select public.check_out('d2000000-0000-0000-0000-000000000001', 20050) $$,
  'P0002', null, 'admin nie wydaje cudzej rezerwacji'
);
reset role;

-- =====================================================================================================================
-- W1: zwrot przez admina
-- =====================================================================================================================

update public.profiles set is_active = false where id = 'e0000000-0000-0000-0000-000000000001';
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.check_in('d2000000-0000-0000-0000-000000000001', 20050) $$,
  '42501', null, 'wyłączone konto nie zwraca auta'
);
reset role;

select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.admin_check_in('d2000000-0000-0000-0000-000000000001', 20050, 'Pracownik na zwolnieniu lekarskim.') $$,
  '42501', null, 'pracownik nie zwraca cudzego auta funkcją admina'
);
reset role;

select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.admin_check_in('d2000000-0000-0000-0000-000000000001', 20050, 'Pracownik na zwolnieniu lekarskim.') $$,
  '42501', null, 'księgowość nie zwraca auta'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.admin_check_in('d2000000-0000-0000-0000-000000000001', 20050, 'brak') $$,
  '22023', null, 'zwrot przez admina wymaga powodu (10–500 znaków)'
);
select throws_ok(
  $$ select public.admin_check_in('d2000000-0000-0000-0000-000000000001', null, 'Pracownik na zwolnieniu lekarskim.') $$,
  'FG013', null, 'auto spalinowe: zwrot przez admina też wymaga licznika'
);
select throws_ok(
  $$ select public.admin_check_in('d2000000-0000-0000-0000-000000000001', 19990, 'Pracownik na zwolnieniu lekarskim.') $$,
  'FG021', null, 'zwrot przez admina: licznik nie cofa się względem wydania'
);
select throws_ok(
  $$ select public.admin_check_in('d2000000-0000-0000-0000-000000000002', null, 'Zwracam sam sobie bez kontroli.') $$,
  '42501', null, 'admin nie zwraca własnej rezerwacji funkcją admina (do tego jest check_in)'
);
select throws_ok(
  $$ select public.admin_check_in('00000000-0000-0000-0000-00000000dead', 1, 'Nieistniejąca rezerwacja w teście.') $$,
  'P0002', null, 'nieistniejąca rezerwacja'
);
select lives_ok(
  $$ select public.admin_check_in('d2000000-0000-0000-0000-000000000001', 20050, '  Pracownik na zwolnieniu lekarskim.  ') $$,
  'admin zwraca auto wyłączonego konta z powodem i licznikiem'
);
select throws_ok(
  $$ select public.admin_check_in('d2000000-0000-0000-0000-000000000001', 20060, 'Drugi zwrot tej samej rezerwacji.') $$,
  'FG015', null, 'drugi zwrot odrzucony'
);
reset role;

select results_eq(
  $$ select r.status::text, upper(r.period) = now(), r.period_set_at = now() - interval '1 day',
            u.checked_in_at = now(), u.checked_in_by, u.admin_check_in_reason
       from public.reservations r join public.vehicle_usages u on u.reservation_id = r.id
      where r.id = 'd2000000-0000-0000-0000-000000000001' $$,
  $$ values ('returned', true, true, true, 'a0000000-0000-0000-0000-000000000001'::uuid, 'Pracownik na zwolnieniu lekarskim.') $$,
  'zwrot przez admina: status, okres skrócony do chwili zwrotu, zwracający i powód zapisane'
);
select results_eq(
  $$ select o.km::int, o.recorded_by from public.odometer_readings o
      where o.usage_id = 'a2000000-0000-0000-0000-000000000001' and o.read_at = now() $$,
  $$ values (20050, 'a0000000-0000-0000-0000-000000000001'::uuid) $$,
  'zwrot przez admina: odczyt licznika z autorem-adminem'
);
select is(
  (select new_data ->> 'admin_check_in_reason' from public.audit_log
    where table_name = 'vehicle_usages' and operation = 'UPDATE' and actor_id = 'a0000000-0000-0000-0000-000000000001'
      and row_id = 'a2000000-0000-0000-0000-000000000001'),
  'Pracownik na zwolnieniu lekarskim.', 'zwrot przez admina w dzienniku z autorem i powodem'
);

-- Auto odblokowane: Ewa odbiera Corollę od teraz.
insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  ('d2000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() + interval '5 minutes', now() + interval '2 hours', '[)'), 'Po zwrocie przez admina');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select lives_ok(
  $$ select public.check_out('d2000000-0000-0000-0000-000000000003', 20050) $$,
  'po zwrocie przez admina auto wydaje się następnej osobie (bez FG014)'
);
reset role;

-- =====================================================================================================================
-- W2: wydanie przed początkiem nie wchodzi w cudzą rezerwację
-- =====================================================================================================================

update public.profiles set is_active = true where id = 'e0000000-0000-0000-0000-000000000001';
-- Octavia: Ewa ma okres do now() + 5 min i jeszcze nie odebrała auta; Jan ma od now() + 5 min.
insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  ('d2000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '30 minutes', now() + interval '5 minutes', '[)'), 'Ewa: krótko'),
  ('d2000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '5 minutes', now() + interval '2 hours', '[)'), 'Jan: zaraz po Ewie');

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.check_out('d2000000-0000-0000-0000-000000000005', 30000) $$,
  'FG018', null, 'wydanie przed początkiem odrzucone, gdy auto ma jeszcze cudzą rezerwację'
);
reset role;
select is(
  (select status::text from public.reservations where id = 'd2000000-0000-0000-0000-000000000005'),
  'booked', 'odrzucone wydanie niczego nie zmienia'
);

select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select lives_ok(
  $$ select public.cancel_reservation('d2000000-0000-0000-0000-000000000004') $$,
  'Ewa anuluje swoją rezerwację'
);
reset role;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ select public.check_out('d2000000-0000-0000-0000-000000000005', 30000) $$,
  'po anulowaniu wcześniejszej rezerwacji wydanie przed początkiem przechodzi'
);
reset role;

-- Zwrócona rezerwacja przed Twoją nie blokuje, także gdy zwrot przed początkiem zostawił minutę okresu.
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status) values
  ('d2000000-0000-0000-0000-000000000006', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() + interval '3 hours', now() + interval '3 hours 1 minute', '[)'), 'Ewa: zwrócona przed początkiem', 'returned'),
  ('d2000000-0000-0000-0000-000000000007', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '3 hours 10 minutes', now() + interval '4 hours', '[)'), 'Jan: Tesla po Ewie', 'booked');
update public.reservations set period = tstzrange(now() - interval '1 hour', now() - interval '1 minute', '[)')
 where id = 'd2000000-0000-0000-0000-000000000002';
update public.reservations set status = 'returned' where id = 'd2000000-0000-0000-0000-000000000002';
update public.vehicle_usages set checked_in_at = now() - interval '1 minute', checked_in_by = 'a0000000-0000-0000-0000-000000000001'
 where id = 'a2000000-0000-0000-0000-000000000002';
update public.reservations set period = tstzrange(now() - interval '1 minute', now() + interval '1 minute', '[)')
 where id = 'd2000000-0000-0000-0000-000000000006';
update public.reservations set period = tstzrange(now() + interval '10 minutes', now() + interval '1 hour', '[)')
 where id = 'd2000000-0000-0000-0000-000000000007';
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ select public.check_out('d2000000-0000-0000-0000-000000000007', null) $$,
  'zwrócona rezerwacja z resztką okresu nie blokuje wydania przed początkiem (auto wróciło)'
);
reset role;

-- =====================================================================================================================
-- D1: progi dotyczą każdej roli poza właścicielem bazy
-- =====================================================================================================================

select ok(
  has_any_column_privilege('authenticated', 'public.reservations', 'INSERT')
    and has_any_column_privilege('authenticated', 'public.reservations', 'UPDATE'),
  'authenticated zapisuje rezerwacje (przez RLS i trigger progów)'
);
select ok(
  not has_any_column_privilege('anon', 'public.reservations', 'INSERT')
    and not has_any_column_privilege('anon', 'public.reservations', 'UPDATE')
    and not has_any_column_privilege('service_role', 'public.reservations', 'INSERT')
    and not has_any_column_privilege('service_role', 'public.reservations', 'UPDATE'),
  'anon i service_role bez zapisu do rezerwacji (D1)'
);

-- Gdyby service_role (klucz secret, omija RLS) dostał zapis, trigger nadal pilnuje progów i statusów.
grant select, insert (vehicle_id, user_id, period, purpose, status), update (period, status) on public.reservations to service_role;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role service_role;
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
             tstzrange(now() - interval '3 hours', now() - interval '2 hours', '[)'), 'Po fakcie') $$,
  'FG001', null, 'service_role z prawem zapisu nie omija zakazu rezerwacji wstecz'
);
select throws_ok(
  $$ update public.reservations set status = 'returned' where id = 'd2000000-0000-0000-0000-000000000003' $$,
  'FG005', null, 'service_role z prawem zapisu nie omija zasady statusów'
);
reset role;
revoke select, insert (vehicle_id, user_id, period, purpose, status), update (period, status) on public.reservations from service_role;

-- Właściciel bazy (migracje, seed, korekty SQL; w dzienniku) pomija progi.
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose, status)
     values ('b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
             '[2026-11-16 08:00+01, 2026-11-16 15:00+01)', 'Dane historyczne', 'returned') $$,
  'właściciel bazy wpisuje dane historyczne'
);

-- =====================================================================================================================
-- Funkcja na liście dozwolonych; anon bez dostępu
-- =====================================================================================================================

select has_function('public', 'admin_check_in', array['uuid', 'numeric', 'text'], 'admin_check_in istnieje');
select ok(
  not has_function_privilege('anon', 'public.admin_check_in(uuid, numeric, text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.admin_check_in(uuid, numeric, text)', 'EXECUTE'),
  'admin_check_in: authenticated tak, anon nie'
);
select is(
  (select prosecdef from pg_proc where oid = 'public.admin_check_in(uuid, numeric, text)'::regprocedure),
  true, 'admin_check_in: SECURITY DEFINER (z search_path pilnowanym przez meta-test)'
);

select * from finish();
rollback;
