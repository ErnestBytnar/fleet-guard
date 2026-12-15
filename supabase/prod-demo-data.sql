-- Dane demonstracyjne z treści zadania dla PRODUKCJI. Uruchamiane ręcznie w panelu Supabase (SQL Editor, rola
-- postgres), po supabase/prod-vehicles.sql. Nie jest migracją ani seedem. Usunięcie: supabase/prod-demo-data-remove.sql.
--
-- Co wgrywa: te same dane i identyfikatory co supabase/seed.sql (arkusz rezerwacji, wydania i zwroty z licznikiem,
-- transakcje kartą, przejazdy i ładowania Tesli). Auta szuka po numerze rejestracyjnym (na produkcji mają losowe id).
-- Po wgraniu admin klika Alerty → „Uruchom reguły”: oczekiwane 9 alertów jak w teście golden (R-01, R-02 ×2, R-03,
-- R-04, R-05, R-06 ×2, R-07), o ile w listopadzie 2026 na tych autach nie ma prawdziwych danych. Reguły widzą bieżący
-- miesiąc i trzy poprzednie (lib/rules/engine.ts), więc listopad 2026 przelicza się do końca lutego 2027.
--
-- Fikcyjni pracownicy (adresy @przyklad.invalid) nie mogą się zalogować:
--   - domena .invalid jest zarezerwowana (RFC 2606): Google nie wyda na nią konta, poczta nie dojdzie;
--   - konto bez hasła (encrypted_password puste) i bez tożsamości w auth.identities, adres niepotwierdzony;
--   - konto zablokowane w Auth (banned_until) i wyłączone w aplikacji (profiles.is_active = false): nawet ważna
--     sesja nie dałaby dostępu do danych (RLS wymaga aktywnego członkostwa);
--   - trigger on_auth_user_created odrzuca te adresy (brak domeny i zaproszenia), więc profil i rolę dopisujemy wprost.
--
-- Bezpieczeństwo ponownego uruchomienia: jedna transakcja; każdy wiersz ma stały identyfikator i `on conflict do
-- nothing`, więc drugie uruchomienie nic nie zmienia. Kontrole na początku przerywają skrypt (bez zmian), gdy dane
-- demo kolidowałyby z prawdziwymi. Skrypt nie zmienia ani nie czyta prawdziwych kont, ról ani zaproszeń.
--
-- Transakcja kartą identyczna z już zaimportowaną z pliku (klucz naturalny: auto, karta, chwila, litry, kwota) jest
-- pomijana: reguły liczą ją tak samo, a skrypt usuwający jej nie ruszy (to dana z importu, nie z demo).

begin;

-- =====================================================================================================================
-- Pomocnicze (tylko na czas transakcji)
-- =====================================================================================================================

