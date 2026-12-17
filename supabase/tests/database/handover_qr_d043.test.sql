-- D-043: wydanie auta przez kod QR.
-- - token tworzy osoba z rezerwacji (issue_handover_token), tylko w oknie odbioru; baza trzyma skrót SHA-256,
--   nowy token unieważnia poprzedni; tabela tokenów w private, bez dostępu ról API;
-- - podgląd i wydanie po tokenie tylko admin (handover_preview, check_out_by_token); wydanie tą samą logiką co
--   check_out (private.check_out_core), z licznikiem i wpisem w dzienniku; token jednorazowy;
-- - samodzielny odbiór (check_out) też zużywa token.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(24);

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
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000002', 'ewa@firma.pl');
insert into public.invitations (email, role, invited_by, expires_at)
  values ('ksiegowa@firma.pl', 'accounting', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000431', 'RZ 4301A', 'Auto QR 1', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000432', 'RZ 4302A', 'Auto QR 2', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000433', 'RZ 4303A', 'Auto QR 3', 'ice', 50, 6.5);
insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  -- 1: Jan, w oknie odbioru; 2: Jan, w oknie, do samodzielnego odbioru; 3: Jan, jutro (poza oknem)
  ('d0000000-0000-0000-0000-000000000431', 'b0000000-0000-0000-0000-000000000431', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '5 minutes', now() + interval '2 hours', '[)'), 'QR'),
  ('d0000000-0000-0000-0000-000000000432', 'b0000000-0000-0000-0000-000000000432', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '5 minutes', now() + interval '2 hours', '[)'), 'QR'),
  ('d0000000-0000-0000-0000-000000000433', 'b0000000-0000-0000-0000-000000000433', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '1 day', now() + interval '1 day 2 hours', '[)'), 'QR');

create temp table tokens (name text primary key, token text);
grant all on tokens to authenticated;

-- Pracownik: token do własnej rezerwacji w oknie odbioru.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
insert into tokens values ('old', public.issue_handover_token('d0000000-0000-0000-0000-000000000431'));
insert into tokens values ('t1', public.issue_handover_token('d0000000-0000-0000-0000-000000000431'));
insert into tokens values ('t2', public.issue_handover_token('d0000000-0000-0000-0000-000000000432'));
select matches((select token from tokens where name = 't1'), '^[0-9a-f]{64}$', 'token: 64 znaki hex (256 bitów)');
select throws_ok($$ select public.issue_handover_token('d0000000-0000-0000-0000-000000000433') $$, 'FG011', null,
  'token tylko w oknie odbioru');
select throws_ok($$ select public.handover_preview((select token from tokens where name = 't1')) $$, '42501', null,
  'pracownik nie podgląda wydania');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 't1'), 100) $$, '42501', null,
  'pracownik nie wydaje auta po tokenie');
select throws_ok($$ select * from private.handover_tokens $$, '42501', null, 'tabela tokenów niedostępna dla ról API');

-- Inny pracownik: nie tworzy tokenu do cudzej rezerwacji.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
select throws_ok($$ select public.issue_handover_token('d0000000-0000-0000-0000-000000000431') $$, 'P0002', null,
  'token do cudzej rezerwacji: jak nieistniejąca');

-- Księgowość.
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.issue_handover_token('d0000000-0000-0000-0000-000000000431') $$, '42501', null,
  'księgowość nie tworzy tokenu');
select throws_ok($$ select public.handover_preview((select token from tokens where name = 't1')) $$, '42501', null,
  'księgowość nie podgląda wydania');

-- Baza trzyma tylko skrót.
reset role;
select is((select count(*)::int from private.handover_tokens
            where token_hash = sha256(convert_to((select token from tokens where name = 't1'), 'UTF8'))), 1,
  'w bazie skrót SHA-256 tokenu');

-- Admin: podgląd, wydanie, jednorazowość.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select status from public.handover_preview((select token from tokens where name = 'old'))), 'invalid',
  'nowy token unieważnia poprzedni');
select is((select status from public.handover_preview('nie-token')), 'invalid', 'zły format: nieważny');
select is((select status || ' ' || vehicle_plate || ' ' || person from public.handover_preview((select token from tokens where name = 't1'))),
  'ready RZ 4301A jan@firma.pl', 'admin widzi osobę, auto i gotowość');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 't1'), null) $$, 'FG013', null,
  'auto spalinowe: licznik obowiązkowy także przy QR');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 'old'), 100) $$, 'FG027', null,
  'unieważniony token nie wydaje auta');
select lives_ok($$ select public.check_out_by_token((select token from tokens where name = 't1'), 100) $$, 'admin wydaje auto po tokenie');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 't1'), 100) $$, 'FG026', null,
  'drugie użycie: kod już użyty');
select is((select status from public.handover_preview((select token from tokens where name = 't1'))), 'used',
  'podgląd po wydaniu: użyty');

reset role;
select is((select status::text from public.reservations where id = 'd0000000-0000-0000-0000-000000000431'), 'in_use',
  'rezerwacja wydana');
select is((select checked_out_by from public.vehicle_usages where reservation_id = 'd0000000-0000-0000-0000-000000000431'),
  'a0000000-0000-0000-0000-000000000001'::uuid, 'wydał admin');
select is((select km from public.odometer_readings r join public.vehicle_usages u on u.id = r.usage_id
            where u.reservation_id = 'd0000000-0000-0000-0000-000000000431'), 100::numeric, 'licznik zapisany przy wydaniu');
select is((select count(*)::int from public.audit_log
            where table_name = 'vehicle_usages' and operation = 'INSERT'
              and actor_id = 'a0000000-0000-0000-0000-000000000001'
              and new_data ->> 'reservation_id' = 'd0000000-0000-0000-0000-000000000431'), 1,
  'wydanie w dzienniku zmian z adminem jako autorem');

-- Samodzielny odbiór zużywa token.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select lives_ok($$ select public.check_out('d0000000-0000-0000-0000-000000000432', 200) $$, 'pracownik odbiera sam jak dotąd');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select status from public.handover_preview((select token from tokens where name = 't2'))), 'used',
  'po samodzielnym odbiorze kod jest użyty');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 't2'), 210) $$, 'FG026', null,
  'po samodzielnym odbiorze kod nie wydaje auta');

select * from finish();
rollback;
