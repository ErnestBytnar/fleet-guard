-- D-054: wyjaśnienie pracownika do alertu, w którym jest osobą powiązaną.
-- - pracownik nadal nie czyta tabel alertów; widzi swoje alerty tylko przez public.my_alerts(): bez dowodów, bez
--   opisu z danymi źródłowymi, inne osoby powiązane tylko jako liczba (maskowanie w bazie);
-- - jedno wyjaśnienie na alert (do 1000 znaków), tylko przy otwartym alercie, w którym jest powiązany; edycja
--   przywraca stan „nieprzeczytane”; nie zmienia pól przeczytania;
-- - admin czyta wyjaśnienia; księgowość i inni pracownicy nie;
-- - zamknięcie alertu z nieprzeczytanym wyjaśnieniem wymaga potwierdzenia (FG033), potwierdzenie oznacza
--   wyjaśnienia jako przeczytane; stara sygnatura close_alert(uuid, text) też wymaga potwierdzenia;
-- - dziennik zmian obejmuje wyjaśnienia.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(28);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000002', 'ewa@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000003', 'piotr@firma.pl');
update public.user_roles set role = 'accounting' where user_id = 'c0000000-0000-0000-0000-000000000001';
update public.profiles set display_name = 'Piotr Tajny' where id = 'e0000000-0000-0000-0000-000000000003';

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000005401', 'RZ 5401A', 'Auto wyjaśnień', 'ice', 50, 6.5);
insert into public.alerts (id, rule_code, vehicle_id, period, explanation, evidence, dedupe_key) values
  ('a1000000-0000-0000-0000-000000005401', 'R-02', 'b0000000-0000-0000-0000-000000005401', '[2026-11-07 10:15+01, 2026-11-07 10:16+01)',
   'Transakcja poza rezerwacją; poprzednia rezerwacja: Piotr Tajny.', '{"transaction_ids": ["t1"]}', 'd054-1'),
  ('a1000000-0000-0000-0000-000000005402', 'R-04', 'b0000000-0000-0000-0000-000000005401', '[2026-11-06 18:00+01, 2026-11-09 08:00+01)',
   'Luka licznika.', '{}', 'd054-2'),
  ('a1000000-0000-0000-0000-000000005403', 'R-09', 'b0000000-0000-0000-0000-000000005401', '[2026-11-10 18:00+01, 2026-11-10 20:00+01)',
   'Zwrot po czasie.', '{}', 'd054-3');
update public.alerts set status = 'closed', closed_at = now(), closed_by = 'a0000000-0000-0000-0000-000000000001', close_comment = 'Wyjaśnione wcześniej.' where id = 'a1000000-0000-0000-0000-000000005403';
insert into public.alert_people (alert_id, user_id, basis) values
  ('a1000000-0000-0000-0000-000000005401', 'e0000000-0000-0000-0000-000000000001', 'rezerwacja przed transakcją'),
  ('a1000000-0000-0000-0000-000000005401', 'e0000000-0000-0000-0000-000000000003', 'rezerwacja po transakcji'),
  ('a1000000-0000-0000-0000-000000005402', 'e0000000-0000-0000-0000-000000000001', 'zwrot przed luką'),
  ('a1000000-0000-0000-0000-000000005403', 'e0000000-0000-0000-0000-000000000001', 'rezerwacja');

select has_table('public', 'alert_explanations', 'tabela wyjaśnień');
select has_function('public', 'my_alerts', 'funkcja alertów pracownika');
select ok(pg_get_function_result('public.my_alerts()'::regprocedure) !~ '(evidence|explanation text|dedupe_key|display_name|email)',
  'my_alerts nie zwraca dowodów, opisu źródłowego ani danych osób');

-- Pracownik powiązany.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.alerts), 0, 'pracownik nadal nie czyta tabeli alertów');
select is((select count(*)::int from public.alert_people), 0, 'pracownik nie czyta osób powiązanych');
select is((select count(*)::int from public.my_alerts()), 3, 'my_alerts: trzy alerty, w których jest powiązany');
select is((select rule_code || ' ' || vehicle_plate || ' ' || others_count || ' ' || basis from public.my_alerts()
            where alert_id = 'a1000000-0000-0000-0000-000000005401'),
  'R-02 RZ 5401A 1 rezerwacja przed transakcją', 'my_alerts: reguła, auto, podstawa; inne osoby tylko jako liczba');
select lives_ok($$ insert into public.alert_explanations (alert_id, body) values
  ('a1000000-0000-0000-0000-000000005401', '  Tankowałem na prośbę kierownika, paragon u mnie.  ') $$, 'pracownik dodaje wyjaśnienie');
select is((select body from public.my_alerts() where alert_id = 'a1000000-0000-0000-0000-000000005401'),
  'Tankowałem na prośbę kierownika, paragon u mnie.', 'my_alerts: własne wyjaśnienie (bez spacji na brzegach)');
