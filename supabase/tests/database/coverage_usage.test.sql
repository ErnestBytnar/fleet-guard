-- Przypisanie zdarzenia do rezerwacji a rzeczywisty przedział użycia (SECURITY.md I3, D-032):
-- spóźniony zwrot nie wydłuża okresu, więc private.covering_reservation() łączy okres (±30 min) z przedziałem
-- wydanie–zwrot (auto niezwrócone: do teraz), najwyżej do początku następnej rezerwacji auta; okres nie pokrywa
-- zdarzeń, gdy auto jest wtedy wydane w innej rezerwacji (D-034). Gdy pasuje kilka rezerwacji, wygrywa ta, w której
-- auto faktycznie było wydane. period_set_at dalej musi być wcześniejsze niż zdarzenie.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(10);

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
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at) values
  ('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl', '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now()),
  ('e0000000-0000-0000-0000-000000000002', 'ewa@firma.pl', '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now());
insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('b0000000-0000-0000-0000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5),
  ('b0000000-0000-0000-0000-000000000002', 'RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0);

-- r1: Jan 02.11 08:00–12:00, zwrot 14:00 (spóźniony). r2: Ewa 02.11 13:00–15:00, nieodebrana (auto u Jana).
-- r3: Jan, Corolla 03.11 08:00–10:00, wydana i niezwrócona. r4: Ewa 04.11 08:00–10:00, okres ustawiony 04.11 11:30, zwrot 12:00.
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at) values
  ('d3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001',
   '[2026-11-02 08:00+01, 2026-11-02 12:00+01)', 'Klient', 'returned', '2026-11-01 12:00+01'),
  ('d3000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   '[2026-11-02 13:00+01, 2026-11-02 15:00+01)', 'Urząd', 'booked', '2026-11-01 12:00+01'),
  ('d3000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001',
   '[2026-11-03 08:00+01, 2026-11-03 10:00+01)', 'Klient', 'in_use', '2026-11-01 12:00+01'),
  ('d3000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000002',
   '[2026-11-04 08:00+01, 2026-11-04 10:00+01)', 'Klient', 'returned', '2026-11-04 11:30+01'),
  -- r5: Ewa, Corolla 04.11 08:00–10:00, zarezerwowana 01.11; auto nadal u Jana (r3), więc nieodebrana.
  ('d3000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000002',
   '[2026-11-04 08:00+01, 2026-11-04 10:00+01)', 'Urząd', 'booked', '2026-11-01 12:00+01');
insert into public.vehicle_usages (reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by) values
  ('d3000000-0000-0000-0000-000000000001', '2026-11-02 08:00+01', 'e0000000-0000-0000-0000-000000000001', '2026-11-02 14:00+01', 'e0000000-0000-0000-0000-000000000001'),
  ('d3000000-0000-0000-0000-000000000003', '2026-11-03 08:00+01', 'e0000000-0000-0000-0000-000000000001', null, null),
  ('d3000000-0000-0000-0000-000000000004', '2026-11-04 08:00+01', 'e0000000-0000-0000-0000-000000000002', '2026-11-04 12:00+01', 'e0000000-0000-0000-0000-000000000002');

select is(private.covering_reservation('b0000000-0000-0000-0000-000000000001', '2026-11-02 12:45+01'),
  'd3000000-0000-0000-0000-000000000001'::uuid, '12:45 po końcu okresu, auto jeszcze u Jana: rezerwacja Jana');
-- W-1 (D-034): przedział użycia Jana kończy się na początku rezerwacji Ewy (13:00), a okres Ewy nie pokrywa zdarzeń,
-- gdy auto jest wydane komuś innemu (Ewa nie mogła go odebrać, FG014). Zdarzenie w nakładaniu: bez przypisania.
select is(private.covering_reservation('b0000000-0000-0000-0000-000000000001', '2026-11-02 13:30+01'),
  null, '13:30 w okresie Ewy, ale auto u Jana (zwrot 14:00): ani Jan, ani Ewa (alert, zwrot po czasie: R-09)');
select is(private.covering_reservation('b0000000-0000-0000-0000-000000000001', '2026-11-02 14:20+01'),
  'd3000000-0000-0000-0000-000000000002'::uuid, '14:20 po zwrocie Jana, w okresie Ewy: rezerwacja Ewy');
select is(private.covering_reservation('b0000000-0000-0000-0000-000000000002', '2026-11-03 18:00+01'),
  'd3000000-0000-0000-0000-000000000003'::uuid, 'auto niezwrócone: zdarzenie 8 h po końcu okresu przypisane do rezerwacji w użyciu');
-- Przegląd F5–F6, W-1: przedział użycia pokrywa najwyżej do początku następnej (nieanulowanej) rezerwacji auta.
select is(private.covering_reservation('b0000000-0000-0000-0000-000000000002', '2026-11-04 07:40+01'),
  'd3000000-0000-0000-0000-000000000003'::uuid, 'w tolerancji przed okresem Ewy, auto u Jana: rezerwacja Jana, nie Ewy');
select is(private.covering_reservation('b0000000-0000-0000-0000-000000000002', '2026-11-04 07:59+01'),
  'd3000000-0000-0000-0000-000000000003'::uuid, 'auto niezwrócone: tuż przed początkiem następnej rezerwacji nadal Jan');
select is(private.covering_reservation('b0000000-0000-0000-0000-000000000002', '2026-11-04 09:00+01'),
  null, 'w okresie następnej rezerwacji, auto nadal u Jana: ani Jan, ani Ewa');
select is(private.covering_reservation('b0000000-0000-0000-0000-000000000002', '2026-11-04 12:00+01'),
  null, 'auto niezwrócone, po początku następnej rezerwacji i poza jej okresem: brak przypisania (alert)');
select is(private.covering_reservation('b0000000-0000-0000-0000-000000000001', '2026-11-04 11:00+01'),
  null, 'rezerwacja ustawiona po zdarzeniu nie pokrywa go także przez przedział użycia (D-032)');
select is(private.covering_reservation('b0000000-0000-0000-0000-000000000001', '2026-11-05 09:00+01'),
  null, 'bez rezerwacji i bez użycia: brak przypisania');

select * from finish();
rollback;
