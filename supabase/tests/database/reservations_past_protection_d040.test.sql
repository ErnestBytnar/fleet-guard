-- D-040 (przegląd D-039: W-1, W-2, W-3):
-- 1. rezerwacji wstecz (FG001, tolerancja 15 min) nie tworzy ani nie ustawia przez REST żadna rola API, także admin;
-- 2. admin_amend_reservation tylko skraca okres (nowy w starym) albo anuluje; skrócona rozpoczęta zostaje rozpoczęta;
-- 3. rezerwacja liczy się jako rozpoczęta od początku minus 30 min (tolerancja pokrycia zdarzeń): w tym oknie
--    anulowanie skraca ją do [początek, początek + 1 s), a REST jej nie anuluje i nie przesuwa.
-- Do tego brzegi now() = początek i now() = koniec oraz wydanie przed początkiem (in_use).
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(25);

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

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000002', 'RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0),
  ('b0000000-0000-0000-0000-000000000003', 'RZ 3456C', 'Kia Ceed', 'ice', 50, 6.0),
  ('b0000000-0000-0000-0000-000000000004', 'RZ 4567D', 'Opel Astra', 'ice', 50, 6.0),
  ('b0000000-0000-0000-0000-000000000005', 'RZ 5678E', 'Ford Focus', 'ice', 50, 6.0);

-- Rezerwacje zrobione 10 dni temu (właściciel bazy):
--   d40…01 Ewa, za 2 dni (cel W-1)             d40…02 Jan, za 5 min (okno −30 min)   d40…03 Jan, za 40 min
--   d40…04 Jan, za 20 min (REST w oknie)        d40…05 Jan, za 45 min (REST poza oknem)
--   d40…06 Ewa, zakończona (W-2)                d40…07 Ewa, rozpoczęta, do jutra (W-2)
--   d40…08 Jan, początek = teraz                d40…09 Jan, koniec = teraz
--   d40…10 Ewa, wydana 5 min przed początkiem (początek za 10 min)
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status) values
  ('d4000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() + interval '2 days', now() + interval '2 days 2 hours', '[)'), 'Urząd', 'booked'),
  ('d4000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '5 minutes', now() + interval '2 hours', '[)'), 'Klient', 'booked'),
  ('d4000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '40 minutes', now() + interval '2 hours', '[)'), 'Klient', 'booked'),
  ('d4000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '20 minutes', now() + interval '2 hours', '[)'), 'Klient', 'booked'),
  ('d4000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '3 hours', now() + interval '4 hours', '[)'), 'Klient', 'booked'),
  ('d4000000-0000-0000-0000-000000000006', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '8 hours', '[)'), 'Urząd', 'booked'),
  ('d4000000-0000-0000-0000-000000000007', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '2 hours', now() + interval '1 day', '[)'), 'Urząd', 'booked'),
  ('d4000000-0000-0000-0000-000000000008', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now(), now() + interval '30 minutes', '[)'), 'Klient', 'booked'),
  ('d4000000-0000-0000-0000-000000000009', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '1 hour', now(), '[)'), 'Klient', 'booked'),
  ('d4000000-0000-0000-0000-000000000010', 'b0000000-0000-0000-0000-000000000005', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() + interval '3 hours', now() + interval '5 hours', '[)'), 'Urząd', 'in_use');
update public.reservations set period_set_at = now() - interval '10 days' where id::text like 'd40%';
-- d40…10: wydana przed początkiem; okres zmieniony bez triggera (właściciel), by początek był za 10 min.
update public.reservations set period = tstzrange(now() + interval '10 minutes', now() + interval '2 hours', '[)')
 where id = 'd4000000-0000-0000-0000-000000000010';
insert into public.vehicle_usages (reservation_id, checked_out_at, checked_out_by) values
  ('d4000000-0000-0000-0000-000000000010', now() - interval '5 minutes', 'e0000000-0000-0000-0000-000000000002');

-- =====================================================================================================================
-- 1. Rezerwacja wstecz: także admin (W-1)
-- =====================================================================================================================

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ update public.reservations set period = tstzrange(now() - interval '5 days', now() - interval '5 days' + interval '2 hours', '[)')
      where id = 'd4000000-0000-0000-0000-000000000001' $$,
  'FG001', null, 'W-1: admin przez REST nie przenosi cudzej przyszłej rezerwacji w przeszłość'
);
select throws_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000002',
             tstzrange(now() - interval '2 days', now() - interval '2 days' + interval '1 hour', '[)'), 'Wstecz') $$,
  'FG001', null, 'W-1: admin nie tworzy rezerwacji wstecz dla innej osoby'
);
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000002',
             tstzrange(now() - interval '10 minutes', now() + interval '20 minutes', '[)'), 'Tolerancja') $$,
  'admin ma tę samą tolerancję 15 min wstecz co pracownik'
);
select lives_ok(
  $$ insert into public.reservations (vehicle_id, user_id, period, purpose)
     values ('b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000002',
             tstzrange(now() + interval '20 days', now() + interval '50 days', '[)'), 'Serwis długi') $$,
  'admin dalej bez progów długości (korekty, serwis)'
);
select lives_ok(
  $$ update public.reservations set period = tstzrange(now() + interval '3 days', now() + interval '3 days 2 hours', '[)')
      where id = 'd4000000-0000-0000-0000-000000000001' $$,
  'admin przez REST przesuwa cudzą przyszłą rezerwację w przyszłość'
);
-- Wydana przed początkiem (in_use, początek za 10 min) jest „rozpoczęta” (okno −30 min): REST nie zmienia początku.
select throws_ok(
  $$ update public.reservations set period = tstzrange(now() + interval '1 hour', now() + interval '2 hours', '[)')
      where id = 'd4000000-0000-0000-0000-000000000010' $$,
  'FG008', null, 'wydana przed początkiem: admin przez REST nie przesuwa początku'
);
reset role;

