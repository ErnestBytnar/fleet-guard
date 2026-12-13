-- F6: zapis alertów z silnika reguł (D-007, analiza §4).
--
-- Reguły (lib/rules) to czyste funkcje TS. Uruchamia je serwer kluczem secret (rola service_role), bo muszą widzieć
-- dane wszystkich użytkowników, a RLS pokazuje pracownikowi tylko jego rezerwacje (Z-03). Dlatego:
-- - service_role dostaje SELECT tylko na kolumny potrzebne regułom: bez celu rezerwacji, podpisu z paragonu,
--   autorów wpisów i danych z profiles (stacja zostaje: jest w treści alertu R-02);
-- - alerty zapisuje wyłącznie public.record_alerts(): EXECUTE tylko dla service_role, sprawdzenie roli z tokenu,
--   walidacja szkiców, deduplikacja po dedupe_key (ponowne uruchomienie nie tworzy duplikatu i nie otwiera
--   zamkniętego alertu), paczka atomowa. Bezpośredniego INSERT/UPDATE na alertach service_role nie ma;
-- - zalogowany użytkownik (także admin) nie zapisuje alertów: alert nie może powstać ani zniknąć z ręki osoby,
--   której dotyczy (Z-07). Admin uruchamia reguły przyciskiem, ale zapis robi serwer kluczem secret.
-- Audyt: alerts i alert_people mają trigger audytu od F2; rola w dzienniku: service_role.

grant select (id, plate, name, kind, tank_capacity_l, fuel_norm_l_100km, is_active) on public.vehicles to service_role;
grant select (vehicle_id, last4, is_active) on public.fuel_cards to service_role;
grant select (id, vehicle_id, user_id, period, status, period_set_at) on public.reservations to service_role;
grant select (id, reservation_id, checked_out_at, checked_in_at) on public.vehicle_usages to service_role;
grant select (id, vehicle_id, usage_id, read_at, km, source, voided_at) on public.odometer_readings to service_role;
grant select (id, vehicle_id, card_last4, occurred_at, station, liters, amount_pln) on public.fuel_transactions to service_role;
grant select (id, vehicle_id, started_at, ended_at, distance_km, odometer_start_km, odometer_end_km) on public.tesla_drives to service_role;
grant select (id, vehicle_id, started_at, ended_at, energy_kwh, cost_pln, charger_type) on public.tesla_charges to service_role;
grant select (dedupe_key, status) on public.alerts to service_role;

-- p_alerts: tablica szkiców z lib/rules (AlertDraft):
--   {rule_code, vehicle_id, period_start, period_end (ISO z offsetem), explanation, evidence (obiekt),
--    dedupe_key, people: [{user_id, basis}]}.
-- Zwraca liczbę NOWYCH alertów. Błędny szkic to błąd silnika, nie danych: 22023 i nic nie zostaje zapisane.
create function public.record_alerts(p_alerts jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item     jsonb;
  v_person   jsonb;
  v_start    timestamptz;
  v_end      timestamptz;
  v_alert_id uuid;
  v_inserted integer := 0;
begin
  -- Obrona w głąb: EXECUTE ma tylko service_role, a dodatkowo token musi być tokenem tej roli.
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
  if p_alerts is null or jsonb_typeof(p_alerts) <> 'array' then
    raise exception 'Paczka alertów musi być tablicą.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_alerts) > 2000 then
    raise exception 'Za dużo alertów w jednej paczce.' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_alerts) loop
    if jsonb_typeof(v_item) <> 'object'
       or coalesce(v_item ->> 'rule_code', '') !~ '^R-[0-9]{2}$'
       or coalesce(v_item ->> 'vehicle_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(v_item ->> 'period_start', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$'
       or coalesce(v_item ->> 'period_end', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$'
       or char_length(btrim(coalesce(v_item ->> 'explanation', ''))) not between 1 and 4000
       or jsonb_typeof(coalesce(v_item -> 'evidence', 'null')) <> 'object'
       or char_length(coalesce(v_item ->> 'dedupe_key', '')) not between 1 and 200
       or jsonb_typeof(coalesce(v_item -> 'people', '[]')) <> 'array' then
      raise exception 'Błędny szkic alertu.' using errcode = '22023';
    end if;

    v_start := (v_item ->> 'period_start')::timestamptz;
    v_end := (v_item ->> 'period_end')::timestamptz;
    if v_end <= v_start then
      raise exception 'Okres alertu jest pusty.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.vehicles v where v.id = (v_item ->> 'vehicle_id')::uuid) then
      raise exception 'Nieznane auto w alercie.' using errcode = '22023';
    end if;

    insert into public.alerts (rule_code, vehicle_id, period, explanation, evidence, dedupe_key)
    values (v_item ->> 'rule_code', (v_item ->> 'vehicle_id')::uuid, tstzrange(v_start, v_end, '[)'),
            v_item ->> 'explanation', v_item -> 'evidence', v_item ->> 'dedupe_key')
    on conflict (dedupe_key) do nothing
    returning id into v_alert_id;

    -- Istniejący alert (także zamknięty) zostaje bez zmian, z dotychczasowymi osobami.
    if v_alert_id is null then
      continue;
    end if;
    v_inserted := v_inserted + 1;

    for v_person in select value from jsonb_array_elements(coalesce(v_item -> 'people', '[]')) loop
      if jsonb_typeof(v_person) <> 'object'
         or coalesce(v_person ->> 'user_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or char_length(btrim(coalesce(v_person ->> 'basis', ''))) not between 1 and 200
         or not exists (select 1 from public.profiles p where p.id = (v_person ->> 'user_id')::uuid) then
        raise exception 'Błędna osoba powiązana w alercie.' using errcode = '22023';
      end if;
      insert into public.alert_people (alert_id, user_id, basis)
      values (v_alert_id, (v_person ->> 'user_id')::uuid, v_person ->> 'basis')
      on conflict (alert_id, user_id) do nothing;
    end loop;
  end loop;

  return v_inserted;
exception
  -- Data spoza zakresu, zły format mimo wzorca itp.: ten sam komunikat, bez szczegółów.
  when invalid_datetime_format or datetime_field_overflow or invalid_text_representation then
    raise exception 'Błędny szkic alertu.' using errcode = '22023';
end;
$$;

revoke execute on function public.record_alerts(jsonb) from public, anon, authenticated;
grant execute on function public.record_alerts(jsonb) to service_role;
