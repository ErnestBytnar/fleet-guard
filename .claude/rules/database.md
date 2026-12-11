---
paths:
  - "supabase/**"
---
# Reguły dla SQL i Supabase

- Nowa tabela w `public` = w tej samej migracji: `ENABLE ROW LEVEL SECURITY`, polityki dla każdej roli (employee, accounting, admin) i test pgTAP sprawdzający dostęp do swoich i cudzych danych.
- Nie edytuj istniejących migracji. Każda zmiana schematu to nowy plik: `pnpm supabase migration new <nazwa>`.
- Funkcje pomocnicze, funkcje triggerów i `has_role`/`is_active_member` trzymaj w schemacie `private` (nieeksponowanym przez API), z `REVOKE EXECUTE ... FROM public, anon, authenticated`.
- Funkcje wołane przez aplikację przez `/rpc` (np. `admin_set_role`, `vehicle_availability`, `void_odometer_reading`, zamknięcie alertu) są w `public`: `REVOKE EXECUTE ... FROM public, anon`, `GRANT EXECUTE ... TO authenticated`, kontrola roli i `private.is_active_member()` na początku funkcji, wpis na liście dozwolonych meta-testu. Nowa taka funkcja = dopisanie do listy i test, że rola bez uprawnień dostaje błąd (D-017).
- Każda funkcja `SECURITY DEFINER`: `SET search_path = ''` i w pełni kwalifikowane nazwy (`public.reservations`).
- W politykach używaj `(select auth.uid())` zamiast `auth.uid()` i `private.has_role(...)` do sprawdzania ról. Każda polityka sprawdza też `private.is_active_member()` (domena lub zaproszenie + `is_active`).
- Widoki zawsze z `with (security_invoker = true)`.
- Tabele audytowane (reservations, vehicle_usages, odometer_readings, user_roles, invitations, alerts): trigger audytu w tej samej migracji co zmiana.
- `audit_log`: wiersze dopisuje tylko trigger. Bez polityk UPDATE i DELETE; `REVOKE UPDATE, DELETE, TRUNCATE` od anon, authenticated i service_role; triggery `BEFORE UPDATE OR DELETE` (wiersz) i `BEFORE TRUNCATE` (instrukcja) rzucają wyjątek.
- Czas: `timestamptz` i zakresy `tstzrange` w postaci `[)`; nigdy `timestamp` bez strefy.
- Litry i pieniądze: `numeric` z precyzją, nigdy `float`.
- Nie dodawaj tabel do publikacji Realtime. Nie twórz publicznych bucketów Storage.
- `supabase/seed.sql` zawiera dane z treści zadania. Zmiana seeda wymaga aktualizacji testu golden.
- Po zmianie uprawnień uruchom `pnpm supabase test db` i pokaż wynik meta-testów (RLS na wszystkich tabelach, brak funkcji SECURITY DEFINER wołalnych przez anon i authenticated poza listą dozwolonych, widoki z `security_invoker`).
