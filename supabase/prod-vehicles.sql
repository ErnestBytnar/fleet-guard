-- Auta z treści zadania dla PRODUKCJI. Uruchamiane ręcznie w panelu Supabase (SQL Editor, rola postgres), raz,
-- po wdrożeniu migracji. Nie jest migracją ani seedem: dane floty to dane firmy, nie schemat (seed działa tylko
-- lokalnie). Skrypt jest idempotentny: drugie uruchomienie nic nie zmienia (on conflict do nothing).
--
-- Dane z zadania: Skoda Octavia RZ 1234A (bak 50 l, norma 6,5 l/100 km, karta paliwowa …4417 z przykładu CSV)
-- i Tesla Model 3 RZ 7777E. Zadanie mówi o trzech autach spalinowych, ale opisuje tylko Octavię: dwa pozostałe
-- (Toyota Corolla RZ 2345B, Skoda Fabia RZ 3456C) to te same dane wymyślone co w lokalnym seedzie [Z]: nazwa,
-- numer, bak i norma. Po poznaniu prawdziwych danych firmy admin poprawia je w panelu (zmiana jest w dzienniku).
-- VIN Tesli dochodzi z integracją Tessie (F7). Id nadaje baza (gen_random_uuid, UUID v4).
-- Wymaga migracji D-042 (miejsce postoju, lista celów) i D-044 (typ nadwozia, cena, zużycie Tesli).

begin;

insert into public.vehicles (plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5),
  ('RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0),  -- [Z] wymyślone, jak w seedzie
  ('RZ 3456C', 'Skoda Fabia', 'ice', 45, 5.8)      -- [Z] wymyślone, jak w seedzie
on conflict (plate) do nothing;

insert into public.vehicles (plate, name, kind) values
  ('RZ 7777E', 'Tesla Model 3', 'ev')
on conflict (plate) do nothing;

insert into public.fuel_cards (vehicle_id, last4)
select v.id, '4417' from public.vehicles v where v.plate = 'RZ 1234A'
on conflict (vehicle_id, last4) do nothing;

-- Miejsce postoju (D-042) [Z]: parking firmy w Rzeszowie. Ustawiamy tylko, gdy admin nie wpisał jeszcze swojego,
-- więc drugie uruchomienie niczego nie nadpisuje. Prawdziwe współrzędne parkingu admin poprawia później.
update public.vehicles set parking_lat = 50.0413, parking_lng = 21.999, parking_label = 'Parking firmy, Rzeszów'
 where plate in ('RZ 1234A', 'RZ 2345B', 'RZ 3456C') and parking_lat is null;
update public.vehicles set parking_lat = 50.0413, parking_lng = 21.999, parking_label = 'Parking firmy, Rzeszów (przy ładowarce)'
 where plate = 'RZ 7777E' and parking_lat is null;

-- Lista celów rezerwacji (D-042): cele z treści zadania. Duplikat (bez względu na wielkość liter) pomijamy.
insert into public.reservation_purposes (name) values
  ('Klient w Tarnowie'), ('Klient w Rzeszowie'), ('Oddział firmy'), ('Urząd w Rzeszowie')
on conflict ((lower(name))) do nothing;

-- Dane do /auta i raportu kosztów (D-044) [Z]: typ nadwozia, cena, zużycie Tesli. Tylko puste pola, więc drugie
-- uruchomienie nie nadpisuje zmian admina z /auta. Norma spalania aut spalinowych bez zmian (R-01, R-03).
update public.vehicles set body_type = coalesce(body_type, 'kombi'), fuel_price_pln = coalesce(fuel_price_pln, 6.10) where plate = 'RZ 1234A';
update public.vehicles set body_type = coalesce(body_type, 'sedan'), fuel_price_pln = coalesce(fuel_price_pln, 6.10) where plate = 'RZ 2345B';
update public.vehicles set body_type = coalesce(body_type, 'hatchback'), fuel_price_pln = coalesce(fuel_price_pln, 6.10) where plate = 'RZ 3456C';
update public.vehicles set body_type = coalesce(body_type, 'sedan'), fuel_price_pln = coalesce(fuel_price_pln, 0.80),
                           energy_kwh_100km = coalesce(energy_kwh_100km, 15.0) where plate = 'RZ 7777E';

-- Kontrola: oczekiwane 4 auta (3 spalinowe, Tesla) i karta Octavii.
select v.plate, v.name, v.kind, v.tank_capacity_l, v.fuel_norm_l_100km, v.is_active, v.parking_label, v.body_type, v.energy_kwh_100km, v.fuel_price_pln,
       (select string_agg(c.last4, ', ') from public.fuel_cards c where c.vehicle_id = v.id) as cards
  from public.vehicles v
 order by v.kind, v.name;

commit;
