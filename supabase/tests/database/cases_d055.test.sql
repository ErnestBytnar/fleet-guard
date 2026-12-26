-- D-055: teczka sprawy (admin). Tabele cases, case_alerts, case_notes, case_exports:
-- - tylko admin (RLS); pracownik i księgowość nie czytają i nie zapisują;
-- - alert w najwyżej jednej otwartej sprawie; zamknięta sprawa: bez nowych notatek i zmian alertów;
-- - notatki bez edycji i usuwania (poprawka to nowa notatka);
-- - eksport: numer i czas nadaje baza, skrót SHA-256 zapisuje raz autor eksportu, potem bez zmian; skrót unikalny;
-- - autorzy z auth.uid(), nie z formularza; dziennik zmian obejmuje wszystkie cztery tabele.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(33);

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
select pg_temp.new_user('a0000000-0000-0000-0000-000000000002', 'zastepca@firma.pl');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
update public.user_roles set role = 'admin' where user_id = 'a0000000-0000-0000-0000-000000000002';
update public.user_roles set role = 'accounting' where user_id = 'c0000000-0000-0000-0000-000000000001';

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000005501', 'RZ 5501A', 'Auto sprawy', 'ice', 50, 6.5);
insert into public.alerts (id, rule_code, vehicle_id, period, explanation, evidence, dedupe_key) values
  ('a1000000-0000-0000-0000-000000005501', 'R-02', 'b0000000-0000-0000-0000-000000005501', '[2026-11-07 10:15+01, 2026-11-07 10:16+01)', 'A.', '{}', 'd055-1'),
  ('a1000000-0000-0000-0000-000000005502', 'R-04', 'b0000000-0000-0000-0000-000000005501', '[2026-11-06 18:00+01, 2026-11-09 08:00+01)', 'B.', '{}', 'd055-2');

select has_table('public', 'cases', 'tabela spraw');
select has_table('public', 'case_alerts', 'alerty w sprawach');
select has_table('public', 'case_notes', 'notatki spraw');
select has_table('public', 'case_exports', 'eksporty spraw');

-- Admin: sprawa, alerty, notatka.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select lives_ok($$ insert into public.cases (id, title, description) values
  ('5a000000-0000-0000-0000-000000000001', '  Tankowania Octavii w listopadzie  ', 'Dwa tankowania poza rezerwacją.') $$, 'admin zakłada sprawę');
select is((select title || '|' || status || '|' || (created_by = 'a0000000-0000-0000-0000-000000000001') from public.cases),
  'Tankowania Octavii w listopadzie|open|true', 'tytuł bez spacji, stan otwarta, autor z sesji');
select throws_ok($$ insert into public.cases (title, created_by) values ('Cudzy autor', 'a0000000-0000-0000-0000-000000000002') $$,
  '42501', null, 'autor nie z formularza');
select throws_ok($$ insert into public.cases (title) values ('ab') $$, '23514', null, 'tytuł od 3 znaków');
select lives_ok($$ insert into public.case_alerts (case_id, alert_id) values
  ('5a000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000005501'),
  ('5a000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000005502') $$, 'admin dodaje alerty do sprawy');
insert into public.cases (id, title) values ('5a000000-0000-0000-0000-000000000002', 'Druga sprawa');
select throws_ok($$ insert into public.case_alerts (case_id, alert_id) values
  ('5a000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000005501') $$, '23505', null, 'alert w najwyżej jednej otwartej sprawie');
select lives_ok($$ insert into public.case_notes (case_id, body) values ('5a000000-0000-0000-0000-000000000001', 'Rozmowa z kierowcą zaplanowana.') $$,
  'admin dodaje notatkę');
select throws_ok($$ update public.case_notes set body = 'Zmiana.' $$, '42501', null, 'notatki bez edycji');
select throws_ok($$ delete from public.case_notes $$, '42501', null, 'notatki bez usuwania');

