-- F7: synchronizacja z Tessie (wymagania Tessie, analiza „Tesla: dane i dostęp”, Z-10, Z-14, D-004, D-012).
--
-- Dane z Tessie pobiera serwer (lib/tessie), mapuje allowlistą pól (bez współrzędnych i adresów) i zapisuje kluczem
-- secret przez public.record_tessie_sync(). Dlatego:
-- - service_role nie dostaje INSERT/UPDATE na tabelach Tesli: jedyna ścieżka zapisu to ta funkcja (walidacja,
--   upsert po external_id, przypisanie rezerwacji przez private.covering_reservation, paczka atomowa);
-- - odczyt licznika z /state trafia do odometer_readings jako tesla_api; trigger monotoniczności z F4 działa
--   także tutaj, a odczyt odrzucony przez trigger nie przerywa synchronizacji (status w sync_runs);
-- - historia synchronizacji (sync_runs) jest tylko do odczytu dla admina; pracownik i księgowość jej nie widzą.
--   Kod błędu w historii to krótki identyfikator (np. rate_limited), bez treści odpowiedzi i bez tokenu.

create table public.sync_runs (
  id                uuid primary key default gen_random_uuid(),
  source            text not null default 'tessie' check (source = 'tessie'),
  trigger           text not null check (trigger in ('cron', 'manual')),
  triggered_by      uuid references public.profiles (id),
  vehicle_id        uuid references public.vehicles (id),
  run_at            timestamptz not null default now(),
  status            text not null check (status in ('ok', 'failed')),
  sync_window       tstzrange check (sync_window is null or not isempty(sync_window)),
  drives_new        integer not null default 0 check (drives_new >= 0),
  drives_existing   integer not null default 0 check (drives_existing >= 0),
  charges_new       integer not null default 0 check (charges_new >= 0),
  charges_existing  integer not null default 0 check (charges_existing >= 0),
  records_invalid   integer not null default 0 check (records_invalid >= 0),
  odometer_km       numeric(8, 1) check (odometer_km >= 0),
  odometer_status   text not null default 'none' check (odometer_status in ('none', 'recorded', 'unchanged', 'rejected')),
  error_code        text check (error_code ~ '^[a-z0-9_]{1,40}$'),
  constraint sync_runs_failed_has_error check ((status = 'failed') = (error_code is not null)),
  constraint sync_runs_manual_has_actor check (trigger <> 'manual' or triggered_by is not null)
);

create index sync_runs_run_at_idx on public.sync_runs (run_at desc);

comment on table public.sync_runs is
  'Historia synchronizacji z Tessie. Zapis wyłącznie przez public.record_tessie_sync() (klucz secret); odczyt: admin.';

alter table public.sync_runs enable row level security;
revoke all on table public.sync_runs from public, anon, authenticated, service_role;
grant select on table public.sync_runs to authenticated;

create policy "admin reads sync runs" on public.sync_runs for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));

-- =====================================================================================================================
-- Zapis synchronizacji
-- =====================================================================================================================