create or replace function pg_temp.demo_id(p_prefix int, p_n int) returns uuid language sql immutable as $$
  select (p_prefix::text || '0000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$$;
create or replace function pg_temp.warsaw(p_day date, p_time time) returns timestamptz language sql immutable as $$
  select (p_day + p_time) at time zone 'Europe/Warsaw'
$$;

create temp table demo_people (id uuid, email text, full_name text) on commit drop;
insert into demo_people values
  (pg_temp.demo_id(2, 1), 'anna.k@przyklad.invalid', 'Anna K. (demo)'),
  (pg_temp.demo_id(2, 2), 'tomasz.r@przyklad.invalid', 'Tomasz R. (demo)'),
  (pg_temp.demo_id(2, 3), 'ewa.s@przyklad.invalid', 'Ewa S. (demo)'),
  (pg_temp.demo_id(2, 4), 'marek.w@przyklad.invalid', 'Marek W. (demo)');

-- Auta po numerze rejestracyjnym (supabase/prod-vehicles.sql).
create temp table demo_vehicles on commit drop as
select v.id, v.plate, v.kind from public.vehicles v where v.plate in ('RZ 1234A', 'RZ 7777E');

-- Arkusz rezerwacji: n, auto, osoba, dzień, od, do, cel, licznik przy wydaniu i zwrocie (jak w seedzie).
create temp table demo_sheet (n int, plate text, person int, day date, t_from time, t_to time, purpose text, km_out numeric, km_in numeric) on commit drop;
insert into demo_sheet values
  (1,  'RZ 1234A', 1, '2026-11-02', '08:00', '12:30', 'Klient w Tarnowie',  45000, 45170),
  (2,  'RZ 1234A', 2, '2026-11-03', '08:00', '16:00', 'Oddział firmy',      45170, 45360),
  (3,  'RZ 1234A', 3, '2026-11-05', '09:00', '11:00', 'Klient w Rzeszowie', 45360, 45395),
  (4,  'RZ 1234A', 2, '2026-11-06', '12:00', '18:00', 'Oddział firmy',      45395, 45585),
  (5,  'RZ 1234A', 1, '2026-11-09', '08:00', '13:00', 'Klient w Tarnowie',  45915, 46085),
  (6,  'RZ 1234A', 4, '2026-11-10', '08:00', '17:00', 'Oddział firmy',      46085, 46275),
  (7,  'RZ 1234A', 2, '2026-11-12', '08:00', '16:00', 'Klient w Tarnowie',  46275, 46445),
  (8,  'RZ 1234A', 3, '2026-11-13', '10:00', '12:00', 'Urząd w Rzeszowie',  46445, 46465),
  (11, 'RZ 7777E', 3, '2026-11-16', '08:00', '15:00', 'Oddział firmy',      12400, 12590),
  (12, 'RZ 7777E', 2, '2026-11-17', '09:00', '17:00', 'Klient w Tarnowie',  12590, 12760),
  (13, 'RZ 7777E', 1, '2026-11-19', '08:00', '12:00', 'Klient w Rzeszowie', 12760, 12790);

-- =====================================================================================================================
-- Kontrole: przerwanie bez zmian, gdy demo kolidowałoby z danymi produkcji
-- =====================================================================================================================

do $$
declare
  v_count integer;
begin
  if (select count(*) from demo_vehicles where (plate, kind) in (('RZ 1234A', 'ice'), ('RZ 7777E', 'ev'))) <> 2 then
    raise exception 'Brak Octavii RZ 1234A albo Tesli RZ 7777E: najpierw supabase/prod-vehicles.sql.';
  end if;

  -- Konto o identyfikatorze albo adresie demo, które nie jest kontem demo (inny adres albo inny identyfikator).
  select count(*) into v_count
    from auth.users u
    join demo_people d on d.id = u.id or lower(u.email) = d.email
   where u.id <> d.id or lower(u.email) is distinct from d.email;
  if v_count > 0 then
    raise exception 'Identyfikator albo adres konta demo jest zajęty przez inne konto (%). Nic nie zmieniono.', v_count;
  end if;

  -- Zaproszenie albo domena dla adresów demo: wtedy konto demo dostałoby dostęp przez hook. Zaproszeń nie ruszamy.
  if exists (select 1 from public.invitations i where i.email like '%@przyklad.invalid')
     or exists (select 1 from public.allowed_domains d where d.domain = 'przyklad.invalid') then
    raise exception 'Istnieje zaproszenie albo dozwolona domena dla @przyklad.invalid. Nic nie zmieniono.';
  end if;

  -- Prawdziwa (nieanulowana) rezerwacja tego auta nachodząca na rezerwację demo.
  select count(*) into v_count
    from demo_sheet s
    join demo_vehicles v on v.plate = s.plate
    join public.reservations r
      on r.vehicle_id = v.id and r.status <> 'cancelled'
     and r.period && tstzrange(pg_temp.warsaw(s.day, s.t_from), pg_temp.warsaw(s.day, s.t_to), '[)')
   where r.id <> pg_temp.demo_id(3, s.n);
  if v_count > 0 then
    raise exception 'Rezerwacje demo nachodzą na % prawdziwych rezerwacji. Nic nie zmieniono.', v_count;
  end if;

  -- Prawdziwy odczyt licznika Octavii (łańcuch ręczny): demo dopisałoby odczyty 45 000–46 465 km z listopada,
  -- a trigger licznika sprawdza kolejność i przyrost względem wszystkich odczytów auta.
  select count(*) into v_count
    from public.odometer_readings o
    join demo_vehicles v on v.id = o.vehicle_id and v.plate = 'RZ 1234A'
   where o.source = 'manual' and o.voided_at is null
     and o.id not in (select pg_temp.demo_id(5, s.n * 10 + k) from demo_sheet s cross join (values (1), (2)) x(k));
  if v_count > 0 then
    raise exception 'Octavia ma % prawdziwych odczytów licznika; dane demo by z nimi kolidowały. Nic nie zmieniono.', v_count;
  end if;

  -- Przejazd albo ładowanie Tesli o identyfikatorze zewnętrznym demo, ale innym id wiersza.
  if exists (select 1 from public.tesla_drives d where d.external_id like 'demo-drive-%' and d.id::text not like '70000000-0000-4000-8000-%')
     or exists (select 1 from public.tesla_charges c where c.external_id like 'demo-charge-%' and c.id::text not like '80000000-0000-4000-8000-%') then
    raise exception 'Identyfikator zewnętrzny przejazdu albo ładowania demo jest zajęty. Nic nie zmieniono.';
  end if;
end;
$$;

-- =====================================================================================================================
-- Fikcyjni pracownicy
-- =====================================================================================================================

-- Kolumny tokenów jako '' (nie null), tak jak zapisuje je Auth: null w nich psuje odczyt konta przez Auth
-- (np. listę użytkowników w panelu). Provider „email” bez hasła: logowanie niemożliwe.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data,
                        banned_until, confirmation_token, recovery_token, email_change_token_new, email_change,
                        email_change_token_current, phone_change, phone_change_token, reauthentication_token,
                        created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', d.id, 'authenticated', 'authenticated', d.email, null,
       '{"provider": "email", "providers": [], "demo": true}'::jsonb, jsonb_build_object('full_name', d.full_name),
       '2999-12-31 00:00+00', '', '', '', '', '', '', '', '',
       '2026-10-01 09:00+02', '2026-10-01 09:00+02'
  from demo_people d
on conflict (id) do nothing;

insert into public.profiles (id, email, display_name, is_active, created_at)
select d.id, d.email, d.full_name, false, '2026-10-01 09:00+02' from demo_people d
on conflict (id) do nothing;

insert into public.user_roles (user_id, role, granted_at)
select d.id, 'employee', '2026-10-01 09:00+02' from demo_people d
on conflict (user_id) do nothing;

-- =====================================================================================================================
-- Rezerwacje, wydania, zwroty, licznik (jak w seedzie: utworzone dzień przed początkiem, zwrot o czasie)
-- =====================================================================================================================

-- Jako postgres: rezerwacje w przeszłości i status „zwrócona” są dozwolone (triggery progów pomijają właściciela bazy).
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at, created_by)
select pg_temp.demo_id(3, s.n), v.id, pg_temp.demo_id(2, s.person),
       tstzrange(pg_temp.warsaw(s.day, s.t_from), pg_temp.warsaw(s.day, s.t_to), '[)'), s.purpose, 'returned',
       pg_temp.warsaw(s.day, s.t_from) - interval '1 day', pg_temp.demo_id(2, s.person)
  from demo_sheet s join demo_vehicles v on v.plate = s.plate
 order by s.n
