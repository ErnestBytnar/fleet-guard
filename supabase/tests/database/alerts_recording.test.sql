-- Zapis alertów z silnika reguł (F6, D-007, analiza §4, Z-07, Z-19):
-- - alerty zapisuje tylko public.record_alerts() i tylko klucz secret (rola service_role); zalogowany użytkownik,
--   także admin, dostaje odmowę, a service_role nie pisze do tabel alertów bezpośrednio;
-- - deduplikacja po dedupe_key: ponowne uruchomienie reguł nie tworzy duplikatu i nie otwiera zamkniętego alertu;
-- - paczka jest atomowa: jeden błędny szkic odrzuca całą paczkę (błąd silnika, a nie danych);
-- - service_role czyta tylko kolumny potrzebne regułom (bez celu rezerwacji, podpisu z paragonu, autorów wpisów);
-- - dziennik zmian zapisuje alerty z rolą service_role.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(30);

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
-- Szkic alertu tak, jak wysyła go lib/rules/engine.ts.
create function pg_temp.draft(p_key text, p_people jsonb default '[]', p_vehicle text default 'b0000000-0000-0000-0000-000000000001',
                              p_start text default '2026-11-07T09:15:00Z', p_end text default '2026-11-07T09:16:00Z',
                              p_rule text default 'R-02', p_evidence jsonb default '{"transaction_ids": ["t1"]}')
returns jsonb language sql as $$
  select jsonb_build_object('rule_code', p_rule, 'vehicle_id', p_vehicle, 'period_start', p_start, 'period_end', p_end,
                            'explanation', 'Transakcja poza rezerwacją (transakcja t1).', 'evidence', p_evidence,
                            'dedupe_key', p_key, 'people', p_people)
$$;
grant execute on function pg_temp.draft(text, jsonb, text, text, text, text, jsonb) to service_role, authenticated;

-- Dane floty z seeda znikają w tej transakcji (rollback na końcu).
delete from public.alert_people;
delete from public.alerts;
delete from public.fuel_transactions;
delete from public.tesla_drives;
delete from public.tesla_charges;
delete from public.odometer_readings;
delete from public.vehicle_usages;
delete from public.reservations;
delete from public.fuel_cards;
delete from public.vehicles;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values ('szef@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000002', 'ewa@firma.pl');
insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5);
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at) values
  ('d3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   '[2026-11-06 12:00+01, 2026-11-06 18:00+01)', 'Cel prywatny', 'returned', '2026-11-05 12:00+01');

select has_function('public', 'record_alerts', array['jsonb'], 'public.record_alerts(jsonb) istnieje');

-- Zalogowany użytkownik (admin i pracownik) nie zapisuje alertów.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('k1'))) $$, '42501', null,
  'admin (sesja) nie wykonuje record_alerts');
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('k1'))) $$, '42501', null,
  'pracownik nie wykonuje record_alerts');
reset role;

-- Klucz secret.
set local role service_role;
select pg_temp.as_service();
select is(
  public.record_alerts(jsonb_build_array(
    pg_temp.draft('R-02:t1', '[{"user_id": "e0000000-0000-0000-0000-000000000001", "basis": "ostatnia rezerwacja auta przed zdarzeniem"},
                               {"user_id": "e0000000-0000-0000-0000-000000000002", "basis": "następna rezerwacja auta po zdarzeniu"}]'),
    pg_temp.draft('R-04:o1:o2', '[{"user_id": "e0000000-0000-0000-0000-000000000001", "basis": "zwrot auta przed luką licznika"}]',
                  p_rule => 'R-04', p_start => '2026-11-06T17:00:00Z', p_end => '2026-11-09T07:00:00Z'))),
  2, 'service_role zapisuje dwa nowe alerty');
select is(public.record_alerts(jsonb_build_array(pg_temp.draft('R-02:t1'), pg_temp.draft('R-04:o1:o2', p_rule => 'R-04'))),
  0, 'ponowne uruchomienie: zero nowych alertów (dedupe_key)');
select is(public.record_alerts(jsonb_build_array(pg_temp.draft('R-02:t1'), pg_temp.draft('R-02:t2'))),
  1, 'paczka z jednym nowym: jeden zapisany');
select is(public.record_alerts('[]'), 0, 'pusta paczka: zero');

