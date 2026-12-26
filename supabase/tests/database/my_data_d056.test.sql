-- D-056: „Moje dane” (RODO art. 15 i 20).
-- - public.export_my_data(format): tylko dane auth.uid(), bez parametru osoby; inne osoby jako „inna osoba”, bez ich
--   identyfikatorów i nazw; alerty bez opisu i dowodów;
-- - limit 3 eksporty na godzinę (FG034), każdy eksport w data_exports i w dzienniku zmian;
-- - public.my_data_summary(): liczby bez zużywania limitu;
-- - data_exports: osoba widzi swoje, admin wszystkie; nikt nie wpisuje ręcznie.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(22);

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
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000002', 'ewa@firma.pl');
update public.profiles set display_name = 'Ewa Sekretna' where id = 'e0000000-0000-0000-0000-000000000002';

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000005601', 'RZ 5601A', 'Auto danych', 'ice', 50, 6.5);
-- Rezerwacja Jana założona przez admina, zwrot wpisała Ewa (np. jako admin wcześniej); rezerwacja Ewy.
insert into public.reservations (id, vehicle_id, user_id, period, purpose, created_by) values
  ('d0000000-0000-0000-0000-000000005601', 'b0000000-0000-0000-0000-000000005601', 'e0000000-0000-0000-0000-000000000001',
   '[2026-10-01 08:00+02, 2026-10-01 16:00+02)', 'Klient Rzeszów', 'a0000000-0000-0000-0000-000000000001'),
  ('d0000000-0000-0000-0000-000000005602', 'b0000000-0000-0000-0000-000000005601', 'e0000000-0000-0000-0000-000000000002',
   '[2026-10-02 08:00+02, 2026-10-02 16:00+02)', 'Cel Ewy tajny', 'e0000000-0000-0000-0000-000000000002');
insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by) values
  ('f0000000-0000-0000-0000-000000005601', 'd0000000-0000-0000-0000-000000005601', '2026-10-01 08:05+02', 'e0000000-0000-0000-0000-000000000001',
   '2026-10-01 15:50+02', 'e0000000-0000-0000-0000-000000000002');
insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source, recorded_by) values
  ('b0000000-0000-0000-0000-000000005601', 'f0000000-0000-0000-0000-000000005601', '2026-10-01 08:05+02', 1000, 'manual', 'e0000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000005601', 'f0000000-0000-0000-0000-000000005601', '2026-10-01 15:50+02', 1120, 'manual', 'e0000000-0000-0000-0000-000000000002');
insert into public.alerts (id, rule_code, vehicle_id, period, explanation, evidence, dedupe_key) values
  ('a1000000-0000-0000-0000-000000005601', 'R-05', 'b0000000-0000-0000-0000-000000005601', '[2026-10-01 08:00+02, 2026-10-01 16:00+02)',
   'Opis z nazwiskiem Ewa Sekretna.', '{"reading_ids": ["x"]}', 'd056-1');
insert into public.alert_people (alert_id, user_id, basis) values
  ('a1000000-0000-0000-0000-000000005601', 'e0000000-0000-0000-0000-000000000001', 'rezerwacja auta w okresie alertu'),
  ('a1000000-0000-0000-0000-000000005601', 'e0000000-0000-0000-0000-000000000002', 'zwrot auta wpisany w systemie');

select has_function('public', 'export_my_data', array['text'], 'funkcja eksportu');
select has_function('public', 'my_data_summary', 'funkcja podsumowania');

set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
create temp table jan_export as select public.export_my_data('json') as d;
grant select on jan_export to authenticated;

select is((select d -> 'profile' ->> 'email' from jan_export), 'jan@firma.pl', 'profil Jana');
select is((select d ->> 'role' from jan_export), 'employee', 'rola');
select is((select jsonb_array_length(d -> 'reservations') from jan_export), 1, 'tylko rezerwacja Jana');
select is((select d -> 'reservations' -> 0 ->> 'created_by' from jan_export), 'inna osoba', 'autor rezerwacji: inna osoba (bez identyfikatora)');
select is((select d -> 'usages' -> 0 ->> 'checked_in_by' from jan_export), 'inna osoba', 'zwrot wpisała inna osoba');
select is((select d -> 'usages' -> 0 ->> 'checked_out_by' from jan_export), 'ja', 'wydanie: ja');
select is((select jsonb_array_length(d -> 'odometer_readings') from jan_export), 2, 'odczyty przy moim wydaniu');
select is((select jsonb_array_length(d -> 'alerts') from jan_export), 1, 'alert, w którym jestem powiązany');
select ok((select (d -> 'alerts' -> 0) ? 'basis' and not ((d -> 'alerts' -> 0) ? 'explanation') and not ((d -> 'alerts' -> 0) ? 'evidence') from jan_export),
  'alert: podstawa, bez opisu i dowodów');
select ok((select d::text !~ '(e0000000-0000-0000-0000-000000000002|a0000000-0000-0000-0000-000000000001|Ewa Sekretna|ewa@firma.pl|szef@firma.pl|Cel Ewy)' from jan_export),
  'eksport Jana bez identyfikatorów, nazw i danych innych osób');
select is((select (public.my_data_summary() ->> 'reservations')::int), 1, 'podsumowanie: liczby');

select lives_ok($$ select public.export_my_data('csv') $$, 'drugi eksport');
select lives_ok($$ select public.export_my_data('json') $$, 'trzeci eksport');
select throws_ok($$ select public.export_my_data('json') $$, 'FG034', null, 'czwarty w ciągu godziny: limit');
select throws_ok($$ select public.export_my_data('xml') $$, '22023', null, 'nieznany format');
select is((select count(*)::int from public.data_exports), 3, 'osoba widzi swoje eksporty');
select throws_ok($$ insert into public.data_exports (user_id, format) values (auth.uid(), 'json') $$, '42501', null, 'bez ręcznego wpisu');

select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.data_exports), 0, 'inna osoba nie widzi cudzych eksportów');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.data_exports where user_id = 'e0000000-0000-0000-0000-000000000001'), 3, 'admin widzi eksporty');

reset role;
select is((select count(*)::int from public.audit_log where table_name = 'data_exports'
            and new_data ->> 'user_id' = 'e0000000-0000-0000-0000-000000000001'), 3, 'każdy eksport w dzienniku zmian');

select * from finish();
rollback;