-- Moment w JSON: ISO 8601 z offsetem (jak w record_alerts). Inaczej błąd paczki.
create function private.sync_instant(p_value jsonb)
returns timestamptz
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_value) <> 'string'
     or (p_value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$' then
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;
  return (p_value #>> '{}')::timestamptz;
end;
$$;

-- Liczba nieujemna z JSON (km, kWh, zł); null dozwolony tylko, gdy p_nullable.
create function private.sync_number(p_value jsonb, p_max numeric, p_nullable boolean default false)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    if p_nullable then
      return null;
    end if;
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric < 0 or (p_value #>> '{}')::numeric > p_max then
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;
  return (p_value #>> '{}')::numeric;
end;
$$;

revoke execute on function private.sync_instant(jsonb) from public, anon, authenticated, service_role;
revoke execute on function private.sync_number(jsonb, numeric, boolean) from public, anon, authenticated, service_role;

-- p_run (lib/tessie/sync.ts):
--   {trigger: 'cron'|'manual', triggered_by: uuid|null, vin, window_from, window_to, error_code: text|null,
--    records_invalid, drives: [{external_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km}],
--    charges: [{external_id, started_at, ended_at, energy_kwh, cost_pln, charger_type}],
--    reading: {read_at, km} | null}
-- Z error_code: zapisuje tylko nieudane uruchomienie. Bez niego: upsert przejazdów i ładowań po external_id
-- (istniejący wiersz dostaje nowe wartości; zakotwiczony licznik nie jest kasowany przez brak kotwicy), odczyt
-- licznika i wiersz historii. Zwraca wiersz historii jako JSON. Błędna paczka: 22023 i nic nie zostaje zapisane.
create function public.record_tessie_sync(p_run jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trigger   text;
  v_actor     uuid;
  v_vehicle   uuid;
  v_from      timestamptz;
  v_to        timestamptz;
  v_item      jsonb;
  v_ext       text;
  v_start     timestamptz;
  v_end       timestamptz;
  v_inserted  boolean;
  v_drives_new int := 0;
  v_drives_old int := 0;
  v_charges_new int := 0;
  v_charges_old int := 0;
  v_invalid   int;
  v_read_at   timestamptz;
  v_km        numeric;
  v_last_km   numeric;
  v_odo_status text := 'none';
  v_run       public.sync_runs%rowtype;
begin
  -- Obrona w głąb: EXECUTE ma tylko service_role, a dodatkowo token musi być tokenem tej roli.
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
  if p_run is null or jsonb_typeof(p_run) <> 'object' then
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;

  v_trigger := p_run ->> 'trigger';
  if v_trigger is null or v_trigger not in ('cron', 'manual') then
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_run -> 'triggered_by', 'null')) = 'null' then
    v_actor := null;
  elsif coalesce(p_run ->> 'triggered_by', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_actor := (p_run ->> 'triggered_by')::uuid;
    if not exists (select 1 from public.profiles p where p.id = v_actor) then
      raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
    end if;
  else
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;
  if (v_trigger = 'manual') <> (v_actor is not null) then
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;

  v_from := private.sync_instant(p_run -> 'window_from');
  v_to := private.sync_instant(p_run -> 'window_to');
  if v_to <= v_from or v_to - v_from > interval '400 days' then
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;
  v_invalid := private.sync_number(coalesce(p_run -> 'records_invalid', '0'), 100000)::int;

  -- Dwie synchronizacje naraz (cron i przycisk) idą jedna po drugiej.
  perform pg_advisory_xact_lock(hashtext('public.record_tessie_sync'));

  -- Nieudana synchronizacja (błąd HTTP, limit zapytań, brak konfiguracji): tylko wpis w historii.
  if jsonb_typeof(coalesce(p_run -> 'error_code', 'null')) <> 'null' then
    if coalesce(p_run ->> 'error_code', '') !~ '^[a-z0-9_]{1,40}$' then
      raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
    end if;
    insert into public.sync_runs (trigger, triggered_by, status, sync_window, records_invalid, error_code)
    values (v_trigger, v_actor, 'failed', tstzrange(v_from, v_to, '[)'), v_invalid, p_run ->> 'error_code')
    returning * into v_run;
    return to_jsonb(v_run);
  end if;

  if jsonb_typeof(coalesce(p_run -> 'drives', 'null')) <> 'array'
     or jsonb_typeof(coalesce(p_run -> 'charges', 'null')) <> 'array'
     or jsonb_array_length(p_run -> 'drives') > 5000
     or jsonb_array_length(p_run -> 'charges') > 5000 then
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;

  -- Auto po VIN; nieznany VIN to błąd konfiguracji, nie danych: zapis w historii zamiast wyjątku.
  select v.id into v_vehicle from public.vehicles v
   where v.tessie_vin = p_run ->> 'vin' and v.kind = 'ev';
  if v_vehicle is null then
    insert into public.sync_runs (trigger, triggered_by, status, sync_window, records_invalid, error_code)
    values (v_trigger, v_actor, 'failed', tstzrange(v_from, v_to, '[)'), v_invalid, 'unknown_vin')
    returning * into v_run;
    return to_jsonb(v_run);
  end if;

  for v_item in select value from jsonb_array_elements(p_run -> 'drives') loop
    v_ext := v_item ->> 'external_id';
    if jsonb_typeof(v_item) <> 'object' or coalesce(v_ext, '') !~ '^[A-Za-z0-9_-]{1,100}$' then
      raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
    end if;
    v_start := private.sync_instant(v_item -> 'started_at');
    v_end := private.sync_instant(v_item -> 'ended_at');
    if v_end < v_start then
      raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
    end if;

    insert into public.tesla_drives as d
      (vehicle_id, external_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km, reservation_id)
    values (v_vehicle, v_ext, v_start, v_end,
            private.sync_number(v_item -> 'distance_km', 2000),
            private.sync_number(v_item -> 'odometer_start_km', 9999999, true),
            private.sync_number(v_item -> 'odometer_end_km', 9999999, true),
            private.covering_reservation(v_vehicle, v_start))
    on conflict (external_id) do update
      set started_at = excluded.started_at,
          ended_at = excluded.ended_at,
          distance_km = excluded.distance_km,
          odometer_start_km = coalesce(excluded.odometer_start_km, d.odometer_start_km),
          odometer_end_km = coalesce(excluded.odometer_end_km, d.odometer_end_km),
          reservation_id = excluded.reservation_id
      where d.vehicle_id = excluded.vehicle_id
    returning (xmax = 0) into v_inserted;
    if v_inserted is null then
      -- Ten sam identyfikator przy innym aucie: dane niespójne, cała paczka odrzucona.
      raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
    end if;
    if v_inserted then v_drives_new := v_drives_new + 1; else v_drives_old := v_drives_old + 1; end if;
  end loop;

  for v_item in select value from jsonb_array_elements(p_run -> 'charges') loop
    v_ext := v_item ->> 'external_id';
    if jsonb_typeof(v_item) <> 'object' or coalesce(v_ext, '') !~ '^[A-Za-z0-9_-]{1,100}$'
       or coalesce(v_item ->> 'charger_type', '') not in ('company', 'supercharger', 'other') then
      raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
    end if;
    v_start := private.sync_instant(v_item -> 'started_at');
    v_end := private.sync_instant(v_item -> 'ended_at');
    if v_end < v_start then
      raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
    end if;

    insert into public.tesla_charges as c
      (vehicle_id, external_id, started_at, ended_at, energy_kwh, cost_pln, charger_type, reservation_id)
    values (v_vehicle, v_ext, v_start, v_end,
            private.sync_number(v_item -> 'energy_kwh', 500),
            private.sync_number(v_item -> 'cost_pln', 100000, true),
            (v_item ->> 'charger_type')::public.charger_type,
            private.covering_reservation(v_vehicle, v_start))
    on conflict (external_id) do update
      set started_at = excluded.started_at,
          ended_at = excluded.ended_at,
          energy_kwh = excluded.energy_kwh,
          cost_pln = excluded.cost_pln,
          charger_type = excluded.charger_type,
          reservation_id = excluded.reservation_id
      where c.vehicle_id = excluded.vehicle_id
    returning (xmax = 0) into v_inserted;
    if v_inserted is null then
      raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
    end if;
    if v_inserted then v_charges_new := v_charges_new + 1; else v_charges_old := v_charges_old + 1; end if;
  end loop;

  -- Odczyt licznika z /state (już w km). Ten sam stan co ostatni odczyt z API: bez nowego wiersza.
  if jsonb_typeof(coalesce(p_run -> 'reading', 'null')) = 'object' then
    v_read_at := private.sync_instant(p_run -> 'reading' -> 'read_at');
    v_km := round(private.sync_number(p_run -> 'reading' -> 'km', 9999999), 1);
    select o.km into v_last_km from public.odometer_readings o
     where o.vehicle_id = v_vehicle and o.source = 'tesla_api' and o.voided_at is null
     order by o.read_at desc limit 1;
    if v_last_km = v_km then
      v_odo_status := 'unchanged';
    else
      begin
        insert into public.odometer_readings (vehicle_id, read_at, km, source)
        values (v_vehicle, v_read_at, v_km, 'tesla_api');
        v_odo_status := 'recorded';
      exception
        -- Spadek licznika, odczyt niższy niż późniejszy, przyrost ponad limit, odczyt z przyszłości (F4):
        -- odczyt nie trafia do łańcucha, reszta synchronizacji zostaje. Status widać w historii.
        when sqlstate 'FG021' or sqlstate 'FG022' or sqlstate 'FG023' or sqlstate 'FG025' then
          v_odo_status := 'rejected';
      end;
    end if;
  elsif jsonb_typeof(coalesce(p_run -> 'reading', 'null')) <> 'null' then
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
  end if;

  insert into public.sync_runs (trigger, triggered_by, vehicle_id, status, sync_window, drives_new, drives_existing,
                                charges_new, charges_existing, records_invalid, odometer_km, odometer_status)
  values (v_trigger, v_actor, v_vehicle, 'ok', tstzrange(v_from, v_to, '[)'), v_drives_new, v_drives_old,
          v_charges_new, v_charges_old, v_invalid, v_km, v_odo_status)
  returning * into v_run;
  return to_jsonb(v_run);
exception
  when invalid_datetime_format or datetime_field_overflow or invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Błędna paczka synchronizacji.' using errcode = '22023';
end;
$$;

revoke execute on function public.record_tessie_sync(jsonb) from public, anon, authenticated;
grant execute on function public.record_tessie_sync(jsonb) to service_role;
