-- D-060: retencja danych (pseudonimizacja). NIEODWRACALNA: na produkcji domyślnie wyłączona.
-- - ustawienia: jeden wiersz, enabled = false, months = 24 (13–120); zmienia admin funkcją z komentarzem; dziennik;
-- - pseudonimizacja danych starszych niż okres: transakcje (stacja „—”, podpis paragonu i rezerwacja usunięte),
--   przejazdy i ładowania Tesli (rezerwacja usunięta, czasy do początku dnia), odczyty (autor usunięty);
-- - kwoty, litry, km, auto i dzień zostają (sumy bez zmian); rezerwacji i dziennika nie ruszamy;
-- - wiersz wskazany przez otwarty alert albo alert w otwartej sprawie jest pomijany;
-- - podgląd (próba) bez zmian; zapis tylko przez cron (service_role) przy enabled = true;
-- - dane zadania (listopad 2026) nienaruszone przy „teraz” = 2027-01 i 24 miesiącach.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(34);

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
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');
update public.user_roles set role = 'accounting' where user_id = 'c0000000-0000-0000-0000-000000000001';

-- Dane z 2024: auto spalinowe i Tesla testowa, rezerwacja, wydanie, odczyty, transakcje, przejazd, ładowanie.
insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000006001', 'RZ 6001A', 'Auto retencji', 'ice', 50, 6.5);
insert into public.vehicles (id, plate, name, kind, energy_kwh_100km) values
  ('b0000000-0000-0000-0000-000000006002', 'RZ 6002E', 'Tesla retencji', 'ev', 15);
insert into public.reservations (id, vehicle_id, user_id, period, purpose, created_by) values
  ('d0000000-0000-0000-0000-000000006001', 'b0000000-0000-0000-0000-000000006001', 'e0000000-0000-0000-0000-000000000001',
   '[2024-03-04 08:00+01, 2024-03-04 16:00+01)', 'Stary wyjazd', 'e0000000-0000-0000-0000-000000000001'),
  ('d0000000-0000-0000-0000-000000006002', 'b0000000-0000-0000-0000-000000006002', 'e0000000-0000-0000-0000-000000000001',
   '[2024-03-05 08:00+01, 2024-03-05 16:00+01)', 'Stara Tesla', 'e0000000-0000-0000-0000-000000000001');
insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by) values
  ('f0000000-0000-0000-0000-000000006001', 'd0000000-0000-0000-0000-000000006001', '2024-03-04 08:05+01',
   'e0000000-0000-0000-0000-000000000001', '2024-03-04 15:50+01', 'e0000000-0000-0000-0000-000000000001');
insert into public.odometer_readings (id, vehicle_id, usage_id, read_at, km, source, recorded_by) values
  ('0d000000-0000-0000-0000-000000006001', 'b0000000-0000-0000-0000-000000006001', 'f0000000-0000-0000-0000-000000006001', '2024-03-04 08:05+01', 1000, 'manual', 'e0000000-0000-0000-0000-000000000001'),
  ('0d000000-0000-0000-0000-000000006002', 'b0000000-0000-0000-0000-000000006001', 'f0000000-0000-0000-0000-000000006001', '2024-03-04 15:50+01', 1120, 'manual', 'e0000000-0000-0000-0000-000000000001');
insert into public.fuel_transactions (id, vehicle_id, card_last4, occurred_at, station, liters, amount_pln, receipt_signature, reservation_id) values
  ('7f000000-0000-0000-0000-000000006001', 'b0000000-0000-0000-0000-000000006001', '1234', '2024-03-04 10:00+01', 'Orlen Rzeszów, ul. Długa 5', 30, 190.50, 'PAR/2024/001', 'd0000000-0000-0000-0000-000000006001'),
  ('7f000000-0000-0000-0000-000000006002', 'b0000000-0000-0000-0000-000000006001', '1234', '2024-03-06 10:00+01', 'Shell Tarnów', 20, 120.00, 'PAR/2024/002', null),
  ('7f000000-0000-0000-0000-000000006003', 'b0000000-0000-0000-0000-000000006001', '1234', '2024-03-07 10:00+01', 'BP Dębica', 10, 60.00, 'PAR/2024/003', null);
insert into public.tesla_drives (id, vehicle_id, external_id, started_at, ended_at, distance_km, reservation_id) values
  ('7d000000-0000-0000-0000-000000006001', 'b0000000-0000-0000-0000-000000006002', 'ret-drive-1', '2024-03-05 09:13+01', '2024-03-05 10:41+01', 80, 'd0000000-0000-0000-0000-000000006002');
