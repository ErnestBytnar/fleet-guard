-- D-059: rejestr uruchomień reguł (public.rule_runs) do panelu zdrowia danych.
-- - zapis tylko przez public.record_rule_run() z EXECUTE dla service_role (jak record_alerts);
-- - walidacja: wyzwalacz z listy, liczby nieujemne, stan ok/failed, kod błędu krótki bez treści;
-- - czyta admin; księgowość i pracownik nie; bez edycji, usuwania i TRUNCATE.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(14);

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
update public.user_roles set role = 'accounting' where user_id = 'c0000000-0000-0000-0000-000000000001';

select has_table('public', 'rule_runs', 'tabela uruchomień reguł');
select ok(not has_function_privilege('authenticated', 'public.record_rule_run(text,timestamptz,integer,integer,text,text)', 'execute'),
  'zalogowany nie zapisuje uruchomień');
select ok(has_function_privilege('service_role', 'public.record_rule_run(text,timestamptz,integer,integer,text,text)', 'execute'),
  'klucz secret zapisuje przez funkcję');

set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select lives_ok($$ select public.record_rule_run('import', now() - interval '2 seconds', 12, 3, 'ok', null) $$, 'zapis udanego uruchomienia');
select lives_ok($$ select public.record_rule_run('cron', now(), 0, 0, 'failed', 'PGRST301') $$, 'zapis nieudanego z kodem');
select throws_ok($$ select public.record_rule_run('hack', now(), 0, 0, 'ok', null) $$, '22023', null, 'nieznany wyzwalacz');
select throws_ok($$ select public.record_rule_run('button', now(), -1, 0, 'ok', null) $$, '22023', null, 'liczby nieujemne');
select throws_ok($$ select public.record_rule_run('button', now(), 0, 0, 'failed', 'Błąd: tabela alerts ma dane Jana Kowalskiego') $$,
  '22023', null, 'kod błędu bez treści (najwyżej 40 znaków, litery, cyfry, _ - :)');
select throws_ok($$ insert into public.rule_runs (trigger, status) values ('button', 'ok') $$, '42501', null, 'klucz secret bez bezpośredniego zapisu');
reset role;

set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.rule_runs where finished_at = now()), 2, 'admin czyta uruchomienia (wiersze tej transakcji)');
select throws_ok($$ update public.rule_runs set status = 'ok' $$, '42501', null, 'bez edycji');
select throws_ok($$ delete from public.rule_runs $$, '42501', null, 'bez usuwania');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.rule_runs), 0, 'księgowość nie czyta');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.rule_runs), 0, 'pracownik nie czyta');

select * from finish();
rollback;
