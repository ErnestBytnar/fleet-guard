-- D-047: moderacja listy celów (F-4, S-4, S-9) i blokada auta przy zapisie rezerwacji (S-5).
-- - admin ukrywa cel (pracownik go nie widzi) i poprawia nazwę; pracownik nie zmienia nic;
-- - pracownik dopisuje najwyżej 5 celów na dobę; admin bez limitu;
-- - znaki formatujące Unicode (U+200B, U+202E…) odrzucone;
-- - created_at i autor niewidoczne przez API; licznik użyć rośnie z każdym odbiorem auta;
-- - rezerwacji wyłączonego auta nie zapisze nawet rola, która omija RLS (trigger z blokadą wiersza auta).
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

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000471', 'RZ 4701A', 'Auto cele', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000472', 'RZ 4702A', 'Auto wyłączone', 'ice', 50, 6.5);
update public.vehicles set is_active = false where id = 'b0000000-0000-0000-0000-000000000472';

-- Pracownik: widoczne kolumny, limit dzienny, znaki formatujące.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select throws_ok($$ select created_at from public.reservation_purposes $$, '42501', null,
  'S-9: created_at niewidoczne przez API');
select lives_ok($$ select id, name, use_count from public.reservation_purposes $$, 'nazwa i licznik użyć widoczne');
select throws_ok($$ insert into public.reservation_purposes (name) values (E'Klient\u200Bw Tarnowie') $$, '23514', null,
  'znak zerowej szerokości odrzucony');
select throws_ok($$ insert into public.reservation_purposes (name) values (E'Spotkanie \u202Eynlaz') $$, '23514', null,
  'znak zmiany kierunku tekstu odrzucony');
insert into public.reservation_purposes (name) values ('Cel d047 1'), ('Cel d047 2'), ('Cel d047 3'), ('Cel d047 4'), ('Cel d047 5');
select throws_ok($$ insert into public.reservation_purposes (name) values ('Cel d047 6') $$, 'FG032', null,
  'szósty nowy cel tej samej doby odrzucony');
select is((select count(*)::int from public.reservation_purposes where name like 'Cel d047 %'), 5, 'pięć celów zapisanych');
update public.reservation_purposes set name = 'Zmienione' where name = 'Cel d047 1';
select is((select count(*)::int from public.reservation_purposes where name = 'Cel d047 1'), 1, 'pracownik nie zmienia nazwy');

-- Licznik użyć: rezerwacja z dwoma celami, odebrana (licznik rośnie przy odbiorze, przegląd S-12).
insert into public.reservations (vehicle_id, user_id, period, purpose) values
  ('b0000000-0000-0000-0000-000000000471', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '5 minutes', now() + interval '2 hours', '[)'), 'Cel d047 2, cel D047 3, coś spoza listy');
select public.check_out((select id from public.reservations where purpose = 'Cel d047 2, cel D047 3, coś spoza listy'), 50000);
select is((select string_agg(name || '=' || use_count, ' ' order by name) from public.reservation_purposes where name in ('Cel d047 2', 'Cel d047 3', 'Cel d047 4')),
  'Cel d047 2=1 Cel d047 3=1 Cel d047 4=0', 'licznik użyć: oba cele rezerwacji, bez względu na wielkość liter');

-- Admin: bez limitu, ukrywa i poprawia nazwę.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select lives_ok($$ insert into public.reservation_purposes (name) values ('Admin 1'), ('Admin 2'), ('Admin 3'), ('Admin 4'), ('Admin 5'), ('Admin 6') $$,
  'admin bez limitu dziennego');
update public.reservation_purposes set hidden_at = now() where name = 'Cel d047 5';
update public.reservation_purposes set name = '  Cel   d047 poprawiony ' where name = 'Cel d047 4';
reset role;
select is((select hidden_by from public.reservation_purposes where name = 'Cel d047 5'),
  'a0000000-0000-0000-0000-000000000001'::uuid, 'ukrycie: autor ukrycia nadany przez bazę');
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.reservation_purposes where name = 'Cel d047 poprawiony'), 1,
  'admin poprawia nazwę (normalizacja spacji)');
select is((select count(*)::int from public.reservation_purposes where name = 'Cel d047 5'), 1, 'admin widzi ukryty cel');

select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.reservation_purposes where name = 'Cel d047 5'), 0, 'pracownik nie widzi ukrytego celu');
update public.reservation_purposes set hidden_at = now() where name = 'Cel d047 2';
select is((select count(*)::int from public.reservation_purposes where name = 'Cel d047 2'), 1,
  'pracownik nie ukrywa celu (polityka: 0 wierszy)');

-- S-5: wyłączone auto odrzuca rezerwację także poza RLS (właściciel bazy).
reset role;
select throws_ok($$ insert into public.reservations (vehicle_id, user_id, period, purpose) values
  ('b0000000-0000-0000-0000-000000000472', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '2 days', now() + interval '2 days 2 hours', '[)'), 'Test') $$, 'FG017', null,
  'rezerwacja wyłączonego auta odrzucona przez trigger');
select throws_ok($$ update public.reservations set vehicle_id = 'b0000000-0000-0000-0000-000000000472'
  where vehicle_id = 'b0000000-0000-0000-0000-000000000471' $$, 'FG017', null,
  'przeniesienie rezerwacji na wyłączone auto odrzucone');

select * from finish();
rollback;
