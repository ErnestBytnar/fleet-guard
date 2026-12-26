-- D-052: nowa wersja progów reguły (po podglądzie „co jeśli”) tylko funkcją public.save_rule_version:
-- - tylko aktywny admin; pracownik i księgowość dostają 42501;
-- - komentarz 10–500 znaków; progi z tymi samymi kluczami co wersja 1, liczby nieujemne; bez zmian = odmowa;
-- - numer wersji = poprzedni + 1, autor = admin, wpis w dzienniku zmian.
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
insert into public.invitations (email, role, bootstrap, expires_at) values
  ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
update public.user_roles set role = 'accounting' where user_id = 'c0000000-0000-0000-0000-000000000001';

select has_function('public', 'save_rule_version', array['text', 'jsonb', 'text'], 'funkcja zapisu wersji reguły');

set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.save_rule_version('R-04', '{"gap_tolerance_km": 10}', 'Pracownik zmienia próg.') $$,
  '42501', null, 'pracownik nie zapisuje wersji');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.save_rule_version('R-04', '{"gap_tolerance_km": 10}', 'Księgowość zmienia próg.') $$,
  '42501', null, 'księgowość nie zapisuje wersji');

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.save_rule_version('R-04', '{"gap_tolerance_km": 10}', 'krótki') $$,
  '22023', null, 'komentarz krótszy niż 10 znaków odrzucony');
select throws_ok($$ select public.save_rule_version('R-04', '{"gap_tolerance_km": 10, "inny": 1}', 'Próg po analizie luk.') $$,
  '22023', null, 'nieznany próg odrzucony');
select throws_ok($$ select public.save_rule_version('R-04', '{}', 'Próg po analizie luk.') $$,
  '22023', null, 'brak progu odrzucony');
select throws_ok($$ select public.save_rule_version('R-04', '{"gap_tolerance_km": "10"}', 'Próg po analizie luk.') $$,
  '22023', null, 'próg nie liczbą odrzucony');
select throws_ok($$ select public.save_rule_version('R-04', '{"gap_tolerance_km": -1}', 'Próg po analizie luk.') $$,
  '22023', null, 'próg ujemny odrzucony');
select throws_ok($$ select public.save_rule_version('R-04', '{"gap_tolerance_km": 5}', 'Próg po analizie luk.') $$,
  '22023', null, 'te same progi co aktywna wersja odrzucone');
select throws_ok($$ select public.save_rule_version('R-99', '{}', 'Nieistniejąca reguła.') $$,
  'P0002', null, 'nieznana reguła odrzucona');
select is(public.save_rule_version('R-04', '{"gap_tolerance_km": 10}', '  Próg po analizie luk z października.  '), 2,
  'admin zapisuje wersję 2');
select is(public.save_rule_version('R-04', '{"gap_tolerance_km": 8}', 'Korekta po rozmowie z kierowcami.'), 3,
  'kolejna wersja ma numer 3');
reset role;
select is((select created_by::text || ' ' || comment from public.rule_versions where rule_code = 'R-04' and version = 2),
  'a0000000-0000-0000-0000-000000000001 Próg po analizie luk z października.', 'autor i komentarz (bez spacji na brzegach)');
select is((select count(*)::int from public.audit_log where table_name = 'rule_versions' and new_data ->> 'rule_code' = 'R-04'
            and actor_id = 'a0000000-0000-0000-0000-000000000001'), 2, 'obie wersje w dzienniku z autorem');

select * from finish();
rollback;