on conflict (id) do nothing;

insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by)
select pg_temp.demo_id(4, s.n), pg_temp.demo_id(3, s.n), pg_temp.warsaw(s.day, s.t_from), pg_temp.demo_id(2, s.person),
       pg_temp.warsaw(s.day, s.t_to), pg_temp.demo_id(2, s.person)
  from demo_sheet s
 order by s.n
on conflict (id) do nothing;

-- Odczyt przy wydaniu: id(5, n·10 + 1), przy zwrocie: id(5, n·10 + 2). W Tesli to wpis ręczny do porównania (R-05).
insert into public.odometer_readings (id, vehicle_id, usage_id, read_at, km, source, recorded_by)
select pg_temp.demo_id(5, s.n * 10 + k), v.id, pg_temp.demo_id(4, s.n),
       case k when 1 then pg_temp.warsaw(s.day, s.t_from) else pg_temp.warsaw(s.day, s.t_to) end,
       case k when 1 then s.km_out else s.km_in end, 'manual', pg_temp.demo_id(2, s.person)
  from demo_sheet s join demo_vehicles v on v.plate = s.plate cross join (values (1), (2)) x(k)
 order by s.n, k
on conflict (id) do nothing;

-- =====================================================================================================================
-- Transakcje kartą (plik operatora z zadania), przypisane do rezerwacji jak przy imporcie (D-032)
-- =====================================================================================================================

-- Bez celu konfliktu: pomija też wiersz identyczny z zaimportowanym z pliku (klucz naturalny).
insert into public.fuel_transactions (id, vehicle_id, card_last4, occurred_at, station, liters, amount_pln, receipt_signature, reservation_id)
select pg_temp.demo_id(6, t.n), v.id, '4417', pg_temp.warsaw(t.day, t.t), t.station, t.liters, t.amount, t.signature,
       private.covering_reservation(v.id, pg_temp.warsaw(t.day, t.t))
  from (values
    (1, date '2026-11-03', time '08:10', 'Orlen, Rzeszów', 38.00, 231.80, 'Tomasz R.'),
    (2, date '2026-11-07', time '10:15', 'Shell, Kraków',  52.00, 317.20, 'Tomasz R.'),
    (3, date '2026-11-10', time '07:50', 'Orlen, Rzeszów', 35.00, 213.50, 'Marek W.'),
    (4, date '2026-11-12', time '15:30', 'Orlen, Tarnów',  41.00, 250.10, 'Tomasz R.'),
    (5, date '2026-11-13', time '21:10', 'Orlen, Rzeszów', 48.00, 292.80, 'Tomasz R.')
  ) t(n, day, t, station, liters, amount, signature)
  join demo_vehicles v on v.plate = 'RZ 1234A'
 order by t.n
