-- Auta z treści zadania dla PRODUKCJI. Uruchamiane ręcznie w panelu Supabase (SQL Editor, rola postgres), raz,
-- po wdrożeniu migracji. Nie jest migracją ani seedem: dane floty to dane firmy, nie schemat (seed działa tylko
-- lokalnie). Skrypt jest idempotentny: drugie uruchomienie nic nie zmienia (on conflict do nothing).
--
-- Dane z zadania: Skoda Octavia RZ 1234A (bak 50 l, norma 6,5 l/100 km, karta paliwowa …4417 z przykładu CSV)
-- i Tesla Model 3 RZ 7777E. Zadanie mówi o trzech autach spalinowych, ale opisuje tylko Octavię: dwóch pozostałych
-- NIE wymyślamy na produkcji (lokalny seed ma przykładowe [Z]). Uzupełnij je danymi firmy w bloku na końcu.
-- VIN Tesli dochodzi z integracją Tessie (F7). Id nadaje baza (gen_random_uuid, UUID v4).

begin;

insert into public.vehicles (plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
  ('RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5)
on conflict (plate) do nothing;

insert into public.vehicles (plate, name, kind) values
  ('RZ 7777E', 'Tesla Model 3', 'ev')
on conflict (plate) do nothing;

insert into public.fuel_cards (vehicle_id, last4)
select v.id, '4417' from public.vehicles v where v.plate = 'RZ 1234A'
on conflict (vehicle_id, last4) do nothing;

-- Dwa pozostałe auta spalinowe: odkomentuj i wpisz numer rejestracyjny, nazwę, pojemność baku i normę spalania.
-- insert into public.vehicles (plate, name, kind, tank_capacity_l, fuel_norm_l_100km) values
--   ('RZ ?????', '?', 'ice', ?, ?),
--   ('RZ ?????', '?', 'ice', ?, ?)
-- on conflict (plate) do nothing;

-- Kontrola: oczekiwane 2 auta (albo 4 po uzupełnieniu) i karta Octavii.
select v.plate, v.name, v.kind, v.tank_capacity_l, v.fuel_norm_l_100km, v.is_active,
       (select string_agg(c.last4, ', ') from public.fuel_cards c where c.vehicle_id = v.id) as cards
  from public.vehicles v
 order by v.kind, v.name;

commit;
