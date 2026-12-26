-- D-051: wersja reguły w alercie.
-- - public.rule_versions: wersja 1 każdej reguły = stałe z kodu; czyta admin i księgowość (i klucz secret dla silnika),
--   pracownik nie; nikt nie zmienia wersji przez API (nowa wersja tylko funkcją, D-052); dziennik zmian;
-- - alert zapisuje wersję reguły i jej progi; progi kopiuje baza z rule_versions (nie ze szkicu aplikacji);
-- - szkic bez wersji (aplikacja sprzed D-051) = wersja 1; nieznana wersja odrzucona.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(20);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;
create function pg_temp.as_service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role": "service_role"}', true)
$$;
create function pg_temp.draft(p_key text, p_rule text default 'R-02', p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('rule_code', p_rule, 'vehicle_id', 'b0000000-0000-0000-0000-000000005101',
                            'period_start', '2026-11-07T09:15:00Z', 'period_end', '2026-11-07T09:16:00Z',
                            'explanation', 'Opis.', 'evidence', '{}'::jsonb, 'dedupe_key', p_key, 'people', '[]'::jsonb) || p_extra
$$;
grant execute on function pg_temp.draft(text, text, jsonb) to service_role, authenticated;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values
  ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
update public.user_roles set role = 'accounting' where user_id = 'c0000000-0000-0000-0000-000000000001';
insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000005101', 'RZ 5101A', 'Auto wersje', 'ice', 50, 6.5);

-- Wersja 1 z kodu.
select has_table('public', 'rule_versions', 'tabela wersji reguł');
select is((select count(*)::int from public.rule_versions where version = 1), 10, 'wersja 1 dla każdej z 10 reguł');
select is((select params from public.rule_versions where rule_code = 'R-03' and version = 1),
  '{"min_km": 500, "norm_factor": 1.5, "min_transactions": 3}'::jsonb, 'R-03 v1: progi z kodu');
select is((select string_agg(rule_code || '=' || params::text, ' ' order by rule_code) from public.rule_versions
            where version = 1 and rule_code in ('R-01', 'R-04', 'R-05', 'R-09')),
  'R-01={"min_excess_l": 5, "tank_margin_pct": 10, "consumption_margin_l_100km": 1} R-04={"gap_tolerance_km": 5} R-05={"tolerance_km": 2} R-09={"tolerance_min": 30}',
  'R-01, R-04, R-05, R-09 v1: progi z kodu');
select col_not_null('public', 'alerts', 'rule_version', 'alert ma zawsze wersję reguły');
select col_default_is('public', 'alerts', 'rule_version', '1', 'stare alerty: wersja 1');

-- Kto czyta.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.rule_versions), 10, 'admin czyta wersje reguł');
select throws_ok($$ insert into public.rule_versions (rule_code, version, params, comment) values ('R-03', 2, '{}', 'próba bez funkcji') $$,
  '42501', null, 'admin nie dopisuje wersji bezpośrednio');
select throws_ok($$ update public.rule_versions set params = '{}' where rule_code = 'R-03' $$, '42501', null,
  'admin nie zmienia wersji');
select throws_ok($$ delete from public.rule_versions where rule_code = 'R-03' $$, '42501', null, 'admin nie usuwa wersji');
select lives_ok($$ select rule_version, rule_params from public.alerts $$, 'admin czyta wersję i progi alertu');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.rule_versions), 10, 'księgowość czyta wersje reguł');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.rule_versions), 0, 'pracownik nie widzi wersji reguł');

-- Zapis alertu kluczem secret.
set local role service_role;
select pg_temp.as_service();
select is((select count(*)::int from public.rule_versions), 10, 'silnik (klucz secret) czyta wersje');
select public.record_alerts(jsonb_build_array(pg_temp.draft('d051-a')));
reset role;
select is((select rule_version || ' ' || rule_params::text from public.alerts where dedupe_key = 'd051-a'), '1 {}',
  'szkic bez wersji: wersja 1 i jej progi');

insert into public.rule_versions (rule_code, version, params, comment) values
  ('R-03', 2, '{"min_km": 400, "norm_factor": 1.4, "min_transactions": 3}', 'Test wersji drugiej.');
select is((select count(*)::int from public.audit_log where table_name = 'rule_versions' and operation = 'INSERT'
            and new_data ->> 'rule_code' = 'R-03' and (new_data ->> 'version')::int = 2), 1, 'nowa wersja w dzienniku zmian');
set local role service_role;
select pg_temp.as_service();
select public.record_alerts(jsonb_build_array(
  pg_temp.draft('d051-b', 'R-03', '{"rule_version": 2, "rule_params": {"min_km": 1}}')));
reset role;
select is((select rule_version || ' ' || (rule_params ->> 'min_km') from public.alerts where dedupe_key = 'd051-b'), '2 400',
  'progi alertu z rule_versions, nie ze szkicu');
set local role service_role;
select pg_temp.as_service();
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('d051-c', 'R-03', '{"rule_version": 9}'))) $$,
  '22023', null, 'nieznana wersja reguły odrzucona');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('d051-d', 'R-03', '{"rule_version": "x"}'))) $$,
  '22023', null, 'wersja nie liczbą odrzucona');
reset role;
select throws_ok($$ truncate public.rule_versions $$, '42501', null, 'TRUNCATE wersji zablokowany');

select * from finish();
rollback;