select throws_ok($$ select public.record_alerts('{}') $$, '22023', null, 'paczka musi być tablicą');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('x1', p_end => '2026-11-07T09:15:00Z'))) $$,
  '22023', null, 'okres pusty odrzucony');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('x2', p_vehicle => 'b0000000-0000-0000-0000-00000000ffff'))) $$,
  '22023', null, 'nieznane auto odrzucone');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('x3', p_rule => 'R-2'))) $$,
  '22023', null, 'zły kod reguły odrzucony');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('x4', p_evidence => '[1]'))) $$,
  '22023', null, 'evidence musi być obiektem');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('x5', '[{"user_id": "e0000000-0000-0000-0000-00000000ffff", "basis": "x"}]'))) $$,
  '22023', null, 'osoba spoza profili odrzucona');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('x6'), pg_temp.draft('x7', p_start => 'jutro'))) $$,
  '22023', null, 'paczka z błędnym szkicem odrzucona w całości');

-- Bezpośredni zapis i czytanie spoza listy kolumn: odmowa.
select throws_ok($$ insert into public.alerts (rule_code, vehicle_id, period, explanation, dedupe_key)
                    values ('R-02', 'b0000000-0000-0000-0000-000000000001', '[2026-11-07 10:00+01, 2026-11-07 11:00+01)', 'x', 'y') $$,
  '42501', null, 'service_role nie wstawia alertów bezpośrednio');
select throws_ok($$ update public.alerts set status = 'closed' $$, '42501', null, 'service_role nie zmienia alertów bezpośrednio');
select throws_ok($$ select purpose from public.reservations $$, '42501', null, 'service_role nie czyta celu rezerwacji');
select throws_ok($$ select receipt_signature from public.fuel_transactions $$, '42501', null, 'service_role nie czyta podpisu z paragonu');
select throws_ok($$ select recorded_by from public.odometer_readings $$, '42501', null, 'service_role nie czyta autora odczytu');
select throws_ok($$ select email from public.profiles $$, '42501', null, 'service_role nie czyta profili');
select lives_ok($$
  select (select count(*) from (select id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, is_active from public.vehicles) v)
       + (select count(*) from (select vehicle_id, last4, is_active from public.fuel_cards) c)
       + (select count(*) from (select id, vehicle_id, user_id, period, status, period_set_at from public.reservations) r)
       + (select count(*) from (select id, reservation_id, checked_out_at, checked_in_at from public.vehicle_usages) u)
       + (select count(*) from (select id, vehicle_id, usage_id, read_at, km, source, voided_at from public.odometer_readings) o)
       + (select count(*) from (select id, vehicle_id, card_last4, occurred_at, station, liters, amount_pln from public.fuel_transactions) f)
       + (select count(*) from (select id, vehicle_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km from public.tesla_drives) d)
       + (select count(*) from (select id, vehicle_id, started_at, ended_at, energy_kwh, cost_pln, charger_type from public.tesla_charges) t)
       + (select count(*) from (select dedupe_key, status from public.alerts) a)
$$, 'service_role czyta kolumny potrzebne regułom');

-- Rola bazy service_role z tokenem innej roli (obrona w głąb): odmowa.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.record_alerts(jsonb_build_array(pg_temp.draft('k9'))) $$, '42501', null,
  'record_alerts wymaga tokenu roli service_role');
reset role;

select is((select count(*)::int from public.alerts), 3, 'w bazie 3 alerty');
select is((select count(*)::int from public.alert_people), 3, 'osoby powiązane zapisane');
select is((select basis from public.alert_people ap join public.alerts a on a.id = ap.alert_id
           where a.dedupe_key = 'R-02:t1' and ap.user_id = 'e0000000-0000-0000-0000-000000000002'),
  'następna rezerwacja auta po zdarzeniu', 'podstawa powiązania zapisana');
select is((select count(*)::int from public.audit_log l
            where l.table_name = 'alerts' and l.operation = 'INSERT' and l.actor_role = 'service_role'
              and l.row_id in (select id::text from public.alerts)),
  3, 'dziennik zmian: alerty wstawione przez service_role');

-- Zamknięty alert nie wraca przy ponownym uruchomieniu reguł.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select lives_ok($$ select public.close_alert((select id from public.alerts where dedupe_key = 'R-02:t2'), 'Sprawdzone z kierowcą: tankowanie przed wyjazdem.') $$,
  'admin zamyka alert z komentarzem');
reset role;
set local role service_role;
select pg_temp.as_service();
select is(public.record_alerts(jsonb_build_array(pg_temp.draft('R-02:t2'))), 0, 'zamknięty alert nie powstaje ponownie');
reset role;
select is((select status::text from public.alerts where dedupe_key = 'R-02:t2'), 'closed', 'alert pozostaje zamknięty');

-- RLS bez zmian: pracownik nie widzi alertów, nawet tych, w których jest osobą powiązaną.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.alerts), 0, 'pracownik nie widzi alertów');
reset role;

select * from finish();
rollback;