-- Eksport: numer i czas z bazy, skrót raz.
select lives_ok($$ insert into public.case_exports (id, case_id) values ('5e000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-000000000001') $$,
  'admin rozpoczyna eksport');
select ok((select export_no > 0 and sha256 is null and generated_by = 'a0000000-0000-0000-0000-000000000001' from public.case_exports),
  'eksport: numer z bazy, autor z sesji, skrót pusty');
select throws_ok($$ insert into public.case_exports (case_id, export_no) values ('5a000000-0000-0000-0000-000000000001', 999) $$,
  '428C9', null, 'numer eksportu nie z formularza (kolumna generated always)');
select throws_ok($$ delete from public.case_exports $$, '42501', null, 'eksporty bez usuwania');
insert into public.case_exports (id, case_id) values ('5e000000-0000-0000-0000-000000000002', '5a000000-0000-0000-0000-000000000001');

-- Skrót zapisuje serwer (D-061, S-1: public.complete_case_export, klucz secret), tylko dla autora i tylko raz.
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select throws_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'xyz', 1) $$,
  '22023', null, 'skrót: 64 znaki szesnastkowe');
select lives_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', repeat('ab', 32), 3) $$,
  'serwer zapisuje skrót i liczbę stron eksportu autora');
select throws_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', repeat('cd', 32), 1) $$,
  '42501', null, 'zapisany skrót bez zmian');
select throws_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', repeat('ab', 32), 1) $$,
  '23505', null, 'skrót unikalny');
select throws_ok($$ select public.complete_case_export('5e000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', repeat('ef', 32), 1) $$,
  '42501', null, 'skrót tylko dla autora eksportu');
reset role;
set local role authenticated;

-- Zamknięcie: bez notatek i zmian alertów; alert wolny dla innej sprawy.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select lives_ok($$ update public.cases set status = 'closed' where id = '5a000000-0000-0000-0000-000000000001' $$, 'admin zamyka sprawę');
select ok((select closed_at is not null and closed_by = 'a0000000-0000-0000-0000-000000000001' from public.cases
            where id = '5a000000-0000-0000-0000-000000000001'), 'zamknięcie: data i autor z bazy');
select throws_ok($$ insert into public.case_notes (case_id, body) values ('5a000000-0000-0000-0000-000000000001', 'Po zamknięciu.') $$,
  '42501', null, 'zamknięta sprawa: bez notatek');
select is_empty($$ delete from public.case_alerts where case_id = '5a000000-0000-0000-0000-000000000001' returning id $$,
  'zamknięta sprawa: bez zmian alertów');
select lives_ok($$ insert into public.case_alerts (case_id, alert_id) values
  ('5a000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000005501') $$, 'alert z zamkniętej sprawy w nowej sprawie');

-- Pracownik i księgowość.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.cases) + (select count(*)::int from public.case_alerts)
          + (select count(*)::int from public.case_notes) + (select count(*)::int from public.case_exports), 0, 'pracownik nie czyta spraw');
select throws_ok($$ insert into public.cases (title) values ('Moja sprawa') $$, '42501', null, 'pracownik nie zakłada spraw');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.cases) + (select count(*)::int from public.case_exports), 0, 'księgowość nie czyta spraw');
select throws_ok($$ insert into public.case_notes (case_id, body) values ('5a000000-0000-0000-0000-000000000002', 'Notatka księgowej.') $$,
  '42501', null, 'księgowość nie dodaje notatek');

reset role;
select is((select count(distinct table_name)::int from public.audit_log
            where table_name in ('cases', 'case_alerts', 'case_notes', 'case_exports')
              and occurred_at >= (select min(created_at) from public.cases where id = '5a000000-0000-0000-0000-000000000001')), 4,
  'dziennik zmian obejmuje wszystkie tabele spraw');
select throws_ok($$ truncate public.case_exports $$, null, null, 'eksportów nie da się wyczyścić');

select * from finish();
rollback;
