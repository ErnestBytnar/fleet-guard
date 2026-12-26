-- D-051: wersja reguły w alercie (etap 2, funkcja 1).
--
-- 1. public.rule_versions: wersje progów reguł wykrywania. Wersja 1 każdej reguły = stałe z kodu (lib/rules, opis
--    parametrów w polu `params` reguły; test API porównuje je z kodem). Wersje są niezmienne: nowa wersja to nowy
--    wiersz (funkcja admina w D-052), bez UPDATE i DELETE także dla właściciela bazy. Czyta admin i księgowość oraz
--    silnik reguł (klucz secret); pracownik nie. Dziennik zmian.
-- 2. alerts.rule_version i alerts.rule_params: z jaką wersją i jakimi progami alert powstał. Stare alerty: wersja 1
--    z jej progami. Kolumny czytelne dla tych samych ról co reszta alertu (RLS bez zmian).
-- 3. record_alerts: wersja ze szkicu (brak = 1, zgodność ze starą aplikacją), progi kopiowane z rule_versions;
--    nieznana wersja = 22023. dedupe_key nie zależy od wersji: zmiana progu nie dubluje alertu.

-- =====================================================================================================================
-- 1. Wersje reguł
-- =====================================================================================================================

create table public.rule_versions (
  id         uuid primary key default gen_random_uuid(),
  rule_code  text not null check (rule_code ~ '^R-[0-9]{2}$'),
  version    integer not null check (version >= 1),
  params     jsonb not null default '{}' check (jsonb_typeof(params) = 'object'),
  comment    text not null check (char_length(btrim(comment)) between 10 and 500),
  created_by uuid default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (rule_code, version)
);

comment on table public.rule_versions is
  'Wersje progów reguł wykrywania (D-051). Aktywna = najwyższa wersja reguły. Wiersze niezmienne.';

alter table public.rule_versions enable row level security;

revoke all on public.rule_versions from anon, authenticated, service_role;
grant select on public.rule_versions to authenticated;
-- Silnik reguł (klucz secret) czyta aktywne progi; service_role omija RLS, więc tylko SELECT.
grant select (rule_code, version, params) on public.rule_versions to service_role;

create policy "admin and accounting read rule versions" on public.rule_versions for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));

create function private.rule_versions_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Wersja reguły jest niezmienna; zapisz nową wersję (% na %).', tg_op, tg_table_name using errcode = '42501';
end;
$$;
revoke execute on function private.rule_versions_immutable() from public, anon, authenticated, service_role;

create trigger rule_versions_audit after insert on public.rule_versions
  for each row execute function private.audit_row_change('id');
create trigger rule_versions_reject_update_delete before update or delete on public.rule_versions
  for each row execute function private.rule_versions_immutable();
create trigger rule_versions_reject_truncate before truncate on public.rule_versions
  for each statement execute function private.rule_versions_immutable();

insert into public.rule_versions (rule_code, version, params, comment) values
  ('R-01', 1, '{"tank_margin_pct": 10, "consumption_margin_l_100km": 1, "min_excess_l": 5}', 'Wersja startowa: progi z analizy (D-019).'),
  ('R-02', 1, '{}', 'Wersja startowa: reguła bez progów.'),
  ('R-03', 1, '{"min_transactions": 3, "min_km": 500, "norm_factor": 1.5}', 'Wersja startowa: progi z analizy (§4).'),
  ('R-04', 1, '{"gap_tolerance_km": 5}', 'Wersja startowa: progi z analizy (§4).'),
  ('R-05', 1, '{"tolerance_km": 2}', 'Wersja startowa: progi z analizy (§4).'),
  ('R-06', 1, '{}', 'Wersja startowa: reguła bez progów.'),
  ('R-07', 1, '{}', 'Wersja startowa: reguła bez progów.'),
  ('R-08', 1, '{}', 'Wersja startowa: reguła bez progów.'),
  ('R-09', 1, '{"tolerance_min": 30}', 'Wersja startowa: tolerancja jak pokrycie (D-034).'),
  ('R-10', 1, '{}', 'Wersja startowa: reguła bez progów.');

-- =====================================================================================================================
-- 2. Wersja i progi w alercie
-- =====================================================================================================================

alter table public.alerts
  add column rule_version integer not null default 1 check (rule_version >= 1),
  add column rule_params  jsonb not null default '{}' check (jsonb_typeof(rule_params) = 'object');

update public.alerts a set rule_params = rv.params
  from public.rule_versions rv
 where rv.rule_code = a.rule_code and rv.version = 1 and a.rule_params is distinct from rv.params;

grant select (rule_version, rule_params) on public.alerts to authenticated;

comment on column public.alerts.rule_version is 'Wersja reguły, z którą alert powstał (D-051); stare alerty: 1.';
comment on column public.alerts.rule_params is 'Progi tej wersji w chwili zapisu (kopia z rule_versions).';

-- =====================================================================================================================
-- 3. Zapis alertów z wersją
-- =====================================================================================================================

create or replace function public.record_alerts(p_alerts jsonb)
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
  v_version  integer;
  v_params   jsonb;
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

    -- Wersja reguły ze szkicu (brak = 1: aplikacja sprzed D-051); progi kopiujemy z rule_versions, nie ze szkicu.
    if v_item ? 'rule_version' and coalesce(v_item ->> 'rule_version', '') !~ '^[1-9][0-9]{0,5}$' then
      raise exception 'Błędna wersja reguły.' using errcode = '22023';
    end if;
    v_version := coalesce((v_item ->> 'rule_version')::integer, 1);
    select rv.params into v_params
      from public.rule_versions rv
     where rv.rule_code = v_item ->> 'rule_code' and rv.version = v_version;
    if v_params is null then
      raise exception 'Nieznana wersja reguły.' using errcode = '22023';
    end if;

    insert into public.alerts (rule_code, vehicle_id, period, explanation, evidence, dedupe_key, rule_version, rule_params)
    values (v_item ->> 'rule_code', (v_item ->> 'vehicle_id')::uuid, tstzrange(v_start, v_end, '[)'),
            v_item ->> 'explanation', v_item -> 'evidence', v_item ->> 'dedupe_key', v_version, v_params)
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

