-- Ożywienie danych demo (D-062): listopad–grudzień 2026 i rezerwacje do 21.01.2027. Uruchamiane ręcznie w panelu
-- Supabase (SQL Editor, rola postgres), po supabase/prod-vehicles.sql, prod-demo-data.sql i prod-demo-history.sql.
-- Nie jest migracją ani seedem. Usunięcie: supabase/prod-demo-live-remove.sql. Procedura: docs/RUNBOOK.md.
--
-- Co dodaje:
--   - 4 fikcyjne osoby @przyklad.invalid (bez logowania, jak w prod-demo-data.sql); jeżdżą też osoby z tamtych skryptów;
--   - 15 celów rezerwacji i ceny benzyny od dnia (średnie krajowe Pb95: IX 8,00, X 6,80–6,37, XI 6,10–5,85, XII 5,84–5,80);
--   - Corolla i Fabia: 2.11–23.12, Octavia i Tesla: 1–23.12 (ich listopad to dane zadania, bez zmian): wydania,
--     zwroty, licznik, tankowania kartą, przejazdy i ładowania Tesli; także ładowania Tesli za IX–X;
--   - 14 przyszłych rezerwacji (29.12–21.01) i 4 anulowane.
-- Co poprawia (tylko wartości wymyślone przez skrypty demo; wartości zmienione przez admina zostają):
--   - auta [Z]: Corolla 1.5 Sedan (50 l; 6,0 l/100 km WLTP, bez zmian liczb), Fabia 1.0 TSI (bak 40 zamiast 45 l,
--     5,6 zamiast 5,8 l/100 km WLTP);
--   - historia IX–X (d3…, d6…): cel zgodny z przejechanymi km, stacja zgodna z celem, kwota po cenie z tamtych dni,
--     podpis na paragonie jak w danych zadania („Imię N.”).
--
-- Alerty: po „Uruchom reguły” dochodzą dokładnie 4 (R-04, R-08, R-09, R-10), każdy z niewinnym wyjaśnieniem.
--
-- Prawdziwe dane mają pierwszeństwo. Przejazdy auta sprzed jego ostatniego prawdziwego zdarzenia (odczyt, wydanie,
-- transakcja, przejazd) są pomijane, bo licznik nie miałby jak się zgodzić; rezerwacja nachodząca na prawdziwą też.
-- Tabela na końcu pokazuje, ile pominięto. Ponowne uruchomienie nic nie zmienia (kończy na tabeli kontrolnej).
--
-- Identyfikatory: „eK000000-0000-4000-8000-…” (K: 1 cele, 2 osoby, 3 rezerwacje, 4 wydania, 5 odczyty, 6 transakcje,
-- 7 przejazdy, 8 ładowania, 9 ceny), rozłączne z seedem, pozostałymi skryptami demo i losowymi id produkcji.

begin;

