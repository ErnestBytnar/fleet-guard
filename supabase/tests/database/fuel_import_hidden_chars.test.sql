-- Audyt A-03: import przyjmował znaki niewidoczne i zmieniające kierunek tekstu (U+202E, U+200B, C1) w stacji
-- i podpisie oraz daty sprzed 2020 roku. Parser aplikacji je odrzuca (lib/csv/parse-fuel.ts), a baza sprawdza
-- ponownie (wywołanie import_fuel_transactions przez API z pominięciem parsera). Wiersz odrzucony z numerem linii
-- i opisem; poprawne wiersze, także z polskimi znakami, przechodzą.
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

create function pg_temp.row(p_line int, p_at text, p_station text, p_signature text) returns jsonb language sql as $$
  select jsonb_build_object('line', p_line, 'occurred_at', p_at, 'plate', 'RZ 1234A', 'card_last4', '4417',
                            'station', p_station, 'liters', '10.00', 'amount_pln', (60 + p_line)::text || '.00',
                            'signature', p_signature)
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "a0000000-0000-0000-0000-000000000001", "role": "authenticated"}', true);
insert into result
select public.import_fuel_transactions('ukryte.csv', encode(sha256('ukryte'::bytea), 'hex'), jsonb_build_array(
  pg_temp.row(2, '2026-11-20T10:00:00+01:00', 'Orlen' || U&'\202E' || 'exe.fdp', null),
  pg_temp.row(3, '2026-11-20T10:05:00+01:00', 'Orl' || U&'\200B' || 'en', null),
  pg_temp.row(4, '2026-11-20T10:10:00+01:00', 'Orlen' || U&'\0085' || 'x', null),
  pg_temp.row(5, '2026-11-20T10:15:00+01:00', 'Orlen', 'Jan' || U&'\2066' || 'K.'),
  pg_temp.row(6, '2026-11-20T10:20:00+01:00', 'Orlen' || U&'\2028' || 'x', null),
  pg_temp.row(7, '1900-01-01T00:00:00+01:00', 'Orlen', null),
  pg_temp.row(8, '2019-12-31T23:59:59+01:00', 'Orlen', null),
  pg_temp.row(9, '2020-01-01T00:00:00+01:00', 'Orlen Łódź – Żółkiewskiego', 'Paweł Ś.'),
  pg_temp.row(10, '2026-11-20T10:30:00+01:00', 'Shell, Kraków', null)));
reset role;

select is((select (r ->> 'inserted')::int from result), 2, 'poprawne wiersze (polskie znaki, 1.01.2020 00:00 w Polsce) importowane');
select is((select array_agg((e ->> 'line')::int order by (e ->> 'line')::int) from result, jsonb_array_elements(r -> 'errors') e),
  array[2, 3, 4, 5, 6, 7, 8], 'znaki niewidoczne i daty sprzed 2020 odrzucone z numerami linii');
select ok((select bool_and(e ->> 'message' like 'stacja: niedozwolone znaki%')
             from result, jsonb_array_elements(r -> 'errors') e where (e ->> 'line')::int in (2, 3, 4, 6)),
  'opis błędu stacji: niedozwolone znaki');
select ok((select e ->> 'message' like 'podpis: niedozwolone znaki%'
             from result, jsonb_array_elements(r -> 'errors') e where (e ->> 'line')::int = 5),
  'opis błędu podpisu: niedozwolone znaki');
select ok((select bool_and(e ->> 'message' like 'data_czas: data sprzed 2020 roku%')
             from result, jsonb_array_elements(r -> 'errors') e where (e ->> 'line')::int in (7, 8)),
  'opis błędu daty: sprzed 2020 roku');

select * from finish();
rollback;
