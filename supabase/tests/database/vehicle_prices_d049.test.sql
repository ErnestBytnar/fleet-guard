-- D-049: historia cen paliwa i energii (ulepszenie 3). Raport kosztów liczy użycie po cenie obowiązującej w dniu
-- wydania auta, więc zmiana ceny nie przelicza minionych miesięcy. vehicles.fuel_price_pln zostaje jako cena bieżąca,
-- utrzymywana przez bazę w zgodzie z historią (w obie strony).
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(17);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'Europe/Warsaw')::date $$;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values
  ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
insert into public.invitations (email, role, invited_by, expires_at)
  values ('ksiegowa@firma.pl', 'accounting', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');

select ok((select relrowsecurity from pg_class where oid = 'public.vehicle_prices'::regclass), 'RLS włączone');

-- Auto dodane z ceną: wpis historii od dziś.
insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, fuel_price_pln) values
  ('b0000000-0000-0000-0000-000000000491', 'RZ 4901A', 'Auto A', 'ice', 50, 6.5, 6.20);
select is((select price_pln::text || ' ' || (valid_from = pg_temp.today())::text from public.vehicle_prices
             where vehicle_id = 'b0000000-0000-0000-0000-000000000491'),
  '6.20 true', 'nowe auto z ceną: wpis od dziś');

-- Odczyt: admin i księgowość tak, pracownik nie.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.vehicle_prices), 0, 'pracownik nie widzi cen');
select throws_ok($$ insert into public.vehicle_prices (vehicle_id, price_pln, valid_from)
  values ('b0000000-0000-0000-0000-000000000491', 5.00, current_date) $$, '42501', null, 'pracownik nie dodaje ceny');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.vehicle_prices where vehicle_id = 'b0000000-0000-0000-0000-000000000491'), 1,
  'księgowość widzi ceny');
select throws_ok($$ insert into public.vehicle_prices (vehicle_id, price_pln, valid_from)
  values ('b0000000-0000-0000-0000-000000000491', 5.00, current_date) $$, '42501', null, 'księgowość nie dodaje ceny');

-- Admin: cena wstecz i na przyszłość.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select lives_ok($$ insert into public.vehicle_prices (vehicle_id, price_pln, valid_from)
  values ('b0000000-0000-0000-0000-000000000491', 5.90, (now() at time zone 'Europe/Warsaw')::date - 30) $$,
  'admin dodaje cenę obowiązującą od miesiąca temu');
select is((select fuel_price_pln::text from public.vehicles where id = 'b0000000-0000-0000-0000-000000000491'), '6.20',
  'starsza cena nie zmienia ceny bieżącej');
select lives_ok($$ insert into public.vehicle_prices (vehicle_id, price_pln, valid_from)
  values ('b0000000-0000-0000-0000-000000000491', 6.80, (now() at time zone 'Europe/Warsaw')::date + 7) $$,
  'admin dodaje cenę od przyszłego tygodnia');
select is((select fuel_price_pln::text from public.vehicles where id = 'b0000000-0000-0000-0000-000000000491'), '6.20',
  'przyszła cena nie zmienia ceny bieżącej');
select lives_ok($$ update public.vehicle_prices set price_pln = 6.25
  where vehicle_id = 'b0000000-0000-0000-0000-000000000491' and valid_from = (now() at time zone 'Europe/Warsaw')::date $$,
  'admin poprawia dzisiejszą cenę');
select is((select fuel_price_pln::text from public.vehicles where id = 'b0000000-0000-0000-0000-000000000491'), '6.25',
  'poprawka dzisiejszej ceny zmienia cenę bieżącą');

-- Zmiana ceny w danych auta (formularz, REST): wpis historii od dziś, bez dubla.
select lives_ok($$ update public.vehicles set fuel_price_pln = 6.30 where id = 'b0000000-0000-0000-0000-000000000491' $$,
  'admin zmienia cenę w danych auta');
reset role;
select is((select price_pln::text from public.vehicle_prices
             where vehicle_id = 'b0000000-0000-0000-0000-000000000491' and valid_from = pg_temp.today()),
  '6.30', 'zmiana ceny auta nadpisuje wpis od dziś');
select is((select count(*)::int from public.vehicle_prices where vehicle_id = 'b0000000-0000-0000-0000-000000000491'), 3,
  'trzy wpisy: miesiąc temu, dziś, za tydzień');

select throws_ok($$ insert into public.vehicle_prices (vehicle_id, price_pln, valid_from)
  values ('b0000000-0000-0000-0000-000000000491', 0, current_date - 3) $$, '23514', null, 'cena musi być dodatnia');
select is((select count(*)::int from public.audit_log where table_name = 'vehicle_prices'
             and actor_id = 'a0000000-0000-0000-0000-000000000001'), 4,
  'zmiany cen w dzienniku (2 dodania, poprawka, zmiana przez dane auta)');

select * from finish();
rollback;
