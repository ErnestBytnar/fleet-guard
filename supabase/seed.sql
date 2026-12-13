-- Dane wyłącznie dla lokalnej bazy: wykonuje je `pnpm supabase db reset`.
-- `supabase db push` seeda nie wykonuje; nigdy nie używaj `db push --include-seed` na produkcji.

-- Rejestracja e-mailem i hasłem dla lokalnych testów API (D-026). W produkcji flaga zostaje wyłączona,
-- więc hook przepuszcza tylko Google.
update private.auth_settings set allow_email_signup = true;

-- Auta z treści zadania: Octavia (bak 50 l, 6,5 l/100 km; numer i karta z przykładu CSV) i Tesla Model 3 (RZ 7777E).
-- Zadanie mówi o trzech autach spalinowych, ale opisuje tylko Octavię: dwa pozostałe to dane przykładowe [Z]
-- (nazwa, numer, bak i norma wymyślone). VIN Tesli dochodzi z integracją Tessie (F7).
-- Rezerwacje, transakcje i przejazdy z tabel zadania dochodzą razem z testem golden (F6).
insert into public.vehicles (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, tessie_vin) values
  ('10000000-0000-4000-8000-000000000001', 'RZ 1234A', 'Skoda Octavia', 'ice', 50, 6.5, null),
  ('10000000-0000-4000-8000-000000000002', 'RZ 2345B', 'Toyota Corolla', 'ice', 50, 6.0, null),
  ('10000000-0000-4000-8000-000000000003', 'RZ 3456C', 'Skoda Fabia', 'ice', 45, 5.8, null),
  ('10000000-0000-4000-8000-000000000004', 'RZ 7777E', 'Tesla Model 3', 'ev', null, null, null);

insert into public.fuel_cards (vehicle_id, last4) values ('10000000-0000-4000-8000-000000000001', '4417');