select throws_ok($$ insert into public.alert_explanations (alert_id, body) values ('a1000000-0000-0000-0000-000000005401', 'Drugie.') $$,
  '23505', null, 'jedno wyjaśnienie na alert');
select throws_ok($$ insert into public.alert_explanations (alert_id, body) values ('a1000000-0000-0000-0000-000000005403', 'Za późno.') $$,
  '42501', null, 'zamknięty alert: bez nowego wyjaśnienia');
select throws_ok($$ insert into public.alert_explanations (alert_id, body) values ('a1000000-0000-0000-0000-000000005402', repeat('x', 1001)) $$,
  '23514', null, 'najwyżej 1000 znaków');
select throws_ok($$ insert into public.alert_explanations (alert_id, body) values ('a1000000-0000-0000-0000-000000005402', '   ') $$,
  '23514', null, 'puste wyjaśnienie odrzucone');
select throws_ok($$ insert into public.alert_explanations (alert_id, user_id, body) values
  ('a1000000-0000-0000-0000-000000005402', 'e0000000-0000-0000-0000-000000000002', 'Za Ewę.') $$, '42501', null, 'nie w cudzym imieniu');
select throws_ok($$ update public.alert_explanations set seen_at = now() $$, '42501', null, 'pracownik nie oznacza przeczytania');

-- Inna osoba, księgowość.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.my_alerts()), 0, 'niepowiązany pracownik: brak alertów');
select is((select count(*)::int from public.alert_explanations), 0, 'niepowiązany pracownik nie czyta cudzych wyjaśnień');
select throws_ok($$ insert into public.alert_explanations (alert_id, body) values ('a1000000-0000-0000-0000-000000005402', 'Wtrącam się.') $$,
  '42501', null, 'niepowiązany pracownik nie dodaje wyjaśnienia');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.alert_explanations), 0, 'księgowość nie czyta wyjaśnień (minimalizacja)');

-- Admin: odczyt, przeczytanie, zamknięcie z potwierdzeniem.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.alert_explanations), 1, 'admin czyta wyjaśnienia');
select throws_ok($$ select public.close_alert('a1000000-0000-0000-0000-000000005401', 'Wyjaśnione z kierowcą.', false) $$,
  'FG033', null, 'zamknięcie z nieprzeczytanym wyjaśnieniem wymaga potwierdzenia');
select throws_ok($$ select public.close_alert('a1000000-0000-0000-0000-000000005401', 'Wyjaśnione z kierowcą.') $$,
  'FG033', null, 'stara sygnatura też wymaga potwierdzenia');
select lives_ok($$ select public.close_alert('a1000000-0000-0000-0000-000000005401', 'Wyjaśnione z kierowcą.', true) $$,
  'zamknięcie z potwierdzeniem');
select is((select seen_by from public.alert_explanations where alert_id = 'a1000000-0000-0000-0000-000000005401'),
  'a0000000-0000-0000-0000-000000000001'::uuid, 'potwierdzenie oznacza wyjaśnienie jako przeczytane');

-- Edycja po przeczytaniu i po zamknięciu.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
insert into public.alert_explanations (alert_id, body) values ('a1000000-0000-0000-0000-000000005402', 'Auto stało pod domem.');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select public.mark_alert_explanations_seen('a1000000-0000-0000-0000-000000005402');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
update public.alert_explanations set body = 'Auto stało pod domem, licznik spisałem źle.' where alert_id = 'a1000000-0000-0000-0000-000000005402';
reset role;
select is((select seen_at is null and updated_at >= created_at from public.alert_explanations where alert_id = 'a1000000-0000-0000-0000-000000005402'), true,
  'edycja po przeczytaniu: znowu nieprzeczytane');
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
update public.alert_explanations set body = 'Zmiana po zamknięciu.' where alert_id = 'a1000000-0000-0000-0000-000000005401';
reset role;
select is((select body from public.alert_explanations where alert_id = 'a1000000-0000-0000-0000-000000005401'),
  'Tankowałem na prośbę kierownika, paragon u mnie.', 'po zamknięciu alertu wyjaśnienie bez zmian');
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.mark_alert_explanations_seen('a1000000-0000-0000-0000-000000005402') $$, '42501', null,
  'pracownik nie oznacza przeczytania funkcją');
reset role;
select is((select count(*)::int from public.audit_log where table_name = 'alert_explanations'
            and row_id in (select id::text from public.alert_explanations
                            where alert_id in ('a1000000-0000-0000-0000-000000005401', 'a1000000-0000-0000-0000-000000005402'))), 5,
  'dziennik: dwa dodania, przeczytanie przy zamknięciu, przeczytanie funkcją i edycja');

select * from finish();
rollback;