create or replace function pg_temp.lid(p_kind int, p_n int) returns uuid language sql immutable as $$
  select ('e' || p_kind::text || '000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$$;
create or replace function pg_temp.rnd(p_text text, p_k int) returns int language sql immutable as $$
  select get_byte(decode(md5(p_text), 'hex'), p_k)
$$;
-- Wiersz dowolnego skryptu demo (seed i dane zadania: 30000000-…, historia: d3000000-…, ten skrypt: e3000000-…).
create or replace function pg_temp.is_demo(p_id uuid) returns boolean language sql immutable as $$
  select p_id::text ~ '^([3-8]|[de][3-8])0+-0000-4000-8000-'
$$;

-- Pierwsze uruchomienie? Przy ponownym skrypt niczego nie zapisuje.
create temp table live_run on commit drop as
select not exists (select 1 from public.reservations where id::text like 'e3000000-0000-4000-8000-%') as active;

create temp table live_people (n int, id uuid, email text, full_name text) on commit drop;
insert into live_people values
  (1, pg_temp.lid(2, 1), 'monika.p@przyklad.invalid',    'Monika P. (demo)'),
  (2, pg_temp.lid(2, 2), 'krzysztof.g@przyklad.invalid', 'Krzysztof G. (demo)'),
  (3, pg_temp.lid(2, 3), 'natalia.s@przyklad.invalid',   'Natalia S. (demo)'),
  (4, pg_temp.lid(2, 4), 'lukasz.c@przyklad.invalid',    'Łukasz C. (demo)');

-- Kod osoby w arkuszu: N = nowa (ten skrypt), H = z historii IX–X, T = z danych zadania.
create temp table live_drivers on commit drop as
select 'N' || n as code, id from live_people
union all select 'H' || n, ('d2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 6) n
union all select 'T' || n, ('20000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 4) n;

-- Auta i ostatnie PRAWDZIWE zdarzenie auta od listopada (nie z żadnego skryptu demo): przejazdy demo tylko po nim.
create temp table live_vehicles on commit drop as
select v.id, v.plate, v.kind, v.is_active,
       coalesce(greatest(
         (select max(o.read_at) from public.odometer_readings o
           where o.vehicle_id = v.id and o.voided_at is null and not pg_temp.is_demo(o.id)),
         (select max(coalesce(u.checked_in_at, 'infinity')) from public.vehicle_usages u join public.reservations r on r.id = u.reservation_id
           where r.vehicle_id = v.id and not pg_temp.is_demo(u.id)),
         (select max(t.occurred_at) from public.fuel_transactions t where t.vehicle_id = v.id and not pg_temp.is_demo(t.id)),
         (select max(d.ended_at) from public.tesla_drives d where d.vehicle_id = v.id and not pg_temp.is_demo(d.id)),
         (select max(c.ended_at) from public.tesla_charges c where c.vehicle_id = v.id and not pg_temp.is_demo(c.id))
       ), '-infinity') as real_until,
       -- Licznik przed pierwszym przejazdem: najwyższy zapisany (historia, zadanie albo prawdziwy).
       greatest(
         (select max(o.km) from public.odometer_readings o where o.vehicle_id = v.id and o.voided_at is null),
         (select max(d.odometer_end_km) from public.tesla_drives d where d.vehicle_id = v.id)) as start_km
  from public.vehicles v where v.plate in ('RZ 1234A', 'RZ 2345B', 'RZ 3456C', 'RZ 7777E');

-- Arkusz: czas lokalny (Europe/Warsaw). t_out/t_in: wydanie i zwrot; gap: km bez zapisu przed wydaniem.
-- state: returned | booked (wyjazd bez kliknięcia „Odbierz”, R-10) | future | cancelled.
create temp table live_plan (n int, plate text, who text, t_from timestamp, t_to timestamp, t_out timestamp, t_in timestamp,
                             gap numeric, km numeric, purpose text, state text, t_created timestamp) on commit drop;
insert into live_plan values
  (1, 'RZ 2345B', 'N3', '2026-11-02 09:00', '2026-11-02 14:00', '2026-11-02 09:00', '2026-11-02 13:06', 0, 129, 'Klient w Mielcu', 'returned', '2026-10-30 10:03'),
  (2, 'RZ 3456C', 'H2', '2026-11-02 09:30', '2026-11-02 13:30', '2026-11-02 09:28', '2026-11-02 12:58', 0, 28, 'Klient w Rzeszowie', 'returned', '2026-10-30 08:24'),
  (3, 'RZ 3456C', 'H3', '2026-11-03 08:30', '2026-11-03 14:30', '2026-11-03 08:35', '2026-11-03 13:50', 0, 182, 'Klient w Tarnowie', 'returned', '2026-11-02 10:48'),
  (4, 'RZ 3456C', 'H1', '2026-11-04 07:00', '2026-11-04 12:00', '2026-11-04 06:55', '2026-11-04 11:29', 0, 172, 'Klient w Tarnowie', 'returned', '2026-11-02 10:27'),
  (5, 'RZ 2345B', 'N1', '2026-11-05 08:00', '2026-11-05 14:00', '2026-11-05 08:09', '2026-11-05 13:31', 0, 201, 'Oddział firmy', 'returned', '2026-11-03 14:03'),
  (6, 'RZ 2345B', 'H4', '2026-11-06 07:00', '2026-11-06 11:00', '2026-11-06 06:58', '2026-11-06 10:19', 0, 185, 'Klient w Przemyślu', 'returned', '2026-11-03 12:08'),
  (7, 'RZ 2345B', 'H6', '2026-11-06 14:00', '2026-11-06 17:00', '2026-11-06 14:04', '2026-11-06 16:30', 0, 28, 'Klient w Rzeszowie', 'returned', '2026-11-03 09:18'),
  (8, 'RZ 3456C', 'N4', '2026-11-09 10:30', '2026-11-09 15:00', '2026-11-09 10:38', '2026-11-09 14:29', 0, 175, 'Klient w Tarnowie', 'returned', '2026-11-06 11:33'),
  (9, 'RZ 3456C', 'H1', '2026-11-10 09:30', '2026-11-10 13:30', '2026-11-10 09:39', '2026-11-10 12:45', 0, 133, 'Klient w Mielcu', 'returned', '2026-11-06 09:19'),
  (10, 'RZ 3456C', 'H1', '2026-11-16 08:00', '2026-11-16 11:00', '2026-11-16 07:58', '2026-11-16 10:32', 0, 31, 'Lotnisko w Jasionce', 'returned', '2026-11-13 10:56'),
  (11, 'RZ 2345B', 'H4', '2026-11-16 10:00', '2026-11-16 13:00', '2026-11-16 10:05', '2026-11-16 12:12', 0, 19, 'Urząd w Rzeszowie', 'returned', '2026-11-10 14:11'),
  (12, 'RZ 3456C', 'H1', '2026-11-17 09:00', '2026-11-17 11:30', '2026-11-17 08:57', '2026-11-17 11:04', 0, 29, 'Lotnisko w Jasionce', 'returned', '2026-11-13 13:04'),
  (13, 'RZ 3456C', 'N1', '2026-11-17 14:00', '2026-11-17 18:30', '2026-11-17 13:54', '2026-11-17 17:53', 0, 39, 'Klient w Łańcucie', 'returned', '2026-11-16 11:49'),
  (14, 'RZ 2345B', 'H4', '2026-11-18 09:00', '2026-11-18 12:30', '2026-11-18 08:58', '2026-11-18 12:02', 0, 28, 'Klient w Rzeszowie', 'returned', '2026-11-16 08:07'),
  (15, 'RZ 3456C', 'N1', '2026-11-18 09:00', '2026-11-18 13:00', '2026-11-18 09:02', '2026-11-18 12:16', 0, 66, 'Klient w Kolbuszowej', 'returned', '2026-11-16 12:22'),
  (16, 'RZ 3456C', 'N1', '2026-11-19 07:00', '2026-11-19 10:00', '2026-11-19 07:02', '2026-11-19 09:23', 0, 38, 'Klient w Łańcucie', 'returned', '2026-11-16 15:46'),
  (17, 'RZ 2345B', 'H4', '2026-11-19 08:00', '2026-11-19 11:00', '2026-11-19 08:05', '2026-11-19 10:24', 0, 26, 'Klient w Rzeszowie', 'returned', '2026-11-18 10:04'),
  (18, 'RZ 2345B', 'N3', '2026-11-19 14:30', '2026-11-19 17:00', '2026-11-19 14:33', '2026-11-19 16:37', 0, 38, 'Klient w Łańcucie', 'returned', '2026-11-17 13:14'),
  (19, 'RZ 2345B', 'N3', '2026-11-20 08:00', '2026-11-20 11:30', '2026-11-20 08:03', '2026-11-20 10:51', 0, 108, 'Klient w Dębicy', 'returned', '2026-11-13 15:22'),
  (20, 'RZ 2345B', 'N4', '2026-11-20 14:30', '2026-11-20 18:00', '2026-11-20 14:28', '2026-11-20 17:10', 0, 21, 'Urząd w Rzeszowie', 'returned', '2026-11-19 12:08'),
  (21, 'RZ 3456C', 'N4', '2026-11-23 09:30', '2026-11-23 12:30', '2026-11-23 09:33', '2026-11-23 11:56', 0, 26, 'Klient w Rzeszowie', 'returned', '2026-11-20 15:44'),
  (22, 'RZ 2345B', 'H2', '2026-11-24 07:00', '2026-11-25 18:00', '2026-11-24 07:04', '2026-11-25 17:21', 0, 618, 'Targi w Warszawie', 'returned', '2026-11-23 09:37'),
  (23, 'RZ 3456C', 'H6', '2026-11-24 09:30', '2026-11-24 14:30', '2026-11-24 09:39', '2026-11-24 14:14', 0, 179, 'Klient w Tarnowie', 'returned', '2026-11-23 09:03'),
  (24, 'RZ 3456C', 'H6', '2026-11-25 08:00', '2026-11-25 12:00', '2026-11-25 08:04', '2026-11-25 11:42', 0, 28, 'Lotnisko w Jasionce', 'returned', '2026-11-20 14:12'),
  (25, 'RZ 3456C', 'N3', '2026-11-26 08:00', '2026-11-26 12:30', '2026-11-26 08:07', '2026-11-26 14:18', 0, 169, 'Klient w Sanoku', 'returned', '2026-11-25 11:41'),
  (26, 'RZ 2345B', 'H3', '2026-11-26 09:00', '2026-11-26 12:00', '2026-11-26 09:06', '2026-11-26 11:28', 0, 28, 'Lotnisko w Jasionce', 'returned', '2026-11-20 14:07'),
  (27, 'RZ 2345B', 'N2', '2026-11-26 14:00', '2026-11-26 16:30', '2026-11-26 14:12', '2026-11-26 16:20', 0, 29, 'Klient w Rzeszowie', 'returned', '2026-11-25 09:38'),
  (28, 'RZ 2345B', 'N1', '2026-11-27 07:00', '2026-11-27 10:00', '2026-11-27 07:11', '2026-11-27 09:59', 0, 132, 'Klient w Krośnie', 'returned', '2026-11-26 09:35'),
  (29, 'RZ 3456C', 'N2', '2026-11-27 08:30', '2026-11-27 14:30', '2026-11-27 08:25', '2026-11-27 13:55', 0, 201, 'Oddział firmy', 'returned', '2026-11-26 14:31'),
  (30, 'RZ 2345B', 'H2', '2026-11-30 10:00', '2026-11-30 16:00', '2026-11-30 09:59', '2026-11-30 15:23', 0, 194, 'Oddział firmy', 'returned', '2026-11-27 12:17'),
  (31, 'RZ 1234A', 'T3', '2026-12-01 08:00', '2026-12-01 12:00', '2026-12-01 08:05', '2026-12-01 11:39', 0, 112, 'Klient w Dębicy', 'returned', '2026-11-30 11:54'),
  (32, 'RZ 2345B', 'H3', '2026-12-01 08:00', '2026-12-01 12:00', '2026-12-01 08:00', '2026-12-01 11:02', 0, 125, 'Klient w Mielcu', 'returned', '2026-11-27 13:18'),
  (33, 'RZ 7777E', 'N2', '2026-12-02 07:00', '2026-12-02 11:00', '2026-12-02 07:03', '2026-12-02 10:27', 0, 28, 'Klient w Rzeszowie', 'returned', '2026-12-01 13:09'),
  (34, 'RZ 1234A', 'T1', '2026-12-02 08:30', '2026-12-02 12:30', '2026-12-02 08:26', '2026-12-02 11:58', 0, 29, 'Klient w Rzeszowie', 'returned', '2026-11-27 14:51'),
  (35, 'RZ 2345B', 'T2', '2026-12-02 08:30', '2026-12-02 11:00', '2026-12-02 08:25', '2026-12-02 10:30', 0, 69, 'Klient w Kolbuszowej', 'returned', '2026-11-27 10:36'),
  (36, 'RZ 7777E', 'H6', '2026-12-02 14:30', '2026-12-02 17:30', '2026-12-02 14:30', '2026-12-02 16:54', 0, 41, 'Klient w Łańcucie', 'returned', '2026-11-30 10:22'),
  (37, 'RZ 1234A', 'H2', '2026-12-03 09:00', '2026-12-03 16:00', '2026-12-03 09:03', '2026-12-03 15:23', 0, 336, 'Klient w Krakowie', 'returned', '2026-11-27 11:03'),
  (38, 'RZ 2345B', 'H5', '2026-12-04 07:00', '2026-12-04 12:00', '2026-12-04 06:57', '2026-12-04 11:27', 0, 170, 'Klient w Tarnowie', 'returned', '2026-12-03 09:11'),
  (39, 'RZ 3456C', 'H4', '2026-12-07 07:00', '2026-12-07 11:00', '2026-12-07 07:09', '2026-12-07 10:47', 0, 27, 'Klient w Rzeszowie', 'returned', '2026-12-04 13:09'),
  (40, 'RZ 2345B', 'N1', '2026-12-07 08:00', '2026-12-07 12:00', '2026-12-07 08:13', '2026-12-07 11:34', 14, 128, 'Klient w Mielcu', 'returned', '2026-12-04 09:16'),
  (41, 'RZ 7777E', 'T2', '2026-12-07 08:00', '2026-12-07 11:00', '2026-12-07 08:07', '2026-12-07 10:34', 0, 69, 'Klient w Kolbuszowej', 'returned', '2026-12-02 14:56'),
  (42, 'RZ 1234A', 'H2', '2026-12-07 09:00', '2026-12-07 12:00', '2026-12-07 08:56', '2026-12-07 11:33', 0, 68, 'Klient w Kolbuszowej', 'returned', '2026-12-04 13:50'),
  (43, 'RZ 7777E', 'H5', '2026-12-07 14:00', '2026-12-07 16:30', '2026-12-07 14:13', '2026-12-07 15:59', 0, 20, 'Urząd w Rzeszowie', 'returned', '2026-12-04 14:07'),
  (44, 'RZ 1234A', 'N2', '2026-12-07 14:30', '2026-12-07 17:00', '2026-12-07 14:35', '2026-12-07 16:09', 0, 28, 'Klient w Rzeszowie', 'returned', '2026-12-02 13:39'),
  (45, 'RZ 7777E', 'H3', '2026-12-08 07:00', '2026-12-09 17:00', '2026-12-08 06:56', '2026-12-09 16:12', 0, 338, 'Szkolenie w Krakowie', 'returned', '2026-12-04 09:54'),
  (46, 'RZ 1234A', 'T2', '2026-12-08 08:00', '2026-12-08 12:00', '2026-12-08 08:00', '2026-12-08 11:32', 0, 156, 'Klient w Sanoku', 'returned', '2026-12-07 10:45'),
  (47, 'RZ 2345B', 'N4', '2026-12-09 08:30', '2026-12-09 13:00', '2026-12-09 08:39', '2026-12-09 12:13', 0, 97, 'Klient w Leżajsku', 'returned', '2026-12-07 09:15'),
  (48, 'RZ 7777E', 'H3', '2026-12-10 08:00', '2026-12-10 12:30', '2026-12-10 08:06', '2026-12-10 12:04', 0, 181, 'Klient w Tarnowie', 'returned', '2026-12-09 13:10'),
  (49, 'RZ 2345B', 'H4', '2026-12-10 08:30', '2026-12-10 13:00', '2026-12-10 08:41', '2026-12-10 12:17', 0, 126, 'Klient w Krośnie', 'returned', '2026-12-09 13:21'),
  (50, 'RZ 3456C', 'H2', '2026-12-10 09:00', '2026-12-10 12:30', '2026-12-10 09:00', '2026-12-10 11:40', 0, 119, 'Klient w Jarosławiu', 'returned', '2026-12-07 11:07'),
  (51, 'RZ 1234A', 'H4', '2026-12-11 08:30', '2026-12-11 14:30', '2026-12-11 08:37', '2026-12-11 13:41', 0, 183, 'Klient w Tarnowie', 'returned', '2026-12-10 15:34'),
  (52, 'RZ 2345B', 'T1', '2026-12-11 09:00', '2026-12-11 12:00', '2026-12-11 09:10', '2026-12-11 11:27', 0, 27, 'Klient w Rzeszowie', 'returned', '2026-12-10 11:12'),
  (53, 'RZ 2345B', 'H3', '2026-12-11 14:30', '2026-12-11 18:00', '2026-12-11 14:24', '2026-12-11 17:19', 0, 19, 'Urząd w Rzeszowie', 'returned', '2026-12-10 14:43'),
  (54, 'RZ 2345B', 'H6', '2026-12-14 07:00', '2026-12-14 11:00', '2026-12-14 06:59', '2026-12-14 10:16', 0, 128, 'Klient w Mielcu', 'returned', '2026-12-11 09:15'),
  (55, 'RZ 3456C', 'H3', '2026-12-14 08:00', '2026-12-14 11:00', '2026-12-14 08:07', '2026-12-14 10:36', 0, 40, 'Klient w Łańcucie', 'returned', '2026-12-11 14:28'),
  (56, 'RZ 7777E', 'H5', '2026-12-14 09:30', '2026-12-14 14:00', '2026-12-14 09:31', '2026-12-14 13:26', 0, 68, 'Klient w Kolbuszowej', 'returned', '2026-12-11 09:36'),
  (57, 'RZ 1234A', 'N3', '2026-12-15 10:00', '2026-12-15 14:30', '2026-12-15 10:03', '2026-12-15 13:49', 0, 99, 'Klient w Leżajsku', 'returned', '2026-12-14 13:47'),
  (58, 'RZ 2345B', 'H6', '2026-12-16 07:00', '2026-12-16 12:30', '2026-12-16 07:11', '2026-12-16 11:55', 0, 161, 'Klient w Sanoku', 'returned', '2026-12-15 11:49'),
  (59, 'RZ 3456C', 'N4', '2026-12-16 09:00', '2026-12-16 12:30', '2026-12-16 09:01', '2026-12-16 11:54', 0, 97, 'Klient w Leżajsku', 'returned', '2026-12-14 11:11'),
  (60, 'RZ 7777E', 'H5', '2026-12-16 09:00', '2026-12-16 13:00', '2026-12-16 09:08', '2026-12-16 12:30', 0, 117, 'Klient w Jarosławiu', 'booked', '2026-12-15 09:31'),
  (61, 'RZ 7777E', 'H6', '2026-12-17 07:30', '2026-12-17 11:00', '2026-12-17 07:41', '2026-12-17 10:23', 0, 68, 'Klient w Kolbuszowej', 'returned', '2026-12-11 11:42'),
  (62, 'RZ 3456C', 'H3', '2026-12-17 08:30', '2026-12-17 12:30', '2026-12-17 08:33', '2026-12-17 11:46', 0, 39, 'Klient w Łańcucie', 'returned', '2026-12-16 13:57'),
  (63, 'RZ 2345B', 'T4', '2026-12-17 09:00', '2026-12-17 12:00', '2026-12-17 09:09', '2026-12-17 11:24', 0, 40, 'Klient w Łańcucie', 'returned', '2026-12-14 09:34'),
  (64, 'RZ 2345B', 'N4', '2026-12-17 14:00', '2026-12-17 17:30', '2026-12-17 14:03', '2026-12-17 17:07', 0, 26, 'Klient w Rzeszowie', 'returned', '2026-12-16 10:11'),
  (65, 'RZ 7777E', 'H4', '2026-12-17 14:00', '2026-12-17 16:00', '2026-12-17 14:01', '2026-12-17 15:23', 0, 20, 'Urząd w Rzeszowie', 'returned', '2026-12-14 14:04'),
  (66, 'RZ 1234A', 'T1', '2026-12-18 09:30', '2026-12-18 13:00', '2026-12-18 09:35', '2026-12-18 12:33', 0, 27, 'Klient w Rzeszowie', 'returned', '2026-12-11 15:39'),
  (67, 'RZ 7777E', 'N3', '2026-12-18 09:30', '2026-12-18 12:30', '2026-12-18 09:25', '2026-12-18 11:43', 0, 64, 'Klient w Kolbuszowej', 'returned', '2026-12-11 11:04'),
  (68, 'RZ 7777E', 'N3', '2026-12-21 09:30', '2026-12-21 14:30', '2026-12-21 09:25', '2026-12-21 13:50', 0, 116, 'Klient w Jarosławiu', 'returned', '2026-12-18 08:50'),
  (69, 'RZ 2345B', 'N1', '2026-12-21 10:00', '2026-12-21 14:00', '2026-12-21 09:59', '2026-12-21 13:29', 0, 201, 'Oddział firmy', 'returned', '2026-12-18 15:48'),
  (70, 'RZ 2345B', 'N3', '2026-12-22 08:00', '2026-12-22 12:00', '2026-12-22 08:03', '2026-12-22 11:22', 0, 38, 'Klient w Łańcucie', 'returned', '2026-12-21 15:18'),
  (71, 'RZ 3456C', 'H1', '2026-12-22 08:00', '2026-12-22 11:30', '2026-12-22 08:10', '2026-12-22 11:17', 0, 111, 'Klient w Dębicy', 'returned', '2026-12-18 15:21'),
  (72, 'RZ 7777E', 'T1', '2026-12-22 08:00', '2026-12-22 10:30', '2026-12-22 08:01', '2026-12-22 10:05', 0, 21, 'Urząd w Rzeszowie', 'returned', '2026-12-21 08:29'),
  (73, 'RZ 1234A', 'T4', '2026-12-22 09:00', '2026-12-22 14:00', '2026-12-22 08:55', '2026-12-22 13:26', 0, 197, 'Oddział firmy', 'returned', '2026-12-21 09:56'),
  (74, 'RZ 3456C', 'T3', '2026-12-22 14:00', '2026-12-22 18:00', '2026-12-22 14:05', '2026-12-22 17:34', 0, 29, 'Klient w Rzeszowie', 'returned', '2026-12-21 14:23'),
  (75, 'RZ 2345B', 'T2', '2026-12-22 14:30', '2026-12-22 17:30', '2026-12-22 14:42', '2026-12-22 17:03', 0, 26, 'Klient w Rzeszowie', 'returned', '2026-12-21 12:23'),
  (76, 'RZ 1234A', 'T3', '2026-12-23 08:00', '2026-12-23 12:00', '2026-12-23 08:07', '2026-12-23 11:42', 0, 198, 'Oddział firmy', 'returned', '2026-12-18 09:33'),
  (77, 'RZ 2345B', 'T2', '2026-12-23 08:30', '2026-12-23 14:00', '2026-12-23 08:41', '2026-12-23 13:28', 0, 192, 'Oddział firmy', 'returned', '2026-12-21 12:17'),
  (78, 'RZ 7777E', 'H6', '2026-12-23 09:00', '2026-12-23 11:30', '2026-12-23 08:59', '2026-12-23 10:33', 0, 28, 'Klient w Rzeszowie', 'returned', '2026-12-21 15:02'),
  (79, 'RZ 7777E', 'H3', '2026-12-23 14:00', '2026-12-23 17:30', '2026-12-23 14:11', '2026-12-23 16:55', 0, 41, 'Klient w Łańcucie', 'returned', '2026-12-18 10:45'),
  (101, 'RZ 2345B', 'H1', '2026-12-29 08:00', '2026-12-29 12:00', null, null, 0, 0, 'Klient w Dębicy', 'future', '2026-12-17 10:50'),
  (102, 'RZ 7777E', 'N2', '2026-12-30 08:00', '2026-12-30 14:00', null, null, 0, 0, 'Oddział firmy', 'future', '2026-12-18 09:07'),
  (103, 'RZ 1234A', 'T4', '2027-01-04 08:00', '2027-01-04 13:00', null, null, 0, 0, 'Klient w Tarnowie', 'future', '2026-12-17 10:39'),
  (104, 'RZ 3456C', 'H5', '2027-01-05 10:00', '2027-01-05 13:00', null, null, 0, 0, 'Klient w Łańcucie', 'future', '2026-12-22 15:16'),
  (105, 'RZ 7777E', 'T1', '2027-01-07 09:00', '2027-01-07 12:00', null, null, 0, 0, 'Klient w Rzeszowie', 'future', '2026-12-21 11:59'),
  (106, 'RZ 2345B', 'N4', '2027-01-08 08:00', '2027-01-08 13:00', null, null, 0, 0, 'Klient w Mielcu', 'future', '2026-12-21 13:04'),
  (107, 'RZ 1234A', 'H3', '2027-01-11 07:00', '2027-01-11 17:00', null, null, 0, 0, 'Klient w Krakowie', 'future', '2026-12-22 15:01'),
  (108, 'RZ 3456C', 'N1', '2027-01-12 09:00', '2027-01-12 12:00', null, null, 0, 0, 'Klient w Kolbuszowej', 'future', '2026-12-17 09:58'),
  (109, 'RZ 7777E', 'H2', '2027-01-13 08:00', '2027-01-13 14:00', null, null, 0, 0, 'Klient w Przemyślu', 'future', '2026-12-23 14:31'),
  (110, 'RZ 2345B', 'H6', '2027-01-14 08:00', '2027-01-14 13:00', null, null, 0, 0, 'Klient w Krośnie', 'future', '2026-12-22 12:18'),
  (111, 'RZ 1234A', 'T3', '2027-01-15 10:00', '2027-01-15 12:00', null, null, 0, 0, 'Urząd w Rzeszowie', 'future', '2026-12-23 12:44'),
  (112, 'RZ 2345B', 'H2', '2027-01-19 07:00', '2027-01-20 18:00', null, null, 0, 0, 'Targi w Warszawie', 'future', '2026-12-23 09:51'),
  (113, 'RZ 7777E', 'H4', '2027-01-20 07:00', '2027-01-20 16:00', null, null, 0, 0, 'Klient w Lublinie', 'future', '2026-12-21 10:47'),
  (114, 'RZ 3456C', 'N3', '2027-01-21 09:00', '2027-01-21 13:00', null, null, 0, 0, 'Klient w Leżajsku', 'future', '2026-12-17 10:18'),
  (201, 'RZ 3456C', 'H6', '2026-11-12 09:00', '2026-11-12 13:00', null, null, 0, 0, 'Klient w Jarosławiu', 'cancelled', '2026-11-09 11:10'),
  (202, 'RZ 2345B', 'N4', '2026-11-19 08:00', '2026-11-19 14:00', null, null, 0, 0, 'Klient w Sanoku', 'cancelled', '2026-11-16 10:10'),
  (203, 'RZ 7777E', 'H1', '2026-12-11 08:00', '2026-12-11 14:00', null, null, 0, 0, 'Oddział firmy', 'cancelled', '2026-12-08 10:10'),
  (204, 'RZ 1234A', 'N2', '2026-12-18 07:00', '2026-12-18 17:00', null, null, 0, 0, 'Klient w Krakowie', 'cancelled', '2026-12-15 09:10');

-- Tankowania: n wyjazdu, chwila, stacja, litry, kwota, karta (przy n = 49 karta Fabii zamiast Corolli, R-08).
create temp table live_fuel (n int, t_at timestamp, station text, liters numeric, amount numeric, card text) on commit drop;
insert into live_fuel values
  (4, '2026-11-04 08:50', 'Orlen, Tarnów', 31.76, 193.42, '9102'),
  (5, '2026-11-05 10:24', 'Orlen, Rzeszów', 34.36, 209.25, '9101'),
  (15, '2026-11-18 09:25', 'BP, Rzeszów', 27.74, 163.94, '9102'),
  (22, '2026-11-24 07:16', 'Orlen, Rzeszów', 37.39, 216.11, '9101'),
  (22, '2026-11-25 13:42', 'Orlen, Radom', 26.35, 152.04, '9101'),
  (29, '2026-11-27 10:44', 'Orlen, Rzeszów', 34.55, 201.08, '9102'),
  (30, '2026-11-30 12:15', 'Orlen, Rzeszów', 33.04, 193.61, '9101'),
  (40, '2026-12-07 09:37', 'Orlen, Mielec', 33.87, 199.49, '9101'),
  (44, '2026-12-07 14:46', 'Orlen, Rzeszów', 38.32, 226.85, '4417'),
  (49, '2026-12-10 10:12', 'BP, Krosno', 15.48, 89.63, '9102'),
  (69, '2026-12-21 11:27', 'Orlen, Rzeszów', 36.58, 212.90, '9101'),
  (71, '2026-12-22 09:29', 'Shell, Dębica', 28.59, 166.68, '9102'),
  (73, '2026-12-22 10:49', 'Circle K, Rzeszów', 38.59, 226.91, '4417');

-- Ładowania Tesli w grudniu: nr, n wyjazdu, początek, koniec, kWh, koszt (firma 0,80 zł/kWh, Supercharger 2,50 zł/kWh).
create temp table live_charges (k int, n int, t_start timestamp, t_end timestamp, kwh numeric, cost numeric, charger text) on commit drop;
insert into live_charges values
  (1, 43, '2026-12-07 16:10', '2026-12-07 18:38', 27.2, 21.76, 'company'),
  (2, 45, '2026-12-08 18:22', '2026-12-08 18:45', 24.1, 60.25, 'supercharger'),
  (3, 45, '2026-12-09 16:23', '2026-12-09 19:28', 34.0, 27.20, 'company'),
  (4, 48, '2026-12-10 12:12', '2026-12-10 15:02', 31.1, 24.88, 'company'),
  (5, 65, '2026-12-17 15:29', '2026-12-17 19:45', 47.0, 37.60, 'company'),
  (6, 68, '2026-12-21 14:03', '2026-12-21 16:52', 31.0, 24.80, 'company');

-- =====================================================================================================================
-- Kontrole: przerwanie bez zmian
-- =====================================================================================================================

do $$
declare
  v_count integer;
begin
  if not (select active from live_run) then
    return;
  end if;
  if now() < timestamptz '2026-12-24 00:00+01' then
    raise exception 'Skrypt zapisuje przejazdy do 23.12.2026: uruchom go po tej dacie. Nic nie zmieniono.';
  end if;
  if (select count(*) from live_vehicles where is_active) <> 4 then
    raise exception 'Brak albo wyłączone któreś z aut RZ 1234A, RZ 2345B, RZ 3456C, RZ 7777E (supabase/prod-vehicles.sql). Nic nie zmieniono.';
  end if;
  if (select count(*) from public.profiles p join live_drivers d on d.id = p.id where d.code !~ '^N') <> 10
     or not exists (select 1 from public.reservations where id::text like '30000000-0000-4000-8000-%')
     or not exists (select 1 from public.reservations where id::text like 'd3000000-0000-4000-8000-%') then
    raise exception 'Najpierw supabase/prod-demo-data.sql i supabase/prod-demo-history.sql. Nic nie zmieniono.';
  end if;
  if (select count(*) from public.fuel_cards c join live_vehicles v on v.id = c.vehicle_id
       where c.is_active and (v.plate, c.last4) in (('RZ 1234A', '4417'), ('RZ 2345B', '9101'), ('RZ 3456C', '9102'))) <> 3 then
    raise exception 'Brak aktywnej karty …4417, …9101 albo …9102 przy właściwym aucie. Nic nie zmieniono.';
  end if;
  select count(*) into v_count
    from auth.users u join live_people d on d.id = u.id or lower(u.email) = d.email;
  if v_count > 0 then
    raise exception 'Identyfikator albo adres konta demo jest zajęty (%). Nic nie zmieniono.', v_count;
  end if;
  if exists (select 1 from public.invitations i where i.email like '%@przyklad.invalid')
     or exists (select 1 from public.allowed_domains d where d.domain = 'przyklad.invalid') then
    raise exception 'Istnieje zaproszenie albo dozwolona domena dla @przyklad.invalid. Nic nie zmieniono.';
  end if;
  if exists (select 1 from public.tesla_drives where external_id like 'demo-live-%')
     or exists (select 1 from public.tesla_charges where external_id like 'demo-live-%') then
    raise exception 'Identyfikator zewnętrzny przejazdu albo ładowania demo jest zajęty. Nic nie zmieniono.';
  end if;
end;
$$;

-- Wiersze do wgrania: bez kolizji z prawdziwymi rezerwacjami i po ostatnim prawdziwym zdarzeniu auta.
create temp table live_sheet on commit drop as
with t as (
  select p.*, v.id as vehicle_id, v.kind, v.start_km, d.id as user_id,
         p.t_from at time zone 'Europe/Warsaw' as at_from, p.t_to at time zone 'Europe/Warsaw' as at_to,
         p.t_out at time zone 'Europe/Warsaw' as at_out, p.t_in at time zone 'Europe/Warsaw' as at_in,
         p.t_created at time zone 'Europe/Warsaw' as at_created
    from live_plan p
    join live_vehicles v on v.plate = p.plate
    join live_drivers d on d.code = p.who
   where (select active from live_run)
     and case p.state when 'future' then p.t_from at time zone 'Europe/Warsaw' > now() + interval '1 hour'
                      when 'cancelled' then true
                      else least(p.t_from, p.t_out) at time zone 'Europe/Warsaw' - interval '30 minutes' > v.real_until end
     and (p.state = 'cancelled' or not exists (
           select 1 from public.reservations r
            where r.vehicle_id = v.id and r.status <> 'cancelled'
              and r.period && tstzrange(least(p.t_from, coalesce(p.t_out, p.t_from)) at time zone 'Europe/Warsaw',
                                        greatest(p.t_to, coalesce(p.t_in, p.t_to)) at time zone 'Europe/Warsaw', '[)')))
)
select t.*,
       start_km + sum(gap + km) over w - km as km_out,
       start_km + sum(gap + km) over w as km_in
  from t
window w as (partition by plate order by t_from, n);

-- =====================================================================================================================
-- Poprawki danych demo
-- =====================================================================================================================

-- Tylko auta z wartościami wymyślonymi w prod-vehicles.sql (ręczne zmiany admina zostają).
update public.vehicles set name = 'Toyota Corolla 1.5 Sedan'
 where (select active from live_run) and plate = 'RZ 2345B' and name = 'Toyota Corolla';
update public.vehicles set name = 'Skoda Fabia 1.0 TSI', tank_capacity_l = 40, fuel_norm_l_100km = 5.6
 where (select active from live_run) and plate = 'RZ 3456C' and name = 'Skoda Fabia' and tank_capacity_l = 45 and fuel_norm_l_100km = 5.8;

create temp table live_history on commit drop as
select r.id, r.period, v.plate, v.kind, md5(v.plate || (lower(r.period) at time zone 'Europe/Warsaw')::date::text) as h,
       (lower(r.period) at time zone 'Europe/Warsaw')::date as day,
       coalesce((select max(o.km) - min(o.km) from public.odometer_readings o where o.usage_id = u.id),
                (select sum(d.distance_km) from public.tesla_drives d where d.reservation_id = r.id)) as km
  from public.reservations r
  join public.vehicles v on v.id = r.vehicle_id
  join public.vehicle_usages u on u.reservation_id = r.id
 where (select active from live_run) and r.id::text like 'd3000000-0000-4000-8000-%';

-- Cel pasujący do km w obie strony z Rzeszowa.
update public.reservations r set purpose = x.purpose
  from (select id, case
          when km < 45 then (array['Klient w Rzeszowie', 'Klient w Łańcucie'])[pg_temp.rnd(h, 6) % 2 + 1]
          when km < 60 then 'Klient w Łańcucie, Klient w Rzeszowie'
          when km < 85 then 'Klient w Kolbuszowej'
          when km < 100 then 'Klient w Leżajsku'
          when km < 119 then (array['Klient w Dębicy', 'Klient w Jarosławiu'])[pg_temp.rnd(h, 6) % 2 + 1]
          when km < 140 then (array['Klient w Mielcu', 'Klient w Krośnie'])[pg_temp.rnd(h, 6) % 2 + 1]
          when km < 165 then (array['Klient w Stalowej Woli', 'Klient w Sanoku'])[pg_temp.rnd(h, 6) % 2 + 1]
          when km < 185 then (array['Klient w Tarnowie', 'Klient w Przemyślu'])[pg_temp.rnd(h, 6) % 2 + 1]
          when km < 200 then 'Oddział firmy'
          else 'Klient w Tarnowie, Klient w Dębicy' end as purpose
          from live_history) x
 where x.id = r.id and r.purpose is distinct from x.purpose;

-- Tankowanie 45 min po wydaniu: stacja po drodze do celu; kwota po średniej cenie Pb95 z tamtych dni ± 8 gr.
update public.fuel_transactions t
   set station = x.station, amount_pln = round(t.liters * x.price, 2), receipt_signature = x.signature
  from (select f.id,
               (array['Orlen', 'Orlen', 'Shell', 'BP'])[pg_temp.rnd(s.h, 9) % 4 + 1] || ', ' ||
               case when r.purpose like 'Klient w Tarnowie%' or r.purpose = 'Klient w Dębicy' then 'Dębica'
                    when r.purpose in ('Klient w Przemyślu', 'Klient w Jarosławiu') then 'Jarosław'
                    when r.purpose = 'Klient w Mielcu' then 'Mielec'
                    when r.purpose = 'Klient w Krośnie' then 'Krosno'
                    else 'Rzeszów' end as station,
               case when s.day < date '2026-10-03' then 8.00 when s.day < date '2026-10-19' then 6.80
                    when s.day < date '2026-10-26' then 6.45 else 6.37 end + (pg_temp.rnd(s.h, 8) % 17 - 8) / 100.0 as price,
               replace(p.display_name, ' (demo)', '') as signature
          from public.fuel_transactions f
          join live_history s on s.id = f.reservation_id
          join public.reservations r on r.id = s.id
          join public.profiles p on p.id = r.user_id
         where f.id::text like 'd6000000-0000-4000-8000-%') x
 where x.id = t.id;

-- =====================================================================================================================
-- Osoby, cele, ceny
-- =====================================================================================================================

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data,
                        banned_until, confirmation_token, recovery_token, email_change_token_new, email_change,
                        email_change_token_current, phone_change, phone_change_token, reauthentication_token,
                        created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', d.id, 'authenticated', 'authenticated', d.email, null,
       '{"provider": "email", "providers": [], "demo": true}'::jsonb, jsonb_build_object('full_name', d.full_name),
       '2999-12-31 00:00+00', '', '', '', '', '', '', '', '', '2026-10-28 09:00+01', '2026-10-28 09:00+01'
  from live_people d where (select active from live_run);
insert into public.profiles (id, email, display_name, is_active, created_at)
select d.id, d.email, d.full_name, false, '2026-10-28 09:00+01' from live_people d where (select active from live_run)
on conflict (id) do nothing;
insert into public.user_roles (user_id, role, granted_at)
select d.id, 'employee', '2026-10-28 09:00+01' from live_people d where (select active from live_run)
on conflict (user_id) do nothing;

insert into public.reservation_purposes (id, name, created_at)
select pg_temp.lid(1, n::int), x, '2026-10-28 09:00+01'
  from unnest(array['Klient w Dębicy', 'Klient w Mielcu', 'Klient w Krośnie', 'Klient w Jarosławiu', 'Klient w Przemyślu',
                    'Klient w Stalowej Woli', 'Klient w Sanoku', 'Klient w Leżajsku', 'Klient w Kolbuszowej', 'Klient w Łańcucie',
                    'Klient w Krakowie', 'Klient w Lublinie', 'Lotnisko w Jasionce', 'Szkolenie w Krakowie', 'Targi w Warszawie'])
       with ordinality as t(x, n)
 where (select active from live_run)
on conflict ((lower(name))) do nothing;

-- Ceny benzyny od dnia (raport kosztów liczy po cenie z dnia wydania). Listopad do 13.11 zostaje po 6,10 zł jak
-- w transakcjach zadania. Istniejącego wpisu z tego samego dnia nie zmieniamy.
insert into public.vehicle_prices (id, vehicle_id, price_pln, valid_from)
select pg_temp.lid(9, v.vn * 10 + p.n), v.id, p.price, p.day
  from (select id, row_number() over (order by plate)::int as vn from live_vehicles where kind = 'ice') v
 cross join (values (1, 8.00, date '2026-09-01'), (2, 6.80, date '2026-10-03'), (3, 6.37, date '2026-10-26'), (4, 6.10, date '2026-11-01'),
                    (5, 5.85, date '2026-11-16'), (6, 5.84, date '2026-12-01'), (7, 5.80, date '2026-12-14')) p(n, price, day)
 where (select active from live_run)
on conflict (vehicle_id, valid_from) do nothing;
-- Wpis 6,10 zł z dnia dodania auta (prod-vehicles.sql, D-049) nowszy niż 14.12 zostałby ceną bieżącą: cena 5,80 od dziś.
insert into public.vehicle_prices (id, vehicle_id, price_pln, valid_from)
select pg_temp.lid(9, v.vn * 10 + 8), v.id, 5.80, (now() at time zone 'Europe/Warsaw')::date
  from (select id, row_number() over (order by plate)::int as vn from live_vehicles where kind = 'ice') v
 where (select active from live_run)
   and (select p.price_pln from public.vehicle_prices p
         where p.vehicle_id = v.id and p.valid_from > date '2026-12-14' order by p.valid_from desc limit 1) = 6.10
on conflict (vehicle_id, valid_from) do nothing;

-- =====================================================================================================================
-- Rezerwacje, wydania, zwroty, licznik
-- =====================================================================================================================

-- Jak w aplikacji: wcześniejszy zwrot skraca okres do chwili zwrotu, późniejszy go nie wydłuża.
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at, created_by)
select pg_temp.lid(3, s.n), s.vehicle_id, s.user_id,
       tstzrange(s.at_from, case when s.state = 'returned' then least(s.at_to, s.at_in) else s.at_to end, '[)'), s.purpose,
       (case s.state when 'returned' then 'returned' when 'cancelled' then 'cancelled' else 'booked' end)::public.reservation_status,
       s.at_created, s.user_id
  from live_sheet s order by s.n;

insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by)
select pg_temp.lid(4, s.n), pg_temp.lid(3, s.n), s.at_out, s.user_id, s.at_in, s.user_id
  from live_sheet s where s.state = 'returned' order by s.n;

-- Odczyt przy wydaniu: id(5, n·10 + 1), przy zwrocie: id(5, n·10 + 2). Tesla też (bez Tessie licznik jest wymagany).
insert into public.odometer_readings (id, vehicle_id, usage_id, read_at, km, source, recorded_by, created_at)
select pg_temp.lid(5, s.n * 10 + k), s.vehicle_id, pg_temp.lid(4, s.n), x.at, x.km, 'manual', s.user_id, x.at
  from live_sheet s cross join lateral (values (1, s.at_out, s.km_out), (2, s.at_in, s.km_in)) x(k, at, km)
 where s.state = 'returned' order by s.n, k;

insert into public.fuel_transactions (id, vehicle_id, card_last4, occurred_at, station, liters, amount_pln, receipt_signature, reservation_id)
select pg_temp.lid(6, (f.n * 10 + row_number() over (partition by f.n order by f.t_at))::int), s.vehicle_id, f.card,
       f.t_at at time zone 'Europe/Warsaw', f.station, f.liters, f.amount, replace(p.display_name, ' (demo)', ''), pg_temp.lid(3, f.n)
  from live_fuel f join live_sheet s on s.n = f.n join public.profiles p on p.id = s.user_id;

-- Tesla: tam (5 min po wydaniu) i z powrotem (do 5 min przed zwrotem), ok. 75 km/h; licznik ciągły.
insert into public.tesla_drives (id, vehicle_id, external_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km, reservation_id)
select pg_temp.lid(7, s.n * 10 + x.k), s.vehicle_id, 'demo-live-drive-' || s.n || '-' || x.k, x.t0, x.t1, x.km, x.o0, x.o0 + x.km, pg_temp.lid(3, s.n)
  from live_sheet s
 cross join lateral (select floor(s.km / 2) as a, s.km - floor(s.km / 2) as b) d
 cross join lateral (values
   (1, s.at_out + interval '5 minutes', s.at_out + interval '5 minutes' + make_interval(mins => ceil(d.a * 0.8)::int), d.a, s.km_out),
   (2, s.at_in - interval '5 minutes' - make_interval(mins => ceil(d.b * 0.8)::int), s.at_in - interval '5 minutes', d.b, s.km_out + d.a)
 ) x(k, t0, t1, km, o0)
 where s.kind = 'ev' and s.state in ('returned', 'booked');

-- Ładowania: grudzień z arkusza; IX–X po zwrocie, gdy od poprzedniego ładowania przybyło ok. 200 km (ładowarka firmowa).
insert into public.tesla_charges (id, vehicle_id, external_id, started_at, ended_at, energy_kwh, cost_pln, charger_type, reservation_id)
select pg_temp.lid(8, c.k), s.vehicle_id, 'demo-live-charge-' || c.k, c.t_start at time zone 'Europe/Warsaw', c.t_end at time zone 'Europe/Warsaw',
       c.kwh, c.cost, c.charger::public.charger_type, private.covering_reservation(s.vehicle_id, c.t_start at time zone 'Europe/Warsaw')
  from live_charges c join live_sheet s on s.n = c.n;

with trips as (
  select h.id, upper(h.period) as ended, sum(h.km) over (order by h.day) as total, sum(h.km) over (order by h.day) - h.km as before
    from live_history h where h.kind = 'ev'
), full_charge as (
  select t.*, coalesce(lag(t.total) over (order by t.ended), 0) as charged_at
    from trips t where floor(t.total / 200) > floor(t.before / 200)
), c as (
  select right(id::text, 12)::int as n, ended + make_interval(mins => 5 + pg_temp.rnd(id::text, 0) % 10) as t0,
         round((total - charged_at) * 0.16, 1) as kwh from full_charge
)
insert into public.tesla_charges (id, vehicle_id, external_id, started_at, ended_at, energy_kwh, cost_pln, charger_type, reservation_id)
select pg_temp.lid(8, 1000 + c.n), v.id, 'demo-live-charge-' || (1000 + c.n), c.t0, c.t0 + make_interval(mins => round(c.kwh / 11 * 60)::int),
       c.kwh, round(c.kwh * 0.80, 2), 'company', private.covering_reservation(v.id, c.t0)
  from c cross join live_vehicles v where v.kind = 'ev';

-- Licznik użyć celów od nowa z rezerwacji odebranych (jak w prod-demo-history.sql); poza dziennikiem.
update public.reservation_purposes p
   set use_count = coalesce(c.n, 0), last_used_at = c.last_at
  from public.reservation_purposes p2
  left join (select lower(btrim(x)) as name, count(*)::int as n, max(r.created_at) as last_at
               from public.reservations r, unnest(string_to_array(r.purpose, ',')) as x
              where r.status in ('in_use', 'returned')
              group by 1) c on c.name = lower(p2.name)
 where p2.id = p.id and (select active from live_run)
   and (p.use_count, p.last_used_at) is distinct from (coalesce(c.n, 0), c.last_at);

-- =====================================================================================================================
-- Kontrola. Oczekiwane wartości bez prawdziwych danych na autach: kolumna „pełny zestaw”.
-- =====================================================================================================================

select dane, wiersze, pelny_zestaw, uwagi from (
select 1 as lp, 'osoby demo (bez logowania)' as dane, count(*)::text as wiersze, '4' as pelny_zestaw,
       case when bool_and(u.banned_until > now() and u.encrypted_password is null and not p.is_active) then 'zablokowane' else 'BŁĄD: konto nie jest zablokowane' end as uwagi
  from auth.users u join public.profiles p on p.id = u.id where u.id::text like 'e2000000-0000-4000-8000-%'
union all select 2, 'cele', count(*)::text, '15', null from public.reservation_purposes where id::text like 'e1000000-0000-4000-8000-%'
union all select 3, 'ceny od dnia', count(*)::text, '21 albo 24', 'cena bieżąca: ' || (select string_agg(distinct v.fuel_price_pln::text, ' / ') from public.vehicles v where v.kind = 'ice') || ' zł/l' from public.vehicle_prices where id::text like 'e9000000-0000-4000-8000-%'
union all select 4, 'rezerwacje', count(*)::text, '97', count(*) filter (where status = 'returned') || ' zwróconych, ' || count(*) filter (where status = 'booked')
       || ' zarezerwowanych (przyszłe po terminie są pomijane), ' || count(*) filter (where status = 'cancelled') || ' anulowane'
  from public.reservations where id::text like 'e3000000-0000-4000-8000-%'
union all select 5, 'wydania i zwroty', count(*)::text, '78', null from public.vehicle_usages where id::text like 'e4000000-0000-4000-8000-%'
union all select 6, 'odczyty licznika', count(*)::text, '156', null from public.odometer_readings where id::text like 'e5000000-0000-4000-8000-%'
union all select 7, 'transakcje kartą', count(*)::text, '13', null from public.fuel_transactions where id::text like 'e6000000-0000-4000-8000-%'
union all select 8, 'przejazdy Tesli', count(*)::text, '30', null from public.tesla_drives where id::text like 'e7000000-0000-4000-8000-%'
union all select 9, 'ładowania Tesli', count(*)::text, '22', null from public.tesla_charges where id::text like 'e8000000-0000-4000-8000-%'
union all
select 10, 'auto ' || v.plate, count(r.id)::text, (select count(*)::text from live_plan p where p.plate = v.plate),
       v.name || ', licznik ' || coalesce((select max(o.km)::text from public.odometer_readings o where o.vehicle_id = v.id and o.voided_at is null), 'brak')
       || case when l.real_until > '-infinity' and (select active from live_run) then '; ' || case when isfinite(l.real_until) then 'prawdziwe dane do ' || to_char(l.real_until at time zone 'Europe/Warsaw', 'DD.MM.YYYY HH24:MI') else 'auto jest teraz naprawdę wydane' end
            || ': wcześniejsze przejazdy demo pominięte' else '' end
  from public.vehicles v join live_vehicles l on l.id = v.id
  left join public.reservations r on r.vehicle_id = v.id and r.id::text like 'e3000000-0000-4000-8000-%'
 group by v.id, v.plate, v.name, l.real_until
) k order by lp, dane;

commit;
