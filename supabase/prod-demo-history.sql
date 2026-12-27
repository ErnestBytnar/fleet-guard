-- Historia demonstracyjna do raportów (D-045): wrzesień–październik 2026, 4 auta, 6 fikcyjnych pracowników.
-- Uruchamiane ręcznie w panelu Supabase (SQL Editor, rola postgres), po supabase/prod-vehicles.sql. Nie jest migracją
-- ani seedem. Usunięcie: supabase/prod-demo-history-remove.sql. Niezależne od supabase/prod-demo-data.sql (dane
-- z zadania, listopad); oba można wgrać w dowolnej kolejności.
--
-- Co wgrywa (dni robocze 1.09–30.10.2026, deterministycznie: drugie uruchomienie daje to samo i nic nie zmienia):
--   - ok. 100 rezerwacji zakończonych zwrotem o czasie, z wydaniem i zwrotem;
--   - auta spalinowe: odczyty licznika przy wydaniu i zwrocie, tankowania kartą w trakcie rezerwacji;
--     Corolla i Fabia dostają karty demo …9101 i …9102 (Octavia ma swoją kartę …4417);
--   - Tesla: dwa przejazdy na rezerwację (tam i z powrotem), przypisane do rezerwacji.
--
-- Bez alertów: licznik każdego auta kończy się dokładnie na pierwszym późniejszym odczycie (dane z zadania albo
-- prawdziwe), więc nie ma luki licznika (R-04); tankowania są w rezerwacjach (R-02), z kartą auta (R-08), w ilości
-- zgodnej z normą (R-01, R-03); zwroty o czasie (R-09); każda rezerwacja ma wydanie (R-10); przejazdy Tesli
-- w rezerwacjach (R-06). Po wgraniu „Uruchom reguły” nie powinno dodać alertów z tego okresu.
--
-- Fikcyjni pracownicy (@historia-demo.invalid) nie mogą się zalogować: domena .invalid (RFC 2606), konto bez hasła
-- i tożsamości, zablokowane w Auth i wyłączone w aplikacji (jak w prod-demo-data.sql).
--
-- Identyfikatory: przestrzeń „dK000000-0000-4000-8000-…” (K: 2 osoby, 3 rezerwacje, 4 wydania, 5 odczyty,
-- 6 transakcje, 7 przejazdy, 9 karty), rozłączna z seedem, demo z zadania i losowymi id produkcji.
-- Kontrole na początku przerywają skrypt bez zmian, gdy historia kolidowałaby z danymi produkcji.

begin;

