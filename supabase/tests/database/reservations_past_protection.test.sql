-- D-039 (audyt A-01, zmiana Z-05): przeszłość rezerwacji jest dowodem dla reguł.
-- - zakończonej rezerwacji nikt (także admin) nie anuluje, nie skraca ani nie zmienia: ani funkcją, ani przez REST;
-- - anulowanie rozpoczętej, nieodebranej rezerwacji nie zmienia statusu na cancelled, tylko skraca koniec do teraz;
-- - admin zmienia cudzą rozpoczętą albo zakończoną rezerwację tylko przez admin_amend_reservation() z komentarzem
--   (komentarz w wierszu, więc w dzienniku zmian); własnej (także utworzonej przez siebie dla innej osoby) nie zmienia;
-- - przez REST nikt nie zmienia części okresu, która już minęła.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(37);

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
  ('b0000000-0000-0000-0000-000000000003', 'RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0);

-- Rezerwacje zrobione z wyprzedzeniem (właściciel bazy, z pominięciem progów).
--   d39…01 Jan, zakończona, nieodebrana          d39…02 Jan, rozpoczęta, nieodebrana     d39…03 Jan, przyszła
--   d39…04 Ewa, zakończona, nieodebrana          d39…05 Ewa, rozpoczęta, nieodebrana      d39…06 szef, własna, zakończona
--   d39…07 Ewa, zwrócona                          d39…08 Ewa, zakończona, utworzona przez szefa
--   d39…09 Ewa, przyszła
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_by) values
  ('d3900000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '8 hours', '[)'), 'Klient', 'booked', null),
  ('d3900000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '1 hour', now() + interval '3 hours', '[)'), 'Klient', 'booked', null),
  ('d3900000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '1 day', now() + interval '1 day 2 hours', '[)'), 'Klient', 'booked', null),
  ('d3900000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '4 days', now() - interval '4 days' + interval '8 hours', '[)'), 'Urząd', 'booked', null),
  ('d3900000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '1 hour', now() + interval '3 hours', '[)'), 'Urząd', 'booked', null),
  ('d3900000-0000-0000-0000-000000000006', 'b0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '2 days', now() - interval '2 days' + interval '8 hours', '[)'), 'Serwis', 'booked', null),
  ('d3900000-0000-0000-0000-000000000007', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '5 days', now() - interval '5 days' + interval '8 hours', '[)'), 'Urząd', 'returned', null),
  ('d3900000-0000-0000-0000-000000000008', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '6 days', now() - interval '6 days' + interval '8 hours', '[)'), 'Urząd', 'booked',
   'a0000000-0000-0000-0000-000000000001'),
  ('d3900000-0000-0000-0000-000000000009', 'b0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() + interval '2 days', now() + interval '2 days 2 hours', '[)'), 'Urząd', 'booked', null);

-- Okresy ustawione 10 dni temu (rezerwacje z wyprzedzeniem): pokrywają zdarzenia z tych okresów.
update public.reservations set period_set_at = now() - interval '10 days' where id::text like 'd39%';

-- =====================================================================================================================
-- Pracownik: anulowanie funkcją i przez REST
-- =====================================================================================================================

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.cancel_reservation('d3900000-0000-0000-0000-000000000001') $$,
  'FG012', null, 'pracownik nie anuluje własnej zakończonej rezerwacji (atak z audytu A-01)'
);
select lives_ok(
  $$ select public.cancel_reservation('d3900000-0000-0000-0000-000000000002') $$,
  'pracownik „anuluje” rozpoczętą, nieodebraną rezerwację'
);
select lives_ok(
  $$ select public.cancel_reservation('d3900000-0000-0000-0000-000000000003') $$,
  'pracownik anuluje przyszłą rezerwację'
);
with u as (update public.reservations set status = 'cancelled'
    where id = 'd3900000-0000-0000-0000-000000000001' returning 1)
select is(
  (select count(*)::int from u),
  0, 'pracownik przez REST nie anuluje zakończonej rezerwacji (polityka: tylko przyszłe)'
);
with u as (update public.reservations set period = tstzrange(lower(period), lower(period) + interval '1 hour', '[)')
    where id = 'd3900000-0000-0000-0000-000000000002' returning 1)
select is(
  (select count(*)::int from u),
  0, 'pracownik przez REST nie skraca rozpoczętej rezerwacji'
);
reset role;

select is(
  (select status::text from public.reservations where id = 'd3900000-0000-0000-0000-000000000001'),
  'booked', 'zakończona rezerwacja Jana zostaje (reguły widzą jej okres)'
);
select is(
  (select status::text from public.reservations where id = 'd3900000-0000-0000-0000-000000000002'),
  'booked', 'rozpoczęta rezerwacja po anulowaniu nie ma statusu cancelled'
);
select is(
  (select array[lower(period) = now() - interval '1 hour', upper(period) = now()]
     from public.reservations where id = 'd3900000-0000-0000-0000-000000000002'),
  array[true, true], 'anulowanie rozpoczętej skraca koniec do teraz, początek bez zmian'
);
select is(
  (select period_set_at = now() - interval '10 days' from public.reservations where id = 'd3900000-0000-0000-0000-000000000002'),
  true, 'skrócenie nie zmienia period_set_at (rezerwacja dalej pokrywa zdarzenia z minionej części)'
);
select is(
  (select status::text from public.reservations where id = 'd3900000-0000-0000-0000-000000000003'),
  'cancelled', 'przyszła rezerwacja po anulowaniu ma status cancelled'
);
select is(
  (select count(*)::int from public.reservations
    where vehicle_id = 'b0000000-0000-0000-0000-000000000001' and status <> 'cancelled'
      and period && tstzrange(now(), now() + interval '3 hours', '[)')),
  0, 'auto z rozpoczętej, „anulowanej” rezerwacji jest wolne od teraz'
);

-- =====================================================================================================================
-- Admin przez REST: przeszłości nie zmienia, także cudzej i własnej
-- =====================================================================================================================

select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ update public.reservations set status = 'cancelled' where id = 'd3900000-0000-0000-0000-000000000004' $$,
  'FG006', null, 'admin przez REST nie anuluje cudzej zakończonej rezerwacji'
);
select throws_ok(
  $$ update public.reservations set period = tstzrange(lower(period), lower(period) + interval '15 minutes', '[)')
      where id = 'd3900000-0000-0000-0000-000000000004' $$,
  'FG006', null, 'admin przez REST nie skraca cudzej zakończonej rezerwacji'
);
select throws_ok(
  $$ update public.reservations set purpose = 'Inny cel' where id = 'd3900000-0000-0000-0000-000000000007' $$,
  'FG006', null, 'admin przez REST nie zmienia zwróconej (zakończonej) rezerwacji'
);
select throws_ok(
  $$ update public.reservations set status = 'cancelled' where id = 'd3900000-0000-0000-0000-000000000005' $$,
  'FG007', null, 'admin przez REST nie anuluje cudzej rozpoczętej rezerwacji'
);
select throws_ok(
  $$ update public.reservations set period = tstzrange(now() + interval '1 minute', upper(period), '[)')
      where id = 'd3900000-0000-0000-0000-000000000005' $$,
  'FG008', null, 'admin przez REST nie przesuwa początku rozpoczętej rezerwacji (minionej części)'
);
select throws_ok(
  $$ update public.reservations set period = tstzrange(lower(period), now() - interval '10 minutes', '[)')
      where id = 'd3900000-0000-0000-0000-000000000005' $$,
  'FG008', null, 'admin przez REST nie ucina rozpoczętej rezerwacji przed teraz'
);
-- D-041: rozpoczętą rezerwację można tylko skrócić (wydłużenie zmieniało period_set_at i pokrycie zdarzeń).
select throws_ok(
  $$ update public.reservations set period = tstzrange(lower(period), upper(period) + interval '1 hour', '[)')
      where id = 'd3900000-0000-0000-0000-000000000005' $$,
  'FG008', null, 'D-041: admin przez REST nie wydłuża rozpoczętej rezerwacji'
);
select lives_ok(
  $$ update public.reservations set status = 'cancelled' where id = 'd3900000-0000-0000-0000-000000000009' $$,
  'admin przez REST anuluje cudzą przyszłą rezerwację'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ update public.reservations set status = 'cancelled' where id = 'd3900000-0000-0000-0000-000000000006' $$,
  'FG006', null, 'admin przez REST nie anuluje własnej zakończonej rezerwacji'
);
reset role;

-- =====================================================================================================================
-- admin_amend_reservation(): cudza rozpoczęta albo zakończona, z komentarzem, w dzienniku
-- =====================================================================================================================

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000004', null, true, 'Pracownik próbuje poprawić') $$,
  '42501', null, 'pracownik nie woła admin_amend_reservation'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000006', null, true, 'Własna rezerwacja do usunięcia') $$,
  '42501', null, 'admin nie zmienia własnej rezerwacji'
);
select throws_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000008', null, true, 'Rezerwacja, którą sam utworzyłem') $$,
  '42501', null, 'admin nie zmienia rezerwacji, którą sam utworzył dla innej osoby (D-036)'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000004', null, true, 'krótko') $$,
  '22023', null, 'komentarz jest obowiązkowy (10–500 znaków)'
);
select throws_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000004', null, false, 'Brak zmiany do zapisania') $$,
  '22023', null, 'trzeba podać dokładnie jedną zmianę: okres albo anulowanie'
);
select throws_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000004',
       tstzrange(now() - interval '4 days', now() - interval '4 days' + interval '1 hour', '[)'), true, 'Dwie zmiany naraz w jednym') $$,
  '22023', null, 'okres i anulowanie naraz: odmowa'
);
select throws_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000007', null, true, 'Zwrócona rezerwacja do anulowania') $$,
  'FG016', null, 'zwróconej rezerwacji (auto było wydane) nie anuluje także funkcja admina'
);
select throws_ok(
  $$ select public.admin_amend_reservation(gen_random_uuid(), null, true, 'Rezerwacja, której nie ma') $$,
  'P0002', null, 'nieistniejąca rezerwacja'
);
select throws_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000003', null, true, 'Anulowana przyszła rezerwacja') $$,
  'FG009', null, 'przyszłą (tu: anulowaną) rezerwację funkcja admina nie zmienia'
);
select lives_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000004', null, true,
       'Pomyłka przy rezerwacji: auto stało na parkingu, potwierdzone z kierownikiem') $$,
  'admin anuluje cudzą zakończoną rezerwację funkcją z komentarzem'
);
select lives_ok(
  $$ select public.admin_amend_reservation('d3900000-0000-0000-0000-000000000005',
       tstzrange(now() - interval '1 hour', now() + interval '30 minutes', '[)'), false,
       'Skrócenie na prośbę pracownika: wyjazd odwołany') $$,
  'admin skraca cudzą rozpoczętą rezerwację funkcją z komentarzem'
);
reset role;