insert into public.tesla_charges (id, vehicle_id, external_id, started_at, ended_at, energy_kwh, cost_pln, charger_type, reservation_id) values
  ('7c000000-0000-0000-0000-000000006001', 'b0000000-0000-0000-0000-000000006002', 'ret-charge-1', '2024-03-05 12:07+01', '2024-03-05 12:49+01', 30, 45, 'supercharger', 'd0000000-0000-0000-0000-000000006002');

-- Blokady: transakcja 2 w dowodach otwartego alertu; transakcja 3 w zamkniętym alercie, który jest w otwartej sprawie.
insert into public.alerts (id, rule_code, vehicle_id, period, explanation, evidence, dedupe_key) values
  ('a1000000-0000-0000-0000-000000006001', 'R-02', 'b0000000-0000-0000-0000-000000006001', '[2024-03-06 10:00+01, 2024-03-06 10:01+01)', 'A.',
   '{"transaction_ids": ["7f000000-0000-0000-0000-000000006002"]}', 'd060-1'),
  ('a1000000-0000-0000-0000-000000006002', 'R-02', 'b0000000-0000-0000-0000-000000006001', '[2024-03-07 10:00+01, 2024-03-07 10:01+01)', 'B.',
   '{"transaction_ids": ["7f000000-0000-0000-0000-000000006003"]}', 'd060-2');
update public.alerts set status = 'closed', closed_at = now(), closed_by = 'a0000000-0000-0000-0000-000000000001', close_comment = 'Zamknięte dawno temu.'
 where id = 'a1000000-0000-0000-0000-000000006002';
insert into public.cases (id, title, created_by) values ('5a000000-0000-0000-0000-000000006001', 'Sprawa otwarta', 'a0000000-0000-0000-0000-000000000001');
insert into public.case_alerts (case_id, alert_id, added_by) values ('5a000000-0000-0000-0000-000000006001', 'a1000000-0000-0000-0000-000000006002', 'a0000000-0000-0000-0000-000000000001');

create temp table sums_before as
  select (select sum(amount_pln) from public.fuel_transactions) as pln, (select sum(liters) from public.fuel_transactions) as l,
         (select sum(distance_km) from public.tesla_drives) as km, (select count(*) from public.reservations) as res,
         (select md5(string_agg(t::text, ',' order by t.id)) from public.fuel_transactions t where occurred_at >= '2026-01-01') as recent;

select has_table('public', 'retention_settings', 'ustawienia retencji');
select has_function('public', 'retention_preview', 'podgląd retencji');
select is((select enabled::text || ' ' || months from public.retention_settings), 'false 24', 'domyślnie wyłączona, 24 miesiące');

-- Ustawienia: tylko admin, z komentarzem, 13–120 miesięcy.
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.set_retention(false, 24, 'Pracownik zmienia ustawienia.') $$, '42501', null, 'pracownik nie zmienia ustawień');
select throws_ok($$ select public.retention_preview() $$, '42501', null, 'pracownik bez podglądu');
select is((select count(*)::int from public.retention_settings), 0, 'pracownik nie czyta ustawień');
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.retention_settings), 0, 'księgowość nie czyta ustawień');
select throws_ok($$ select public.retention_preview() $$, '42501', null, 'księgowość bez podglądu');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select throws_ok($$ select public.set_retention(false, 12, 'Za krótki okres retencji.') $$, '22023', null, 'najmniej 13 miesięcy');
select throws_ok($$ select public.set_retention(false, 24, 'krótko') $$, '22023', null, 'komentarz od 10 znaków');
select throws_ok($$ update public.retention_settings set enabled = true $$, '42501', null, 'bez bezpośredniej zmiany');
select throws_ok($$ select public.run_retention() $$, '42501', null, 'admin nie uruchamia zapisu (tylko cron)');

-- Podgląd: liczby bez zmian.
select ok((select (public.retention_preview() -> 'tables' -> 'fuel_transactions' ->> 'rows')::int >= 1), 'podgląd: transakcje do pseudonimizacji');
select ok((select (public.retention_preview() ->> 'blocked')::int >= 2), 'podgląd: wiersze zablokowane (otwarty alert, otwarta sprawa)');
select is((select station from public.fuel_transactions where id = '7f000000-0000-0000-0000-000000006001'), 'Orlen Rzeszów, ul. Długa 5', 'podgląd niczego nie zmienia');
reset role;

-- Dane zadania przy „teraz” = 2027-01-15 i 24 miesiącach: nic do zrobienia poza danymi z 2024.
select is((select (private.apply_retention(true, '2027-01-15 12:00+01', 24) -> 'tables' -> 'fuel_transactions' ->> 'rows')::int), 1,
  'teraz = 2027-01, 24 mies.: tylko transakcja z 2024 bez blokady');

