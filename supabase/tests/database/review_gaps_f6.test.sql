-- F-6 (analiza stanu, T-1–T-3 przeglądu bezpieczeństwa): brakujące asercje dla D-043 i D-044.
-- - wydanie po kodzie QR dla rezerwacji anulowanej, zwolnionej i zakończonej: odmowa (kod pokazany wcześniej);
-- - admin nie zmienia rodzaju napędu auta (kind): od niego zależą reguły paliwowe i Tessie.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(6);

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

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000601', 'RZ 6001A', 'Auto F6 1', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000602', 'RZ 6002A', 'Auto F6 2', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000603', 'RZ 6003A', 'Auto F6 3', 'ice', 50, 6.5);
-- 1: zaczyna się za 10 min; osoba w oknie 30 min by ją zwolniła (D-040), więc status „anulowana” ustawia właściciel
--    bazy (stan jak po anulowaniu przed oknem); 2: trwa, zwalnia ją osoba (D-041); 3: trwa, potem właściciel bazy
--    przesuwa ją w przeszłość (stan „zakończona bez odbioru”).
insert into public.reservations (id, vehicle_id, user_id, period, purpose) values
  ('d0000000-0000-0000-0000-000000000601', 'b0000000-0000-0000-0000-000000000601', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '10 minutes', now() + interval '3 hours', '[)'), 'F6'),
  ('d0000000-0000-0000-0000-000000000602', 'b0000000-0000-0000-0000-000000000602', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '5 minutes', now() + interval '3 hours', '[)'), 'F6'),
  ('d0000000-0000-0000-0000-000000000603', 'b0000000-0000-0000-0000-000000000603', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() - interval '5 minutes', now() + interval '3 hours', '[)'), 'F6');

create temp table tokens (name text primary key, token text);
grant all on tokens to authenticated;

set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
insert into tokens values
  ('anulowana', public.issue_handover_token('d0000000-0000-0000-0000-000000000601')),
  ('zwolniona', public.issue_handover_token('d0000000-0000-0000-0000-000000000602')),
  ('zakonczona', public.issue_handover_token('d0000000-0000-0000-0000-000000000603'));
-- Zwolnienie trwającej przez osobę (D-041): skraca do teraz i ustawia released_at.
select public.cancel_reservation('d0000000-0000-0000-0000-000000000602');

reset role;
update public.reservations set status = 'cancelled' where id = 'd0000000-0000-0000-0000-000000000601';
update public.reservations set period = tstzrange(now() - interval '3 hours', now() - interval '1 minute', '[)')
 where id = 'd0000000-0000-0000-0000-000000000603';

set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 'anulowana'), 100) $$, 'FG010', null,
  'kod anulowanej rezerwacji nie wydaje auta');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 'zwolniona'), 100) $$, 'FG019', null,
  'kod zwolnionej rezerwacji nie wydaje auta');
select throws_ok($$ select public.check_out_by_token((select token from tokens where name = 'zakonczona'), 100) $$, 'FG012', null,
  'kod zakończonej rezerwacji nie wydaje auta');
reset role;
select is((select count(*)::int from public.vehicle_usages u
            where u.reservation_id in ('d0000000-0000-0000-0000-000000000601', 'd0000000-0000-0000-0000-000000000602',
                                       'd0000000-0000-0000-0000-000000000603')), 0,
  'żadne z trzech wydań nie powstało');

-- Rodzaj napędu: bez uprawnienia UPDATE (kind) także dla admina.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ update public.vehicles set kind = 'ev', tank_capacity_l = null, fuel_norm_l_100km = null
  where id = 'b0000000-0000-0000-0000-000000000601' $$, '42501', null, 'admin nie zmienia rodzaju napędu');
reset role;
select is((select kind::text from public.vehicles where id = 'b0000000-0000-0000-0000-000000000601'), 'ice', 'rodzaj napędu bez zmian');

select * from finish();
rollback;
