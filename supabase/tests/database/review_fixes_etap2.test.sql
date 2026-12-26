-- Poprawki po przeglądzie bezpieczeństwa etapu 2 (D-061):
-- - S-1: skrót eksportu PDF zapisuje tylko serwer (public.complete_case_export, service_role), nie sesja admina;
-- - N-1: admin powiązany z alertem nie oznacza wyjaśnień jako przeczytanych (Z-07);
-- - N-2: potwierdzenie przy zamknięciu dotyczy wersji wyjaśnień pokazanej adminowi (p_seen_through);
-- - I-1: wyjątek dziennika przy retencji tylko dla kolumn pseudonimizowanych;
-- - I-3: run_retention i record_rule_run sprawdzają rolę service_role z tokenu;
-- - I-5: tytuł i opis zamkniętej sprawy bez zmian.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(19);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;
create function pg_temp.as_service() returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true)
$$;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000002', 'drugi@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
update public.user_roles set role = 'admin' where user_id = 'a0000000-0000-0000-0000-000000000002';

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000006101', 'RZ 6101A', 'Auto przeglądu', 'ice', 50, 6.5);
insert into public.alerts (id, rule_code, vehicle_id, period, explanation, evidence, dedupe_key) values
  ('a1000000-0000-0000-0000-000000006101', 'R-02', 'b0000000-0000-0000-0000-000000006101', '[2026-11-07 10:15+01, 2026-11-07 10:16+01)',
   'Transakcja poza rezerwacją.', '{}', 'd061-1');
-- Admin A powiązany (utworzył rezerwację za pracownika), pracownik Jan powiązany.
insert into public.alert_people (alert_id, user_id, basis) values
  ('a1000000-0000-0000-0000-000000006101', 'a0000000-0000-0000-0000-000000000001', 'utworzył rezerwację'),
  ('a1000000-0000-0000-0000-000000006101', 'e0000000-0000-0000-0000-000000000001', 'rezerwacja');

set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
insert into public.alert_explanations (alert_id, body) values ('a1000000-0000-0000-0000-000000006101', 'Rezerwację założył kierownik.');

-- N-1: admin powiązany nie oznacza przeczytania.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.mark_alert_explanations_seen('a1000000-0000-0000-0000-000000006101') $$, '42501', null,
  'N-1: admin powiązany z alertem nie oznacza wyjaśnień');
select throws_ok($$ select public.mark_alert_explanations_seen('a1000000-0000-0000-0000-000000006101', now()) $$, '42501', null,
  'N-1: także wariantem z wersją');

-- N-2: potwierdzenie starszej wersji nie wystarcza.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
select throws_ok($$ select public.close_alert('a1000000-0000-0000-0000-000000006101', 'Sprawdzone z kierownikiem floty.', true, '2000-01-01 00:00+00') $$,
  'FG033', null, 'N-2: wyjaśnienie nowsze niż pokazane: zamknięcie odrzucone mimo potwierdzenia');
select is((select public.mark_alert_explanations_seen('a1000000-0000-0000-0000-000000006101', '2000-01-01 00:00+00')), 0,
  'N-2: oznaczenie dotyczy tylko pokazanej wersji');
select lives_ok($$ select public.close_alert('a1000000-0000-0000-0000-000000006101', 'Sprawdzone z kierownikiem floty.', true, now()) $$,
  'N-2: potwierdzenie pokazanej wersji zamyka alert');
reset role;
select is((select count(*)::int from public.alert_explanations where alert_id = 'a1000000-0000-0000-0000-000000006101' and seen_at is not null), 1,
  'N-2: wyjaśnienie oznaczone przy zamknięciu');