on conflict do nothing;

-- =====================================================================================================================
-- Tesla: przejazdy i ładowania (licznik po przejeździe z zadania, przed = po − km; ładowanie: koniec = początek)
-- =====================================================================================================================

-- external_id z przedrostkiem „demo-”: nie zderzy się z identyfikatorami z prawdziwego Tessie.
insert into public.tesla_drives (id, vehicle_id, external_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km, reservation_id)
select pg_temp.demo_id(7, d.n), v.id, 'demo-drive-' || d.n,
       pg_temp.warsaw(d.d1, d.t1), pg_temp.warsaw(d.d2, d.t2), d.km, d.odo - d.km, d.odo,
       private.covering_reservation(v.id, pg_temp.warsaw(d.d1, d.t1))
  from (values
    (1, date '2026-11-16', time '08:05', date '2026-11-16', time '09:50',  94, 12494),
    (2, date '2026-11-16', time '13:10', date '2026-11-16', time '14:55',  96, 12590),
    (3, date '2026-11-17', time '09:10', date '2026-11-17', time '10:15',  85, 12675),
    (4, date '2026-11-17', time '15:40', date '2026-11-17', time '16:45',  86, 12761),
    (5, date '2026-11-17', time '20:30', date '2026-11-17', time '22:10', 162, 12923),
    (6, date '2026-11-18', time '07:20', date '2026-11-18', time '09:05', 165, 13088),
    (7, date '2026-11-19', time '08:15', date '2026-11-19', time '08:40',  15, 13103),
    (8, date '2026-11-19', time '11:20', date '2026-11-19', time '11:40',  15, 13118)
  ) d(n, d1, t1, d2, t2, km, odo)
  join demo_vehicles v on v.plate = 'RZ 7777E'
 order by d.n
on conflict (id) do nothing;

insert into public.tesla_charges (id, vehicle_id, external_id, started_at, ended_at, energy_kwh, cost_pln, charger_type, reservation_id)
select pg_temp.demo_id(8, c.n), v.id, 'demo-charge-' || c.n,
       pg_temp.warsaw(c.day, c.t), pg_temp.warsaw(c.day, c.t), c.kwh, c.cost, c.charger::public.charger_type,
       private.covering_reservation(v.id, pg_temp.warsaw(c.day, c.t))
  from (values
    (1, date '2026-11-16', time '15:10', 36, 28.80, 'company'),
    (2, date '2026-11-17', time '22:20', 38, 95.00, 'supercharger')
  ) c(n, day, t, kwh, cost, charger)
  join demo_vehicles v on v.plate = 'RZ 7777E'
 order by c.n
on conflict (id) do nothing;

-- =====================================================================================================================
-- Kontrola: oczekiwane konta 4, rezerwacje 11, wydania 11, odczyty 22, transakcje 5 (mniej tylko, gdy identyczna
-- przyszła z importu), przejazdy 8, ładowania 2. Konta demo: zablokowane i wyłączone.
-- =====================================================================================================================

select 'konta demo' as dane, count(*) as wiersze,
       bool_and(u.banned_until > now() and u.encrypted_password is null and p.is_active = false) as bez_logowania
  from auth.users u join public.profiles p on p.id = u.id where u.id::text like '20000000-0000-4000-8000-%'
union all select 'rezerwacje', count(*), null from public.reservations where id::text like '30000000-0000-4000-8000-%'
union all select 'wydania i zwroty', count(*), null from public.vehicle_usages where id::text like '40000000-0000-4000-8000-%'
union all select 'odczyty licznika', count(*), null from public.odometer_readings where id::text like '50000000-0000-4000-8000-%'
union all select 'transakcje kartą', count(*), null from public.fuel_transactions where id::text like '60000000-0000-4000-8000-%'
union all select 'przejazdy Tesli', count(*), null from public.tesla_drives where id::text like '70000000-0000-4000-8000-%'
union all select 'ładowania Tesli', count(*), null from public.tesla_charges where id::text like '80000000-0000-4000-8000-%';

commit;
