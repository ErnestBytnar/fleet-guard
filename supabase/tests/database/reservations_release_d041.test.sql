-- D-041 (przegląd regresji D-040, punkty 1 i 2):
-- 1. w oknie 30 min przed początkiem i w trakcie rezerwacji okres można tylko skracać (pracownik i admin, REST):
--    wydłużenie ustawiało nowe period_set_at i odbierało rezerwacji pokrycie minionych zdarzeń;
-- 2. rezerwacja zwolniona przez cancel_reservation (skrócona zamiast anulowana) ma released_at i nie da się jej
--    odebrać (FG019); released_at ustawia tylko funkcja.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(13);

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
  ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000002', 'ewa@firma.pl');

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000002', 'RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0),
  ('b0000000-0000-0000-0000-000000000003', 'RZ 3456C', 'Kia Ceed', 'ice', 50, 6.0),
  ('b0000000-0000-0000-0000-000000000004', 'RZ 4567D', 'Opel Astra', 'ice', 50, 6.0),
  ('b0000000-0000-0000-0000-000000000005', 'RZ 5678E', 'Ford Focus', 'ice', 50, 6.0);

-- d41…01 Jan, za 20 min (okno −30 min)        d41…02 Ewa, trwa (cudza dla admina)
-- d41…03 admin, trwa (własna)                  d41…04 Jan, za 10 min (do zwolnienia i próby odbioru)
-- d41…05 Jan, za 2 dni (poza oknem)            d41…06 Jan, trwa (do zakończenia)
insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  ('d4100000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '20 minutes', now() + interval '2 hours', '[)'), 'Klient'),
  ('d4100000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '1 hour', now() + interval '2 hours', '[)'), 'Urząd'),
  ('d4100000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '1 hour', now() + interval '2 hours', '[)'), 'Serwis'),
  ('d4100000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '10 minutes', now() + interval '2 hours', '[)'), 'Klient'),
  ('d4100000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '2 days', now() + interval '2 days 2 hours', '[)'), 'Klient'),
  ('d4100000-0000-0000-0000-000000000006', 'b0000000-0000-0000-0000-000000000005', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '2 hours', now() - interval '1 hour', '[)'), 'Klient');
update public.reservations set period_set_at = now() - interval '10 days' where id::text like 'd41%';
-- d41…06: rozpoczęta, do końca jeszcze godzina (okres zmieniony bez triggera, właściciel bazy).
update public.reservations set period = tstzrange(now() - interval '2 hours', now() + interval '5 minutes', '[)')
 where id = 'd4100000-0000-0000-0000-000000000006';

-- 1. Tylko skracanie w oknie i w trakcie ------------------------------------------------------------------------------

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ update public.reservations set period = tstzrange(lower(period), upper(period) + interval '1 minute', '[)')
      where id = 'd4100000-0000-0000-0000-000000000001' $$,
  'FG008', null, 'pracownik nie wydłuża rezerwacji w oknie 30 min przed początkiem'
);
select lives_ok(
  $$ update public.reservations set period = tstzrange(lower(period), upper(period) - interval '30 minutes', '[)')
      where id = 'd4100000-0000-0000-0000-000000000001' $$,
  'pracownik skraca rezerwację w oknie 30 min przed początkiem'
);
select lives_ok(
  $$ update public.reservations set period = tstzrange(lower(period), upper(period) + interval '1 hour', '[)')
      where id = 'd4100000-0000-0000-0000-000000000005' $$,
  'poza oknem pracownik dalej wydłuża przyszłą rezerwację'
);
reset role;
select is(
  (select period_set_at = now() - interval '10 days' from public.reservations where id = 'd4100000-0000-0000-0000-000000000001'),
  true, 'skrócenie w oknie nie zmienia period_set_at (pokrycie zostaje)'
);

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ update public.reservations set period = tstzrange(lower(period), upper(period) + interval '1 minute', '[)')
      where id = 'd4100000-0000-0000-0000-000000000002' $$,
  'FG008', null, 'admin nie wydłuża cudzej trwającej rezerwacji'
);
select throws_ok(
  $$ update public.reservations set period = tstzrange(lower(period), upper(period) + interval '1 minute', '[)')
      where id = 'd4100000-0000-0000-0000-000000000003' $$,
  'FG008', null, 'admin nie wydłuża własnej trwającej rezerwacji'
);
select lives_ok(
  $$ update public.reservations set purpose = 'Serwis opon' where id = 'd4100000-0000-0000-0000-000000000003' $$,
  'zmiana celu trwającej rezerwacji dalej możliwa'
);
reset role;

-- 2. Zwolniona rezerwacja ---------------------------------------------------------------------------------------------

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$ select public.cancel_reservation('d4100000-0000-0000-0000-000000000004') $$, 'anulowanie 10 min przed początkiem');
select throws_ok(
  $$ select public.check_out('d4100000-0000-0000-0000-000000000004', 1000) $$,
  'FG019', null, 'zwolnionej rezerwacji nie da się odebrać'
);
select throws_ok(
  $$ update public.reservations set released_at = null where id = 'd4100000-0000-0000-0000-000000000004' $$,
  '42501', null, 'released_at ustawia tylko funkcja'
);
select lives_ok($$ select public.cancel_reservation('d4100000-0000-0000-0000-000000000006') $$, 'zakończenie trwającej rezerwacji');
reset role;

select is(
  (select array[status::text, (released_at = now())::text] from public.reservations where id = 'd4100000-0000-0000-0000-000000000004'),
  array['booked', 'true'], 'zwolniona w oknie: booked z released_at'
);
select is(
  (select released_at = now() from public.reservations where id = 'd4100000-0000-0000-0000-000000000006'),
  true, 'zakończona trwająca: released_at ustawione'
);

select * from finish();
rollback;
