-- D-042: lista celów rezerwacji i stałe miejsce postoju auta.
-- 1. reservation_purposes: czyta każdy aktywny członek; dopisuje osoba, która może rezerwować (pracownik, admin);
--    usuwa tylko admin (moderacja); pracownik nie zmienia wpisu (admin od D-047 poprawia i ukrywa). Nazwa normalizowana w bazie (spacje), bez duplikatów
--    bez względu na wielkość liter, 3–80 znaków, bez przecinka (cele łączymy przecinkiem w reservations.purpose).
--    Autor wpisu (created_by) nie jest widoczny przez API i nie da się go podać.
-- 2. vehicles: miejsce postoju (parking_lat, parking_lng, parking_label) wszystkie albo żadne, w zakresie; zmienia
--    tylko admin.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(26);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

delete from public.reservation_purposes;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values
  ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000003', 'byly@firma.pl');
insert into public.invitations (email, role, invited_by, expires_at)
  values ('ksiegowa@firma.pl', 'accounting', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');
update public.profiles set is_active = false where id = 'e0000000-0000-0000-0000-000000000003';

insert into public.reservation_purposes (name) values ('Klient w Tarnowie'), ('Oddział firmy');
insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000042', 'RZ 4242A', 'Auto testowe D-042', 'ice', 50, 6.5);

-- Schemat i ograniczenia (jako właściciel bazy).
select has_table('public', 'reservation_purposes', 'public.reservation_purposes istnieje');
select throws_ok($$ insert into public.reservation_purposes (name) values ('ab') $$, '23514', null, 'cel: co najmniej 3 znaki');
select throws_ok($$ insert into public.reservation_purposes (name) values (repeat('x', 81)) $$, '23514', null, 'cel: najwyżej 80 znaków');
select throws_ok($$ insert into public.reservation_purposes (name) values ('Klient, Tarnów') $$, '23514', null, 'cel bez przecinka');
select throws_ok($$ insert into public.reservation_purposes (name) values (E'Kli\x01ent') $$, '23514', null, 'cel bez znaków sterujących');
select throws_ok($$ insert into public.reservation_purposes (name) values ('  klient   W TARNOWIE ') $$, '23505', null,
  'duplikat bez względu na wielkość liter i spacje');
select throws_ok(
  $$ update public.vehicles set parking_lat = 50.0413 where id = 'b0000000-0000-0000-0000-000000000042' $$,
  '23514', null, 'miejsce postoju: wszystkie trzy pola albo żadne');
select throws_ok(
  $$ update public.vehicles set parking_lat = 95, parking_lng = 21.999, parking_label = 'Parking'
     where id = 'b0000000-0000-0000-0000-000000000042' $$,
  '23514', null, 'miejsce postoju: szerokość w zakresie');

-- Pracownik.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.reservation_purposes), 2, 'pracownik czyta listę celów');
select lives_ok($$ insert into public.reservation_purposes (name) values ('  Szkolenie   w Krakowie ') $$, 'pracownik dopisuje cel');
select is((select count(*)::int from public.reservation_purposes where name = 'Szkolenie w Krakowie'), 1,
  'baza normalizuje spacje w nazwie');
select throws_ok($$ insert into public.reservation_purposes (name) values ('SZKOLENIE W KRAKOWIE') $$, '23505', null,
  'pracownik nie dopisze duplikatu');
select throws_ok($$ select created_by from public.reservation_purposes $$, '42501', null, 'autor wpisu niewidoczny przez API');
select throws_ok(
  $$ insert into public.reservation_purposes (name, created_by) values ('Cudzy wpis', 'a0000000-0000-0000-0000-000000000001') $$,
  '42501', null, 'autora wpisu nadaje baza');
-- D-047: admin poprawia nazwę i ukrywa wpis; pracownik nadal nic nie zmienia (polityka: 0 wierszy).
update public.reservation_purposes set name = 'Zmienione';
select is((select count(*)::int from public.reservation_purposes where name = 'Zmienione'), 0, 'pracownik nie zmienia wpisu');
delete from public.reservation_purposes where name = 'Oddział firmy';
select is((select count(*)::int from public.reservation_purposes where name = 'Oddział firmy'), 1, 'pracownik nie usuwa wpisu');
select ok((select parking_lat is null from public.vehicles where id = 'b0000000-0000-0000-0000-000000000042'),
  'pracownik czyta miejsce postoju');
update public.vehicles set parking_lat = 50, parking_lng = 22, parking_label = 'Gdzie indziej'
  where id = 'b0000000-0000-0000-0000-000000000042';

reset role;
select is((select created_by from public.reservation_purposes where name = 'Szkolenie w Krakowie'),
  'e0000000-0000-0000-0000-000000000001'::uuid, 'autorem wpisu jest zalogowany pracownik');

-- Księgowość: czyta, nie dopisuje (nie rezerwuje).
set local role authenticated;
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.reservation_purposes), 3, 'księgowość czyta listę celów');
select throws_ok($$ insert into public.reservation_purposes (name) values ('Audyt') $$, '42501', null, 'księgowość nie dopisuje celu');

-- Konto wyłączone: nic.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.reservation_purposes), 0, 'konto wyłączone nie czyta listy');
select throws_ok($$ insert into public.reservation_purposes (name) values ('Po wyłączeniu') $$, '42501', null,
  'konto wyłączone nie dopisuje celu');

-- Admin: usuwa wpis (moderacja) i ustawia miejsce postoju.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
delete from public.reservation_purposes where name = 'Szkolenie w Krakowie';
select is((select count(*)::int from public.reservation_purposes), 2, 'admin usuwa wpis z listy');
update public.vehicles set parking_lat = 50.0413, parking_lng = 21.999, parking_label = 'Parking firmy'
  where id = 'b0000000-0000-0000-0000-000000000042';
select is((select parking_label from public.vehicles where id = 'b0000000-0000-0000-0000-000000000042'), 'Parking firmy',
  'admin ustawia miejsce postoju (zmiana pracownika nie przeszła)');

-- Anon: nic.
reset role;
set local role anon;
select throws_ok($$ select name from public.reservation_purposes $$, '42501', null, 'anon nie czyta listy celów');

reset role;
select is((select count(*)::int from public.reservation_purposes where name = 'Szkolenie w Krakowie'), 0,
  'po usunięciu przez admina wpisu nie ma');

select * from finish();
rollback;
