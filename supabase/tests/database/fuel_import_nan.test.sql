-- Przegląd F5–F6 (Ś-1): 'NaN' przechodzi rzutowanie na numeric, a w Postgresie jest większe od każdej liczby, więc
-- przepuszczały je kontrola w import_fuel_transactions() i CHECK-i liters > 0, amount_pln >= 0. Import ma odrzucić
-- taki wiersz z numerem linii, a tabela nie może przyjąć NaN także od właściciela bazy.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(5);

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values ('szef@firma.pl', 'admin', true, now() + interval '1 day');
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
values ('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl', '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now());

create temp table result (r jsonb);
grant all on result to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}', true);
insert into result
select public.import_fuel_transactions('nan.csv', encode(sha256('nan'::bytea), 'hex'), jsonb_build_array(
  jsonb_build_object('line', 2, 'occurred_at', '2026-11-20T10:00:00+01:00', 'plate', 'RZ 1234A', 'card_last4', '4417',
                     'station', 'X', 'liters', 'NaN', 'amount_pln', '10.00', 'signature', null),
  jsonb_build_object('line', 3, 'occurred_at', '2026-11-20T11:00:00+01:00', 'plate', 'RZ 1234A', 'card_last4', '4417',
                     'station', 'X', 'liters', '10.00', 'amount_pln', 'nan', 'signature', null),
  jsonb_build_object('line', 4, 'occurred_at', '2026-11-20T12:00:00+01:00', 'plate', 'RZ 1234A', 'card_last4', '4417',
                     'station', 'X', 'liters', '1e2', 'amount_pln', '10.00', 'signature', null)));
reset role;

select is((select (r ->> 'inserted')::int from result), 0, 'wiersze z NaN i zapisem wykładniczym nie są importowane');
select is((select (r ->> 'rejected')::int from result), 3, 'trzy wiersze odrzucone');
select is((select array_agg((e ->> 'line')::int order by (e ->> 'line')::int) from result, jsonb_array_elements(r -> 'errors') e),
  array[2, 3, 4], 'odrzucone z numerami linii 2, 3, 4');

select throws_ok($$ insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln)
                    values ('10000000-0000-4000-8000-000000000001', '4417', '2026-11-20 10:00+01', 'X', 'NaN', 1) $$,
  '23514', null, 'tabela odrzuca NaN w litrach (także właścicielowi bazy)');
select throws_ok($$ insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln)
                    values ('10000000-0000-4000-8000-000000000001', '4417', '2026-11-20 10:00+01', 'X', 1, 'NaN') $$,
  '23514', null, 'tabela odrzuca NaN w kwocie');

select * from finish();
rollback;