-- =====================================================================================================================
-- 3. Okno −30 min przed początkiem (W-3)
-- =====================================================================================================================

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$ select public.cancel_reservation('d4000000-0000-0000-0000-000000000002') $$, 'anulowanie 5 min przed początkiem');
select lives_ok($$ select public.cancel_reservation('d4000000-0000-0000-0000-000000000003') $$, 'anulowanie 40 min przed początkiem');
select throws_ok(
  $$ update public.reservations set status = 'cancelled' where id = 'd4000000-0000-0000-0000-000000000004' $$,
  'FG007', null, 'W-3: REST nie anuluje rezerwacji w oknie −30 min'
);
select throws_ok(
  $$ update public.reservations set period = tstzrange(now() + interval '1 hour', now() + interval '2 hours', '[)')
      where id = 'd4000000-0000-0000-0000-000000000004' $$,
  'FG008', null, 'W-3: REST nie przesuwa rezerwacji w oknie −30 min'
);
select lives_ok(
  $$ update public.reservations set period = tstzrange(now() + interval '5 hours', now() + interval '6 hours', '[)')
      where id = 'd4000000-0000-0000-0000-000000000005' $$,
  'poza oknem pracownik dalej przesuwa własną przyszłą rezerwację'
);
select lives_ok($$ select public.cancel_reservation('d4000000-0000-0000-0000-000000000008') $$, 'anulowanie dokładnie w chwili początku');
select throws_ok($$ select public.cancel_reservation('d4000000-0000-0000-0000-000000000009') $$,
  'FG012', null, 'anulowanie dokładnie w chwili końca: rezerwacja zakończona');
with u as (update public.reservations set status = 'cancelled' where id = 'd4000000-0000-0000-0000-000000000009' returning 1)
select is((select count(*)::int from u), 0, 'REST w chwili końca: pracownik nie anuluje (polityka: tylko przyszłe)');
reset role;

select is(
  (select array[status::text, (lower(period) = now() + interval '5 minutes')::text,
                (upper(period) = now() + interval '5 minutes 1 second')::text,
                (period_set_at = now() - interval '10 days')::text]
     from public.reservations where id = 'd4000000-0000-0000-0000-000000000002'),
  array['booked', 'true', 'true', 'true'],
  'W-3: anulowana w oknie −30 min zostaje (booked, [początek, początek + 1 s), period_set_at bez zmian)'
);
select is((select status::text from public.reservations where id = 'd4000000-0000-0000-0000-000000000003'),
  'cancelled', 'anulowana 40 min przed początkiem: status cancelled');
select is(
  (select array[status::text, (upper(period) = now() + interval '1 second')::text]
     from public.reservations where id = 'd4000000-0000-0000-0000-000000000008'),
  array['booked', 'true'], 'anulowana w chwili początku: [początek, początek + 1 s)'
);

-- =====================================================================================================================
-- 2. admin_amend_reservation: tylko skrócenie albo anulowanie (W-2)
-- =====================================================================================================================

select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.admin_amend_reservation('d4000000-0000-0000-0000-000000000006',
       tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '9 hours', '[)'), false, 'Wydłużenie o godzinę z karty') $$,
  '22023', null, 'W-2: funkcja admina nie wydłuża okresu'
);
select throws_ok(
  $$ select public.admin_amend_reservation('d4000000-0000-0000-0000-000000000006',
       tstzrange(now() - interval '2 days', now() - interval '2 days' + interval '2 hours', '[)'), false, 'Przesunięcie godzin z karty drogowej') $$,
  '22023', null, 'W-2: funkcja admina nie przesuwa okresu'
);
select throws_ok(
  $$ select public.admin_amend_reservation('d4000000-0000-0000-0000-000000000007',
       tstzrange(now() + interval '5 hours', now() + interval '6 hours', '[)'), false, 'Skrócenie do późniejszych godzin') $$,
  '22023', null, 'W-2: skrócona rozpoczęta rezerwacja musi zostać rozpoczęta (początek najwyżej 30 min od teraz)'
);
select lives_ok(
  $$ select public.admin_amend_reservation('d4000000-0000-0000-0000-000000000006',
       tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '4 hours', '[)'), false, 'Skrócenie: auto wróciło wcześniej') $$,
  'funkcja admina skraca zakończoną rezerwację'
);
select lives_ok(
  $$ select public.admin_amend_reservation('d4000000-0000-0000-0000-000000000007',
       tstzrange(now() - interval '2 hours', now() + interval '1 hour', '[)'), false, 'Skrócenie: wyjazd skończy się wcześniej') $$,
  'funkcja admina skraca rozpoczętą rezerwację'
);
reset role;

select is(
  (select upper(period) - lower(period) from public.reservations where id = 'd4000000-0000-0000-0000-000000000006'),
  interval '4 hours', 'skrócenie zapisane'
);
select is(
  (select period_set_at = now() - interval '10 days' from public.reservations where id = 'd4000000-0000-0000-0000-000000000006'),
  true, 'skrócenie przez funkcję admina nie zmienia period_set_at'
);
select is(
  (select count(*)::int from public.reservations where id = 'd4000000-0000-0000-0000-000000000001' and lower(period) > now()),
  1, 'rezerwacja Ewy nie trafiła w przeszłość'
);

select * from finish();
rollback;
