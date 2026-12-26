-- D-046: wzmocnienie wydania przez kod QR (przegląd D-042–D-045).
-- - S-3: kod ważny 15 minut od pokazania (nie do końca rezerwacji);
-- - S-2: wydanie po kodzie tylko osobie, która nadal może jeździć (aktywne konto, rola pracownik albo admin);
-- - S-8: pokazanie kodu i jego użycie w dzienniku zmian.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(12);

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

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000461', 'RZ 4601A', 'Auto QR 1', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000462', 'RZ 4602A', 'Auto QR 2', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000463', 'RZ 4603A', 'Auto QR 3', 'ice', 50, 6.5);
insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  ('d0000000-0000-0000-0000-000000000461', 'b0000000-0000-0000-0000-000000000461', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '5 minutes', now() + interval '8 hours', '[)'), 'QR'),
  ('d0000000-0000-0000-0000-000000000462', 'b0000000-0000-0000-0000-000000000462', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '5 minutes', now() + interval '8 hours', '[)'), 'QR'),
  ('d0000000-0000-0000-0000-000000000463', 'b0000000-0000-0000-0000-000000000463', 'e0000000-0000-0000-0000-000000000002',
   tstzrange(now() - interval '5 minutes', now() + interval '8 hours', '[)'), 'QR');

create temp table tokens (name text primary key, token text);
grant all on tokens to authenticated;

set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
insert into tokens values ('jan', public.issue_handover_token('d0000000-0000-0000-0000-000000000461'));
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
insert into tokens values ('ewa', public.issue_handover_token('d0000000-0000-0000-0000-000000000462'));
insert into tokens values ('ewa2', public.issue_handover_token('d0000000-0000-0000-0000-000000000463'));

-- S-8: pokazanie kodu w dzienniku (autor: osoba z rezerwacji).
reset role;
select is((select count(*)::int from public.audit_log
            where table_name = 'handover_tokens' and operation = 'INSERT'
              and actor_id = 'e0000000-0000-0000-0000-000000000001'
              and row_id = 'd0000000-0000-0000-0000-000000000461'), 1,
  'pokazanie kodu w dzienniku z osobą z rezerwacji jako autorem');

-- S-3: kod sprzed 16 minut wygasł, choć rezerwacja trwa.
update private.handover_tokens set issued_at = now() - interval '16 minutes'
 where reservation_id = 'd0000000-0000-0000-0000-000000000461';
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select status from public.handover_preview((select token from tokens where name = 'jan'))), 'expired',
  'kod sprzed 16 minut: wygasł');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 'jan'), 100) $$, 'FG028', null,
  'kod sprzed 16 minut nie wydaje auta');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
update tokens set token = public.issue_handover_token('d0000000-0000-0000-0000-000000000461') where name = 'jan';
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select status from public.handover_preview((select token from tokens where name = 'jan'))), 'ready',
  'nowy kod po wygaśnięciu: gotowy');
select lives_ok($$ select public.check_out_by_token((select token from tokens where name = 'jan'), 100) $$,
  'nowy kod wydaje auto');

-- S-8: użycie kodu w dzienniku (autor: admin).
reset role;
select is((select count(*)::int from public.audit_log
            where table_name = 'handover_tokens' and operation = 'UPDATE'
              and actor_id = 'a0000000-0000-0000-0000-000000000001'
              and row_id = 'd0000000-0000-0000-0000-000000000461' and new_data ->> 'used_at' is not null), 1,
  'użycie kodu w dzienniku z adminem jako autorem');
select ok(not exists (select 1 from public.audit_log where table_name = 'handover_tokens' and new_data ? 'token_hash'),
  'dziennik bez skrótu tokenu');

-- S-2: konto Ewy wyłączone po pokazaniu kodu.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select public.admin_set_active('e0000000-0000-0000-0000-000000000002', false);
select is((select status from public.handover_preview((select token from tokens where name = 'ewa'))), 'blocked',
  'wyłączone konto: podgląd „blocked”');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 'ewa'), 100) $$, 'FG029', null,
  'wyłączone konto: wydanie odrzucone');

-- S-2: Ewa z powrotem aktywna, ale z rolą księgowości.
select public.admin_set_active('e0000000-0000-0000-0000-000000000002', true);
select public.admin_set_role('e0000000-0000-0000-0000-000000000002', 'accounting');
select is((select status from public.handover_preview((select token from tokens where name = 'ewa2'))), 'blocked',
  'rola księgowości: podgląd „blocked”');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 'ewa2'), 100) $$, 'FG029', null,
  'rola księgowości: wydanie odrzucone');
select public.admin_set_role('e0000000-0000-0000-0000-000000000002', 'employee');
select lives_ok($$ select public.check_out_by_token((select token from tokens where name = 'ewa2'), 100) $$,
  'pracownik znowu: wydanie po kodzie działa');

select * from finish();
rollback;
