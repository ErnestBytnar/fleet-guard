-- D-044: zarządzanie autami (/auta), zdjęcia aut i dane do raportu kosztów.
--
-- 1. vehicles: typ nadwozia, zużycie energii kWh/100 km (tylko elektryczne; spalinowe dalej fuel_norm_l_100km, tę samą
--    normę czytają R-01 i R-03: zmiana na /auta zmienia ich wynik dla auta, stałe reguł bez zmian), cena paliwa
--    lub energii (zł za l albo kWh), ścieżka zdjęcia. Zapis tylko admin (istniejące polityki), w tym numer
--    rejestracyjny (unikalny od F3). Rodzaju (kind) nie zmienia nikt: zmiana spalinowe/elektryczne psuje historię.
--    Zmiany w dzienniku (trigger vehicles_audit z F3).
-- 2. Dezaktywacja zamiast usuwania: odrzucona, gdy auto ma przyszłą albo trwającą rezerwację albo jest wydane
--    (FG031). Rezerwację nieaktywnego auta odrzuca już RLS (przegląd F3, D5).
-- 3. Storage: prywatny bucket vehicle-photos (3 MB, JPG/PNG/WebP), odczyt (podpisane URL) dla aktywnych członków,
--    zapis i usuwanie tylko admin. Tylko gdy schemat Storage istnieje (CI startuje bez usługi Storage).

-- =====================================================================================================================
-- 1. Kolumny aut
-- =====================================================================================================================

create type public.vehicle_body_type as enum ('sedan', 'kombi', 'hatchback', 'suv', 'van');

alter table public.vehicles
  add column body_type        public.vehicle_body_type,
  add column energy_kwh_100km numeric(4, 1) check (energy_kwh_100km > 0),
  add column fuel_price_pln   numeric(6, 2) check (fuel_price_pln > 0),
  add column photo_path       text check (
    photo_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
  ),
  add constraint vehicles_energy_only_ev check (kind = 'ev' or energy_kwh_100km is null);

comment on column public.vehicles.fuel_price_pln is
  'Cena paliwa (zł/l) albo energii (zł/kWh) do szacunku kosztów (D-044). Bieżąca, bez historii cen.';
comment on column public.vehicles.photo_path is
  'Obiekt w prywatnym buckecie vehicle-photos: <id auta>/<uuid>.<jpg|png|webp> (D-044).';

grant insert (body_type, energy_kwh_100km, fuel_price_pln, photo_path) on public.vehicles to authenticated;
grant update (plate, body_type, energy_kwh_100km, fuel_price_pln, photo_path) on public.vehicles to authenticated;

-- =====================================================================================================================
-- 2. Dezaktywacja
-- =====================================================================================================================

create function private.vehicles_deactivation_guard() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_active and not new.is_active and exists (
       select 1 from public.reservations r
        where r.vehicle_id = new.id
          and (r.status = 'in_use'
               or (r.status = 'booked' and r.released_at is null and upper(r.period) > now()))) then
    raise exception 'Auto ma przyszłą albo trwającą rezerwację; nie można go wyłączyć.' using errcode = 'FG031';
  end if;
  return new;
end;
$$;
revoke execute on function private.vehicles_deactivation_guard() from public, anon, authenticated, service_role;

create trigger vehicles_deactivation_guard before update of is_active on public.vehicles
  for each row execute function private.vehicles_deactivation_guard();

-- =====================================================================================================================
-- 3. Storage: prywatny bucket na zdjęcia aut
-- =====================================================================================================================

do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'Brak schematu storage: bucket vehicle-photos pominięty.';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('vehicle-photos', 'vehicle-photos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update
    set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  execute $p$
    create policy "member reads vehicle photos" on storage.objects for select to authenticated
      using (bucket_id = 'vehicle-photos' and (select private.is_active_member()))
  $p$;
  execute $p$
    create policy "admin uploads vehicle photos" on storage.objects for insert to authenticated
      with check (bucket_id = 'vehicle-photos' and (select private.is_active_member()) and (select private.has_role('admin')))
  $p$;
  execute $p$
    create policy "admin deletes vehicle photos" on storage.objects for delete to authenticated
      using (bucket_id = 'vehicle-photos' and (select private.is_active_member()) and (select private.has_role('admin')))
  $p$;
end;
$$;