select is(
  (select status::text from public.reservations where id = 'd3900000-0000-0000-0000-000000000004'),
  'cancelled', 'poprawka admina zapisana'
);
select is(
  (select array[correction_reason, corrected_by::text, (corrected_at = now())::text]
     from public.reservations where id = 'd3900000-0000-0000-0000-000000000004'),
  array['Pomyłka przy rezerwacji: auto stało na parkingu, potwierdzone z kierownikiem',
        'a0000000-0000-0000-0000-000000000002', 'true'],
  'komentarz, autor i chwila poprawki w wierszu'
);
select is(
  (select array[l.actor_id::text, l.new_data ->> 'correction_reason', l.new_data ->> 'status']
     from public.audit_log l
    where l.table_name = 'reservations' and l.row_id = 'd3900000-0000-0000-0000-000000000004' and l.operation = 'UPDATE'
    order by l.id desc limit 1),
  array['a0000000-0000-0000-0000-000000000002',
        'Pomyłka przy rezerwacji: auto stało na parkingu, potwierdzone z kierownikiem', 'cancelled'],
  'poprawka w dzienniku zmian: autor, komentarz i nowy stan'
);
select is(
  (select upper(period) = now() + interval '30 minutes' from public.reservations where id = 'd3900000-0000-0000-0000-000000000005'),
  true, 'skrócenie przez funkcję admina zapisane'
);

-- Kolumn poprawki nie ustawi nikt przez REST (bez uprawnienia UPDATE do kolumn).
select is(
  has_column_privilege('authenticated', 'public.reservations', 'correction_reason', 'UPDATE'),
  false, 'authenticated nie zapisuje correction_reason przez REST'
);
select is(
  (select count(*)::int from public.audit_log l where l.table_name = 'reservations' and l.row_id like 'd39%'
     and l.operation = 'UPDATE' and (l.new_data ->> 'status') = 'cancelled' and (l.old_data -> 'period') <> (l.new_data -> 'period')),
  0, 'żadna zmiana nie anulowała i nie przesunęła okresu jednocześnie'
);

select * from finish();
rollback;
