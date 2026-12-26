-- D-048: admin zmienia przyszłą rezerwację (F-2): anulowanie albo przeniesienie na inne auto lub termin, zawsze
-- z komentarzem (correction_reason) i w dzienniku. Rozpoczętą nadal poprawia tylko admin_amend_reservation.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(16);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values
  ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
insert into public.invitations (email, role, invited_by, expires_at)
  values ('ksiegowa@firma.pl', 'accounting', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000481', 'RZ 4801A', 'Auto A', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000482', 'RZ 4802A', 'Auto B', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000483', 'RZ 4803A', 'Auto C (wyłączone)', 'ice', 50, 6.5);
update public.vehicles set is_active = false where id = 'b0000000-0000-0000-0000-000000000483';

insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  -- 1: Jan, Auto A, jutro 8–10 (do przeniesienia); 2: Jan, Auto A, pojutrze (do anulowania);
  -- 3: Jan, Auto B, jutro 9–11 (kolizja przy przeniesieniu 1 na B); 4: Jan, Auto A, zaczyna się za 10 min (rozpoczęta)
  ('d0000000-0000-0000-0000-000000000481', 'b0000000-0000-0000-0000-000000000481', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '1 day', now() + interval '1 day 2 hours', '[)'), 'Klient'),
  ('d0000000-0000-0000-0000-000000000482', 'b0000000-0000-0000-0000-000000000481', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '2 days', now() + interval '2 days 2 hours', '[)'), 'Klient'),
  ('d0000000-0000-0000-0000-000000000483', 'b0000000-0000-0000-0000-000000000482', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '1 day 1 hour', now() + interval '1 day 3 hours', '[)'), 'Klient'),
  ('d0000000-0000-0000-0000-000000000484', 'b0000000-0000-0000-0000-000000000481', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '10 minutes', now() + interval '2 hours', '[)'), 'Klient');

-- Bez roli admina: odmowa.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000481',
  'b0000000-0000-0000-0000-000000000482', null, false, 'Auto A w serwisie od jutra') $$, '42501', null, 'pracownik: odmowa');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000481',
  'b0000000-0000-0000-0000-000000000482', null, false, 'Auto A w serwisie od jutra') $$, '42501', null, 'księgowość: odmowa');

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
-- Walidacja wejścia.
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000481',
  'b0000000-0000-0000-0000-000000000482', null, false, 'krótko') $$, '22023', null, 'komentarz: co najmniej 10 znaków');
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000481',
  null, null, false, 'Auto A w serwisie od jutra') $$, '22023', null, 'bez zmiany: odrzucone');
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000481',
  'b0000000-0000-0000-0000-000000000482', null, true, 'Auto A w serwisie od jutra') $$, '22023', null, 'anulowanie i zmiana naraz: odrzucone');

-- Przeniesienie: kolizja, auto wyłączone, termin wstecz.
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000481',
  'b0000000-0000-0000-0000-000000000482', null, false, 'Auto A w serwisie od jutra') $$, '23P01', null,
  'przeniesienie na auto zajęte w tym czasie: kolizja');
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000481',
  'b0000000-0000-0000-0000-000000000483', null, false, 'Auto A w serwisie od jutra') $$, 'FG017', null,
  'przeniesienie na wyłączone auto: odmowa');
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000481',
  null, tstzrange(now() - interval '1 hour', now() + interval '1 hour', '[)'), false, 'Przesunięcie na wcześniej') $$, 'FG001', null,
  'termin w przeszłości: odmowa');

-- Udane przeniesienie na Auto B o innej porze.
select lives_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000481',
  'b0000000-0000-0000-0000-000000000482', tstzrange(now() + interval '1 day 4 hours', now() + interval '1 day 6 hours', '[)'), false,
  'Auto A w serwisie od jutra') $$, 'admin przenosi rezerwację na inne auto i termin');
reset role;
select is((select v.plate || ' ' || r.correction_reason || ' ' || (r.corrected_by = 'a0000000-0000-0000-0000-000000000001')::text
             from public.reservations r join public.vehicles v on v.id = r.vehicle_id where r.id = 'd0000000-0000-0000-0000-000000000481'),
  'RZ 4802A Auto A w serwisie od jutra true', 'nowe auto, komentarz i autor poprawki w rezerwacji');
select is((select count(*)::int from public.audit_log where table_name = 'reservations' and operation = 'UPDATE'
             and row_id = 'd0000000-0000-0000-0000-000000000481' and actor_id = 'a0000000-0000-0000-0000-000000000001'), 1,
  'przeniesienie w dzienniku zmian');

-- Anulowanie z komentarzem.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select lives_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000482',
  null, null, true, 'Pracownik na zwolnieniu lekarskim') $$, 'admin anuluje przyszłą rezerwację');
reset role;
select is((select status::text || ' ' || correction_reason from public.reservations where id = 'd0000000-0000-0000-0000-000000000482'),
  'cancelled Pracownik na zwolnieniu lekarskim', 'anulowana z komentarzem');

-- Rozpoczęta (od 30 min przed początkiem) i anulowana: nie tą funkcją.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000484',
  null, null, true, 'Pracownik na zwolnieniu lekarskim') $$, 'FG009', null,
  'rozpoczęta rezerwacja: tylko admin_amend_reservation');
select throws_ok($$ select public.admin_change_upcoming_reservation('d0000000-0000-0000-0000-000000000482',
  'b0000000-0000-0000-0000-000000000482', null, false, 'Ponowna zmiana anulowanej') $$, 'FG016', null,
  'anulowanej nie zmienia');

-- Wyłączenie auta: po przeniesieniu i anulowaniu Auto A ma już tylko rozpoczętą rezerwację 4.
reset role;
select ok((select count(*)::int from public.reservations where vehicle_id = 'b0000000-0000-0000-0000-000000000481'
             and status = 'booked' and upper(period) > now()) = 1, 'na Aucie A została jedna (rozpoczęta) rezerwacja');

select * from finish();
rollback;