create or replace function pg_temp.hid(p_kind int, p_n int) returns uuid language sql immutable as $$
  select ('d' || p_kind::text || '000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$$;
create or replace function pg_temp.warsaw(p_day date, p_time time) returns timestamptz language sql immutable as $$
  select (p_day + p_time) at time zone 'Europe/Warsaw'
$$;
-- Bajt k (0–15) skrótu MD5 tekstu: deterministyczna „losowość”.
create or replace function pg_temp.rnd(p_text text, p_k int) returns int language sql immutable as $$
  select get_byte(decode(md5(p_text), 'hex'), p_k)
$$;

create temp table hist_people (n int, id uuid, email text, full_name text, short_name text) on commit drop;
insert into hist_people
select n, pg_temp.hid(2, n), e, f, s from (values
  (1, 'katarzyna.m@historia-demo.invalid', 'Katarzyna M. (demo)', 'K. M.'),
  (2, 'piotr.l@historia-demo.invalid',     'Piotr L. (demo)',     'P. L.'),
  (3, 'agnieszka.w@historia-demo.invalid', 'Agnieszka W. (demo)', 'A. W.'),
  (4, 'michal.b@historia-demo.invalid',    'Michał B. (demo)',    'M. B.'),
  (5, 'joanna.z@historia-demo.invalid',    'Joanna Z. (demo)',    'J. Z.'),
  (6, 'pawel.d@historia-demo.invalid',     'Paweł D. (demo)',     'P. D.')
) p(n, e, f, s);

-- Auta po numerze rejestracyjnym. Domyślny koniec licznika: start danych z zadania (Octavia 45 000, Tesla 12 400);
-- Corolla i Fabia: wymyślone [Z]. Karta: istniejąca Octavii, demo dla Corolli i Fabii.
create temp table hist_vehicles on commit drop as
select v.id, v.plate, v.kind, v.fuel_norm_l_100km as norm, v.tank_capacity_l as tank, x.default_end, x.card, x.card_n
  from public.vehicles v
  join (values ('RZ 1234A', 45000, '4417', null::int), ('RZ 2345B', 61200, '9101', 1), ('RZ 3456C', 38400, '9102', 2),
               ('RZ 7777E', 12400, null, null)) x(plate, default_end, card, card_n) on x.plate = v.plate;

create temp table hist_days on commit drop as
select d::date as day from generate_series(date '2026-09-01', date '2026-10-30', interval '1 day') d
 where extract(isodow from d) < 6;

-- Arkusz: auto jeździ w ok. 60% dni; osoba, godzina, czas, km i cel z bajtów skrótu (auto + dzień).
create temp table hist_trips on commit drop as
with raw as (
  select v.plate, v.kind, d.day, md5(v.plate || d.day::text) as h
    from hist_vehicles v cross join hist_days d
   where pg_temp.rnd(v.plate || d.day::text, 0) < 154
), shaped as (
  select plate, kind, day,
         pg_temp.rnd(h, 1) % 6 + 1 as person,
         make_time(7 + pg_temp.rnd(h, 2) % 4, 30 * (pg_temp.rnd(h, 3) % 2), 0) as t_from,
         2 + pg_temp.rnd(h, 4) % 7 as hours,
         (array['Klient w Tarnowie', 'Klient w Rzeszowie', 'Oddział firmy', 'Urząd w Rzeszowie'])[pg_temp.rnd(h, 6) % 4 + 1] as purpose,
         h
    from raw
)
select row_number() over (order by day, plate)::int as n, plate, kind, day, person, t_from,
       t_from + make_interval(hours => hours) as t_to,
       -- km rośnie z czasem rezerwacji; najwyżej 55 km na godzinę (przejazdy Tesli mieszczą się w rezerwacji)
       least(20 + hours * 15 + pg_temp.rnd(h, 5) % 60, hours * 55)::numeric as km,
       purpose, h
  from shaped;

-- Koniec licznika: pierwszy późniejszy odczyt auta (z zadania albo prawdziwy), w przeciwnym razie wartość domyślna.
-- Tesla: także początek przejazdów z Tessie.
create temp table hist_anchor on commit drop as
select v.plate,
       coalesce(least(
         (select min(o.km) from public.odometer_readings o
           where o.vehicle_id = v.id and o.voided_at is null and o.read_at >= timestamptz '2026-10-31 00:00+01'
             and o.id::text not like 'd5000000-0000-4000-8000-%'),
         (select min(d.odometer_start_km) from public.tesla_drives d
           where d.vehicle_id = v.id and d.started_at >= timestamptz '2026-10-31 00:00+01'
             and d.id::text not like 'd7000000-0000-4000-8000-%')),
         v.default_end)::numeric as end_km
  from hist_vehicles v;

create temp table hist_sheet on commit drop as
select t.*, a.end_km - sum(t.km) over (partition by t.plate) + sum(t.km) over (partition by t.plate order by t.day) - t.km as km_out,
       a.end_km - sum(t.km) over (partition by t.plate) + sum(t.km) over (partition by t.plate order by t.day) as km_in
  from hist_trips t join hist_anchor a on a.plate = t.plate;

-- =====================================================================================================================
-- Kontrole: przerwanie bez zmian, gdy historia kolidowałaby z danymi produkcji
-- =====================================================================================================================

do $$
declare
  v_count integer;
begin
  if (select count(*) from hist_vehicles) <> 4 then
    raise exception 'Brak któregoś z aut RZ 1234A, RZ 2345B, RZ 3456C, RZ 7777E: najpierw supabase/prod-vehicles.sql.';
  end if;
  if exists (select 1 from hist_vehicles where kind = 'ice' and norm is null) then
    raise exception 'Auto spalinowe bez normy spalania. Nic nie zmieniono.';
  end if;
  if not exists (select 1 from public.fuel_cards c join hist_vehicles v on v.id = c.vehicle_id where v.plate = 'RZ 1234A' and c.last4 = '4417') then
    raise exception 'Octavia RZ 1234A nie ma karty …4417 (supabase/prod-vehicles.sql). Nic nie zmieniono.';
  end if;

  select count(*) into v_count
    from auth.users u join hist_people d on d.id = u.id or lower(u.email) = d.email
   where u.id <> d.id or lower(u.email) is distinct from d.email;
  if v_count > 0 then
    raise exception 'Identyfikator albo adres konta demo jest zajęty przez inne konto (%). Nic nie zmieniono.', v_count;
  end if;
  if exists (select 1 from public.invitations i where i.email like '%@historia-demo.invalid')
     or exists (select 1 from public.allowed_domains d where d.domain = 'historia-demo.invalid') then
    raise exception 'Istnieje zaproszenie albo dozwolona domena dla @historia-demo.invalid. Nic nie zmieniono.';
  end if;

  -- Prawdziwa rezerwacja, odczyt licznika albo przejazd tych aut we wrześniu lub październiku 2026.
  select count(*) into v_count from public.reservations r join hist_vehicles v on v.id = r.vehicle_id
   where r.status <> 'cancelled' and r.period && tstzrange('2026-09-01 00:00+02', '2026-10-31 00:00+01', '[)')
     and r.id::text not like 'd3000000-0000-4000-8000-%';
  if v_count > 0 then
    raise exception 'Auta mają % prawdziwych rezerwacji we wrześniu lub październiku 2026. Nic nie zmieniono.', v_count;
  end if;
  select count(*) into v_count from public.odometer_readings o join hist_vehicles v on v.id = o.vehicle_id
   where o.read_at < timestamptz '2026-10-31 00:00+01' and o.id::text not like 'd5000000-0000-4000-8000-%';
  if v_count > 0 then
    raise exception 'Auta mają % odczytów licznika sprzed listopada 2026; historia by z nimi kolidowała. Nic nie zmieniono.', v_count;
  end if;
  if exists (select 1 from public.tesla_drives d join hist_vehicles v on v.id = d.vehicle_id
              where d.started_at < timestamptz '2026-10-31 00:00+01' and d.id::text not like 'd7000000-0000-4000-8000-%')
     or exists (select 1 from public.tesla_drives d where d.external_id like 'demo-history-drive-%' and d.id::text not like 'd7000000-0000-4000-8000-%') then
    raise exception 'Tesla ma przejazdy sprzed listopada 2026 albo identyfikator przejazdu demo jest zajęty. Nic nie zmieniono.';
  end if;
  -- S-6: prawdziwe tankowanie albo ładowanie tych aut sprzed listopada. Fikcyjna rezerwacja mogłaby je „pokryć”
  -- i ukryć alert R-02 albo R-07/R-10 (tak samo jak przejazdy wyżej).
  select count(*) into v_count from public.fuel_transactions t join hist_vehicles v on v.id = t.vehicle_id
   where t.occurred_at < timestamptz '2026-10-31 00:00+01' and t.id::text not like 'd6000000-0000-4000-8000-%';
  if v_count > 0 then
    raise exception 'Auta mają % prawdziwych tankowań sprzed listopada 2026; historia demo mogłaby je pokryć. Nic nie zmieniono.', v_count;
  end if;
  select count(*) into v_count from public.tesla_charges c join hist_vehicles v on v.id = c.vehicle_id
   where c.started_at < timestamptz '2026-10-31 00:00+01' and c.id::text not like 'e8000000-0000-4000-8000-%';  -- prod-demo-live.sql
  if v_count > 0 then
    raise exception 'Tesla ma % prawdziwych ładowań sprzed listopada 2026; historia demo mogłaby je pokryć. Nic nie zmieniono.', v_count;
  end if;
  if exists (select 1 from hist_sheet where km_out < 0) then
    raise exception 'Licznik auta jest za niski na historię dwóch miesięcy. Nic nie zmieniono.';
  end if;
  if exists (select 1 from public.fuel_cards c join hist_vehicles v on v.id = c.vehicle_id
              where c.last4 = v.card and v.card_n is not null and c.id <> pg_temp.hid(9, v.card_n)) then
    raise exception 'Karta demo …9101 albo …9102 już istnieje jako prawdziwa. Nic nie zmieniono.';
  end if;
end;
$$;

-- =====================================================================================================================
-- Fikcyjni pracownicy i karty demo
-- =====================================================================================================================

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data,
                        banned_until, confirmation_token, recovery_token, email_change_token_new, email_change,
                        email_change_token_current, phone_change, phone_change_token, reauthentication_token,
                        created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', d.id, 'authenticated', 'authenticated', d.email, null,
       '{"provider": "email", "providers": [], "demo": true}'::jsonb, jsonb_build_object('full_name', d.full_name),
       '2999-12-31 00:00+00', '', '', '', '', '', '', '', '',
       '2026-08-25 09:00+02', '2026-08-25 09:00+02'
  from hist_people d
on conflict (id) do nothing;

insert into public.profiles (id, email, display_name, is_active, created_at)
select d.id, d.email, d.full_name, false, '2026-08-25 09:00+02' from hist_people d
on conflict (id) do nothing;

insert into public.user_roles (user_id, role, granted_at)
select d.id, 'employee', '2026-08-25 09:00+02' from hist_people d
on conflict (user_id) do nothing;

insert into public.fuel_cards (id, vehicle_id, last4)
select pg_temp.hid(9, v.card_n), v.id, v.card from hist_vehicles v where v.card_n is not null
on conflict (id) do nothing;

-- =====================================================================================================================
-- Rezerwacje, wydania, zwroty, licznik
-- =====================================================================================================================

-- Jako postgres: rezerwacje w przeszłości i status „zwrócona” są dozwolone (triggery progów pomijają właściciela bazy).
insert into public.reservations (id, vehicle_id, user_id, period, purpose, status, created_at, created_by)
select pg_temp.hid(3, s.n), v.id, pg_temp.hid(2, s.person),
       tstzrange(pg_temp.warsaw(s.day, s.t_from), pg_temp.warsaw(s.day, s.t_to), '[)'), s.purpose, 'returned',
       pg_temp.warsaw(s.day, s.t_from) - interval '1 day', pg_temp.hid(2, s.person)
  from hist_sheet s join hist_vehicles v on v.plate = s.plate
 order by s.n
on conflict (id) do nothing;

insert into public.vehicle_usages (id, reservation_id, checked_out_at, checked_out_by, checked_in_at, checked_in_by)
select pg_temp.hid(4, s.n), pg_temp.hid(3, s.n), pg_temp.warsaw(s.day, s.t_from), pg_temp.hid(2, s.person),
       pg_temp.warsaw(s.day, s.t_to), pg_temp.hid(2, s.person)
  from hist_sheet s
 order by s.n
on conflict (id) do nothing;

-- Auta spalinowe: odczyt przy wydaniu id(5, n·10 + 1) i przy zwrocie id(5, n·10 + 2). Tesla: licznik z przejazdów.
insert into public.odometer_readings (id, vehicle_id, usage_id, read_at, km, source, recorded_by)
select pg_temp.hid(5, s.n * 10 + k), v.id, pg_temp.hid(4, s.n),
       case k when 1 then pg_temp.warsaw(s.day, s.t_from) else pg_temp.warsaw(s.day, s.t_to) end,
       case k when 1 then s.km_out else s.km_in end, 'manual', pg_temp.hid(2, s.person)
  from hist_sheet s join hist_vehicles v on v.plate = s.plate cross join (values (1), (2)) x(k)
 where s.kind = 'ice'
 order by s.n, k
on conflict (id) do nothing;

-- =====================================================================================================================
-- Tankowania kartą: przy przekroczeniu kolejnych 450 km licznika, w trakcie rezerwacji (45 min po wydaniu),
-- ilość 450 km × norma ± 3% (średnio zgodna z normą), cena ok. 6,10 zł/l
-- =====================================================================================================================

insert into public.fuel_transactions (id, vehicle_id, card_last4, occurred_at, station, liters, amount_pln, receipt_signature, reservation_id)
select pg_temp.hid(6, s.n), v.id, v.card, pg_temp.warsaw(s.day, s.t_from) + interval '45 minutes',
       (array['Orlen, Rzeszów', 'Shell, Rzeszów', 'BP, Tarnów', 'Orlen, Kraków'])[pg_temp.rnd(s.h, 9) % 4 + 1],
       f.liters, round(f.liters * (5.95 + (pg_temp.rnd(s.h, 8) % 31) / 100.0), 2), p.short_name, pg_temp.hid(3, s.n)
  from hist_sheet s
  join hist_vehicles v on v.plate = s.plate
  join hist_people p on p.n = s.person
  cross join lateral (select round(450 * v.norm / 100 * (0.97 + (pg_temp.rnd(s.h, 7) % 7) / 100.0), 2) as liters) f
 where s.kind = 'ice' and floor(s.km_in / 450) > floor(s.km_out / 450)
 order by s.n
on conflict do nothing;

-- =====================================================================================================================
-- Tesla: dwa przejazdy na rezerwację (tam: 10 min po wydaniu; z powrotem: kończy się 10 min przed zwrotem),
-- ok. 75 km/h; licznik ciągły
-- =====================================================================================================================

insert into public.tesla_drives (id, vehicle_id, external_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km, reservation_id)
select pg_temp.hid(7, s.n * 10 + k), v.id, 'demo-history-drive-' || s.n || '-' || k,
       case k when 1 then pg_temp.warsaw(s.day, s.t_from) + interval '10 minutes'
              else pg_temp.warsaw(s.day, s.t_to) - interval '10 minutes' - make_interval(mins => ceil(d.km2 * 0.8)::int) end,
       case k when 1 then pg_temp.warsaw(s.day, s.t_from) + interval '10 minutes' + make_interval(mins => ceil(d.km1 * 0.8)::int)
              else pg_temp.warsaw(s.day, s.t_to) - interval '10 minutes' end,
       case k when 1 then d.km1 else d.km2 end,
       case k when 1 then s.km_out else s.km_out + d.km1 end,
       case k when 1 then s.km_out + d.km1 else s.km_in end,
       pg_temp.hid(3, s.n)
  from hist_sheet s
  join hist_vehicles v on v.plate = s.plate
  cross join lateral (select floor(s.km / 2) as km1, s.km - floor(s.km / 2) as km2) d
  cross join (values (1), (2)) x(k)
 where s.kind = 'ev'
 order by s.n, k
on conflict (id) do nothing;

-- =====================================================================================================================

-- Licznik użyć celów od nowa z rezerwacji odebranych (jak w migracji phase10_review_fixes; przegląd S-15), żeby
-- kolejność celów w formularzu odpowiadała rezerwacjom, które zostały w bazie. Zmiana samego licznika jest poza
-- dziennikiem.
update public.reservation_purposes p
   set use_count = coalesce(c.n, 0), last_used_at = c.last_at
  from public.reservation_purposes p2
  left join (select lower(btrim(x)) as name, count(*)::int as n, max(r.created_at) as last_at
               from public.reservations r, unnest(string_to_array(r.purpose, ',')) as x
              where r.status in ('in_use', 'returned')
              group by 1) c on c.name = lower(p2.name)
 where p2.id = p.id
   and (p.use_count, p.last_used_at) is distinct from (coalesce(c.n, 0), c.last_at);

-- Kontrola: konta 6 (bez logowania), karty demo 2, rezerwacje = wydania, odczyty = 2 × rezerwacje aut spalinowych,
-- przejazdy = 2 × rezerwacje Tesli; licznik każdego auta kończy się na pierwszym późniejszym odczycie.
-- =====================================================================================================================

select 'konta demo' as dane, count(*)::text as wiersze,
       bool_and(u.banned_until > now() and u.encrypted_password is null and p.is_active = false)::text as uwagi
  from auth.users u join public.profiles p on p.id = u.id where u.id::text like 'd2000000-0000-4000-8000-%'
union all select 'karty demo', count(*)::text, null from public.fuel_cards where id::text like 'd9000000-0000-4000-8000-%'
union all select 'rezerwacje', count(*)::text, null from public.reservations where id::text like 'd3000000-0000-4000-8000-%'
union all select 'wydania i zwroty', count(*)::text, null from public.vehicle_usages where id::text like 'd4000000-0000-4000-8000-%'
union all select 'odczyty licznika', count(*)::text, null from public.odometer_readings where id::text like 'd5000000-0000-4000-8000-%'
union all select 'transakcje kartą', count(*)::text, null from public.fuel_transactions where id::text like 'd6000000-0000-4000-8000-%'
union all select 'przejazdy Tesli', count(*)::text, null from public.tesla_drives where id::text like 'd7000000-0000-4000-8000-%'
union all select 'licznik ' || s.plate, min(s.km_out)::text || ' → ' || max(s.km_in)::text, 'koniec = ' || a.end_km::text
  from hist_sheet s join hist_anchor a on a.plate = s.plate group by s.plate, a.end_km;

commit;