-- S-1: skrót eksportu tylko przez serwer.
insert into public.cases (id, title, created_by) values ('5a000000-0000-0000-0000-000000006101', 'Sprawa przeglądu', 'a0000000-0000-0000-0000-000000000002');
insert into public.case_alerts (case_id, alert_id, added_by) values ('5a000000-0000-0000-0000-000000006101', 'a1000000-0000-0000-0000-000000006101', 'a0000000-0000-0000-0000-000000000002');
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
insert into public.case_exports (id, case_id) values ('5e000000-0000-0000-0000-000000006101', '5a000000-0000-0000-0000-000000006101');
select throws_ok($$ update public.case_exports set sha256 = repeat('a', 64), pages = 1 where id = '5e000000-0000-0000-0000-000000006101' $$,
  '42501', null, 'S-1: admin nie zapisuje skrótu sesją');
select throws_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000006101', 'a0000000-0000-0000-0000-000000000002', repeat('a', 64), 1) $$,
  '42501', null, 'S-1: admin nie woła funkcji serwera');
reset role;
set local role service_role;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
select throws_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000006101', 'a0000000-0000-0000-0000-000000000002', repeat('a', 64), 1) $$,
  '42501', null, 'S-1: funkcja sprawdza rolę service_role z tokenu');
select pg_temp.as_service();
select throws_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000006101', 'a0000000-0000-0000-0000-000000000001', repeat('a', 64), 1) $$,
  '42501', null, 'S-1: autor eksportu musi się zgadzać');
select throws_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000006101', 'a0000000-0000-0000-0000-000000000002', 'nie-skrot', 1) $$,
  '22023', null, 'S-1: skrót w formacie SHA-256');
select lives_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000006101', 'a0000000-0000-0000-0000-000000000002', repeat('a', 64), 2) $$,
  'S-1: serwer zapisuje skrót');
select throws_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000006101', 'a0000000-0000-0000-0000-000000000002', repeat('b', 64), 2) $$,
  '42501', null, 'S-1: skrót tylko raz');
reset role;
select is((select sha256 || ' ' || pages from public.case_exports where id = '5e000000-0000-0000-0000-000000006101'), repeat('a', 64) || ' 2',
  'S-1: zapisany skrót i liczba stron');

-- I-5: zamknięta sprawa bez zmian tytułu i opisu.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
update public.cases set status = 'closed' where id = '5a000000-0000-0000-0000-000000006101';
select throws_ok($$ update public.cases set title = 'Inny tytuł' where id = '5a000000-0000-0000-0000-000000006101' $$,
  '42501', null, 'I-5: tytuł zamkniętej sprawy bez zmian');
select lives_ok($$ update public.cases set status = 'open' where id = '5a000000-0000-0000-0000-000000006101' $$, 'I-5: ponowne otwarcie dalej działa');
reset role;

-- I-1: flaga retencji nie ukrywa w dzienniku zmian innych kolumn.
insert into public.fuel_transactions (id, vehicle_id, card_last4, occurred_at, station, liters, amount_pln) values
  ('7f000000-0000-0000-0000-000000006101', 'b0000000-0000-0000-0000-000000006101', '1234', '2026-11-07 10:15+01', 'Orlen Test', 10, 60);
select set_config('fleet_guard.retention', '1', true);
update public.fuel_transactions set amount_pln = 61 where id = '7f000000-0000-0000-0000-000000006101';
select set_config('fleet_guard.retention', '', true);
select is((select old_data ->> 'amount_pln' from public.audit_log where table_name = 'fuel_transactions'
            and row_id = '7f000000-0000-0000-0000-000000006101' and operation = 'UPDATE'), '60.00',
  'I-1: zmiana kwoty przy fladze retencji zapisana w dzienniku ze starą wartością');

-- I-3: funkcje serwera sprawdzają rolę z tokenu.
set local role service_role;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
select throws_ok($$ select public.run_retention() $$, '42501', null, 'I-3: run_retention sprawdza rolę z tokenu');
select throws_ok($$ select public.record_rule_run('button', now(), 0, 0, 'ok', null) $$, '42501', null, 'I-3: record_rule_run sprawdza rolę z tokenu');
reset role;

select * from finish();
rollback;
