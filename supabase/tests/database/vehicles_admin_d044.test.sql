-- D-044: zarządzanie autami i koszty.
-- - vehicles: typ nadwozia, zużycie energii (tylko elektryczne), cena paliwa lub energii (> 0), ścieżka zdjęcia
--   (format); zapis tylko admin (w tym numer rejestracyjny, unikalny);
-- - dezaktywacja odrzucona przy przyszłej albo trwającej rezerwacji (FG031); nieaktywnego auta nie da się
--   zarezerwować (RLS z przeglądu F3, D5);
-- - Storage: bucket vehicle-photos prywatny, 3 MB, JPG/PNG/WebP; zapis tylko admin (gdy Storage jest uruchomiony).
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(18);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;
-- Storage: sprawdzamy tylko, gdy schemat istnieje (CI startuje bez usługi Storage, jak meta-test).
create function pg_temp.bucket_state() returns text language plpgsql as $$
declare v record;
begin
  if to_regclass('storage.buckets') is null then return 'ok'; end if;
  execute 'select public, file_size_limit, allowed_mime_types from storage.buckets where id = ''vehicle-photos''' into v;
  if v is null then return 'brak bucketu'; end if;
  if v.public then return 'publiczny'; end if;
  if v.file_size_limit is distinct from 3145728 then return 'limit rozmiaru'; end if;
  if not (v.allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp'] and cardinality(v.allowed_mime_types) = 3) then
    return 'typy plików';
  end if;
  return 'ok';
end $$;
create function pg_temp.storage_insert() returns text language plpgsql as $$
begin
  if to_regclass('storage.objects') is null then return 'brak Storage'; end if;
  begin
    execute 'insert into storage.objects (bucket_id, name) values (''vehicle-photos'', ''b0000000-0000-0000-0000-000000000441/test.jpg'')';
    return 'zapisane';
  exception when insufficient_privilege then return 'odmowa';
  end;
end $$;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values
  ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
insert into public.invitations (email, role, invited_by, expires_at)
  values ('ksiegowa@firma.pl', 'accounting', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');

insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, fuel_price_pln, body_type) values
  ('b0000000-0000-0000-0000-000000000441', 'RZ 4401A', 'Auto 1', 'ice', 50, 6.5, 6.10, 'kombi'),
  ('b0000000-0000-0000-0000-000000000442', 'RZ 4402A', 'Auto 2', 'ice', 50, 6.5, 6.10, 'sedan');
insert into public.reservations (vehicle_id, user_id, period, purpose) values
  ('b0000000-0000-0000-0000-000000000441', 'e0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '1 day', now() + interval '1 day 2 hours', '[)'), 'Przyszła');

-- Schemat i ograniczenia (właściciel bazy).
select col_type_is('public', 'vehicles', 'body_type', 'vehicle_body_type', 'typ nadwozia jako enum');
select col_type_is('public', 'vehicles', 'fuel_price_pln', 'numeric(6,2)', 'cena jako numeric, nie float');
select throws_ok($$ update public.vehicles set fuel_price_pln = 0 where id = 'b0000000-0000-0000-0000-000000000442' $$,
  '23514', null, 'cena > 0');
select throws_ok($$ update public.vehicles set energy_kwh_100km = 15 where id = 'b0000000-0000-0000-0000-000000000442' $$,
  '23514', null, 'zużycie kWh tylko dla elektrycznych');
select throws_ok($$ update public.vehicles set photo_path = '../inne/plik.jpg' where id = 'b0000000-0000-0000-0000-000000000442' $$,
  '23514', null, 'ścieżka zdjęcia: <auto>/<uuid>.<jpg|png|webp>');
select is(pg_temp.bucket_state(), 'ok', 'bucket vehicle-photos prywatny, 3 MB, JPG/PNG/WebP');

-- Pracownik i księgowość: bez zapisu.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
update public.vehicles set fuel_price_pln = 1 where id = 'b0000000-0000-0000-0000-000000000442';
select isnt(pg_temp.storage_insert(), 'zapisane', 'pracownik nie wgrywa zdjęcia');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
update public.vehicles set fuel_price_pln = 2 where id = 'b0000000-0000-0000-0000-000000000442';
select isnt(pg_temp.storage_insert(), 'zapisane', 'księgowość nie wgrywa zdjęcia');
select throws_ok($$ insert into public.vehicles (plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values ('RZ 4409A', 'X', 'ice', 50, 6) $$,
  '42501', null, 'księgowość nie dodaje auta');

-- Admin.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select is((select fuel_price_pln from public.vehicles where id = 'b0000000-0000-0000-0000-000000000442'), 6.10::numeric(6,2),
  'zmiany pracownika i księgowości nie przeszły');
select lives_ok($$ update public.vehicles set plate = 'RZ 4499A', name = 'Auto 2 po zmianie', body_type = 'van', fuel_price_pln = 6.35,
                   fuel_norm_l_100km = 7.1, photo_path = 'b0000000-0000-0000-0000-000000000442/c0000000-0000-4000-8000-000000000001.webp'
                   where id = 'b0000000-0000-0000-0000-000000000442' $$, 'admin edytuje auto (także numer i zdjęcie)');
select throws_ok($$ update public.vehicles set plate = 'RZ 4401A' where id = 'b0000000-0000-0000-0000-000000000442' $$,
  '23505', null, 'numer rejestracyjny unikalny');
select lives_ok($$ insert into public.vehicles (plate, name, kind, body_type, energy_kwh_100km, fuel_price_pln)
                   values ('RZ 4403E', 'Elektryk', 'ev', 'suv', 16.5, 0.80) $$, 'admin dodaje auto elektryczne');
select throws_ok($$ update public.vehicles set is_active = false where id = 'b0000000-0000-0000-0000-000000000441' $$,
  'FG031', null, 'dezaktywacja auta z przyszłą rezerwacją odrzucona');
select lives_ok($$ update public.vehicles set is_active = false where id = 'b0000000-0000-0000-0000-000000000442' $$,
  'dezaktywacja auta bez rezerwacji');
select throws_ok($$ insert into public.reservations (vehicle_id, user_id, period, purpose) values
  ('b0000000-0000-0000-0000-000000000442', 'a0000000-0000-0000-0000-000000000001',
   tstzrange(now() + interval '2 days', now() + interval '2 days 1 hour', '[)'), 'Nieaktywne') $$,
  'FG017', null, 'nieaktywnego auta nie da się zarezerwować (D5; od D-047 trigger z blokadą auta)');
select is(pg_temp.storage_insert() in ('zapisane', 'brak Storage'), true, 'admin wgrywa zdjęcie');

reset role;
select is((select count(*)::int from public.audit_log where table_name = 'vehicles' and operation = 'UPDATE'
             and actor_id = 'a0000000-0000-0000-0000-000000000001' and old_data ->> 'plate' = 'RZ 4402A' and new_data ->> 'plate' = 'RZ 4499A'), 1,
  'zmiana auta w dzienniku zmian');

select * from finish();
rollback;