-- Zapis przez cron: wyłączona = nic; włączona = pseudonimizacja.
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is((select public.run_retention() ->> 'enabled'), 'false', 'cron przy wyłączonej retencji: bez zmian');
reset role;
select is((select station from public.fuel_transactions where id = '7f000000-0000-0000-0000-000000006001'), 'Orlen Rzeszów, ul. Długa 5', 'wyłączona: dane bez zmian');
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
select lives_ok($$ select public.set_retention(true, 24, 'Włączenie retencji w teście pgTAP.') $$, 'admin włącza z komentarzem');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is((select public.run_retention() ->> 'enabled'), 'true', 'cron przy włączonej retencji: zapis');
reset role;

select is((select station || '|' || coalesce(receipt_signature, '∅') || '|' || coalesce(reservation_id::text, '∅') from public.fuel_transactions
            where id = '7f000000-0000-0000-0000-000000006001'), '—|∅|∅', 'transakcja: stacja, paragon i rezerwacja usunięte');
select is((select amount_pln::text || ' ' || liters::text from public.fuel_transactions where id = '7f000000-0000-0000-0000-000000006001'),
  '190.50 30.00', 'transakcja: kwota i litry zostają');
select is((select station from public.fuel_transactions where id = '7f000000-0000-0000-0000-000000006002'), 'Shell Tarnów', 'otwarty alert: transakcja pominięta');
select is((select station from public.fuel_transactions where id = '7f000000-0000-0000-0000-000000006003'), 'BP Dębica', 'otwarta sprawa: transakcja pominięta');
select is((select coalesce(reservation_id::text, '∅') || ' ' || to_char(started_at at time zone 'Europe/Warsaw', 'HH24:MI') || ' ' ||
                  to_char(ended_at at time zone 'Europe/Warsaw', 'HH24:MI') || ' ' || distance_km from public.tesla_drives
            where id = '7d000000-0000-0000-0000-000000006001'), '∅ 00:00 00:00 80.0', 'przejazd: bez rezerwacji, czas do dnia, km zostają');
select is((select coalesce(reservation_id::text, '∅') || ' ' || to_char(started_at at time zone 'Europe/Warsaw', 'YYYY-MM-DD HH24:MI') from public.tesla_charges
            where id = '7c000000-0000-0000-0000-000000006001'), '∅ 2024-03-05 00:00', 'ładowanie: bez rezerwacji, dzień zostaje');
select is((select count(*)::int from public.odometer_readings where usage_id = 'f0000000-0000-0000-0000-000000006001' and recorded_by is null), 2,
  'odczyty: autor usunięty');
select ok((select b.pln = (select sum(amount_pln) from public.fuel_transactions) and b.l = (select sum(liters) from public.fuel_transactions)
                  and b.km = (select sum(distance_km) from public.tesla_drives) and b.res = (select count(*) from public.reservations)
             from sums_before b), 'sumy kwot, litrów i km oraz rezerwacje bez zmian');
select ok((select b.recent = (select md5(string_agg(t::text, ',' order by t.id)) from public.fuel_transactions t where occurred_at >= '2026-01-01')
             from sums_before b), 'dane zadania (2026) nienaruszone');
select is((select count(*)::int from public.retention_runs), 1, 'przebieg zapisany w rejestrze');
select is((select count(*)::int from public.audit_log where table_name = 'fuel_transactions' and row_id = '7f000000-0000-0000-0000-000000006001' and operation = 'UPDATE'
            and (old_data::text like '%Orlen%' or old_data::text like '%PAR/2024%' or new_data::text like '%Orlen%')
            and occurred_at = now()), 0, 'dziennik: retencja nie kopiuje starych wartości (stacja, paragon)');
select is((select string_agg(k, ',' order by k) from public.audit_log l, jsonb_object_keys(l.new_data) k
            where l.table_name = 'fuel_transactions' and l.row_id = '7f000000-0000-0000-0000-000000006001' and l.operation = 'UPDATE' and l.occurred_at = now()),
  'receipt_signature,reservation_id,station', 'dziennik: zapisane nazwy zmienionych kolumn');
set local role authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.retention_runs), 0, 'pracownik nie czyta przebiegów');
reset role;
select throws_ok($$ select set_config('fleet_guard.retention', '1', true); update public.odometer_readings set km = 1 where id = '0d000000-0000-0000-0000-000000006001' $$,
  'FG024', null, 'wyjątek retencji pozwala tylko usunąć autora odczytu');

select * from finish();
rollback;
