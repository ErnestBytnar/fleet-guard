-- Przegląd bezpieczeństwa fazy 10: poprawki S-11, S-12, S-13, S-18.
-- - S-11: poprawka albo usunięcie wpisu historii cen nie tworzy niewidocznego wpisu „od dziś”;
-- - S-12: licznik użyć celu rośnie przy odbiorze auta, nie przy zapisie rezerwacji (pętla zapisz–anuluj);
-- - S-18: zmiana samego licznika nie trafia do dziennika (moderacja celów nadal tak);
-- - S-13: ograniczenie znaków formatujących sprawdzone dla wszystkich wierszy (VALIDATE).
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
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'Europe/Warsaw')::date $$;
create function pg_temp.prices() returns text language sql as $$
  select string_agg(case when valid_from = pg_temp.today() then 'dziś' else 'wstecz' end || '=' || price_pln, ' ' order by valid_from)
    from public.vehicle_prices where vehicle_id = 'b0000000-0000-0000-0000-000000001001'
$$;
create function pg_temp.current_price() returns numeric language sql as $$
  select fuel_price_pln from public.vehicles where id = 'b0000000-0000-0000-0000-000000001001'
$$;
create function pg_temp.purpose_audits() returns int language sql as $$
  select count(*)::int from public.audit_log where table_name = 'reservation_purposes'
$$;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values
  ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, fuel_price_pln) values
  ('b0000000-0000-0000-0000-000000001001', 'RZ 1001A', 'Auto ceny', 'ice', 50, 6.5, 5.90);
update public.vehicle_prices set valid_from = pg_temp.today() - 30 where vehicle_id = 'b0000000-0000-0000-0000-000000001001';

-- S-11: jedyny wpis jest wsteczny; admin poprawia go dwa razy.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
update public.vehicle_prices set price_pln = 6.00 where vehicle_id = 'b0000000-0000-0000-0000-000000001001';
select is(pg_temp.prices(), 'wstecz=6.00', 'S-11: poprawka wpisu wstecznego nie dodaje wpisu „od dziś”');
update public.vehicle_prices set price_pln = 5.95 where vehicle_id = 'b0000000-0000-0000-0000-000000001001';
select is(pg_temp.current_price(), 5.95, 'S-11: druga poprawka nadal zmienia cenę bieżącą');
insert into public.vehicle_prices (vehicle_id, price_pln, valid_from) values
  ('b0000000-0000-0000-0000-000000001001', 6.20, pg_temp.today());
select is(pg_temp.current_price(), 6.20, 'wpis od dziś ustawia cenę bieżącą');
delete from public.vehicle_prices where vehicle_id = 'b0000000-0000-0000-0000-000000001001' and valid_from = pg_temp.today();
select is(pg_temp.prices(), 'wstecz=5.95', 'S-11: usunięty wpis od dziś nie wraca z poprzednią ceną');
select is(pg_temp.current_price(), 5.95, 'po usunięciu cena bieżąca z poprzedniego wpisu');
update public.vehicles set fuel_price_pln = 6.50 where id = 'b0000000-0000-0000-0000-000000001001';
select is(pg_temp.prices(), 'wstecz=5.95 dziś=6.50', 'cena w danych auta nadal zapisuje wpis od dziś');

-- S-12, S-18: cel, rezerwacja w oknie odbioru, odbiór.
insert into public.reservation_purposes (name) values ('Cel przeglądu');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
insert into public.reservations (vehicle_id, user_id, period, purpose) values
  ('b0000000-0000-0000-0000-000000001001', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '5 minutes', now() + interval '2 hours', '[)'), 'Cel przeglądu');
reset role;
select is((select use_count from public.reservation_purposes where name = 'Cel przeglądu'), 0,
  'S-12: zapis rezerwacji nie zwiększa licznika użyć');
select pg_temp.purpose_audits() as audits_before \gset
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select lives_ok($$ select public.check_out((select id from public.reservations where purpose = 'Cel przeglądu'), 50000) $$, 'odbiór auta');
reset role;
select is((select use_count from public.reservation_purposes where name = 'Cel przeglądu'), 1,
  'S-12: odbiór auta zwiększa licznik użyć');
select is(pg_temp.purpose_audits(), :audits_before, 'S-18: zmiana samego licznika poza dziennikiem');
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
update public.reservation_purposes set hidden_at = now() where name = 'Cel przeglądu';
reset role;
select is(pg_temp.purpose_audits(), :audits_before + 1, 'ukrycie celu nadal w dzienniku');

-- S-13: ograniczenie sprawdzone dla starych wierszy; nazwa ze znakiem formatującym odrzucona także przy UPDATE.
select is((select convalidated from pg_constraint where conname = 'reservation_purposes_no_format_chars'), true,
  'S-13: ograniczenie znaków formatujących zwalidowane');
select throws_ok($$ update public.reservation_purposes set name = E'Cel\u200Bprzeglądu' where name = 'Cel przeglądu' $$,
  '23514', null, 'znak formatujący odrzucony przy poprawie nazwy');

select * from finish();
rollback;
