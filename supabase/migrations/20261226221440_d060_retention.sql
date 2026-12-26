-- D-060: retencja danych przez pseudonimizację (etap 2, funkcja 7 polecenia). NIEODWRACALNA.
-- Ta migracja zostawia retencję WYŁĄCZONĄ (enabled = false). Włączenie na produkcji to osobna decyzja właściciela
-- (RUNBOOK „Retencja”), nie część wdrożenia.
--
-- Dane starsze niż okres (domyślnie 24 miesiące, najmniej 13: reguły patrzą 3 miesiące wstecz, raporty roczne 12):
--   fuel_transactions: stacja → „—”, receipt_signature → null, reservation_id → null;
--   tesla_drives, tesla_charges: reservation_id → null, początek i koniec → początek dnia (Europe/Warsaw);
--   odometer_readings: recorded_by → null (voided_by zostaje: jest związany z datą i powodem unieważnienia).
-- Zostają kwoty, litry, km, energia, auto i dzień, więc sumy raportów się nie zmieniają.
-- Pomijamy wiersz wskazany w dowodach otwartego alertu albo alertu w otwartej sprawie.
-- Nie ruszamy rezerwacji (decyzja przy planie etapu 2) ani dziennika zmian (znane ograniczenie, SECURITY.md).
--
-- public.retention_settings: jeden wiersz; zmienia admin przez public.set_retention() z komentarzem; dziennik zmian.
-- public.retention_preview(): admin, liczby według tabel i miesięcy, bez zmian (tryb próbny).
-- public.run_retention(): tylko service_role (nocny cron); przy enabled = false nic nie robi; wynik w retention_runs.

-- =====================================================================================================================
-- Ustawienia i rejestr przebiegów
-- =====================================================================================================================

create table public.retention_settings (
  id         boolean primary key default true check (id),
  enabled    boolean not null default false,
  months     integer not null default 24 check (months between 13 and 120),
  comment    text not null default 'Ustawienia początkowe: retencja wyłączona.' check (char_length(comment) between 10 and 500),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id)
);
insert into public.retention_settings (id) values (true);
comment on table public.retention_settings is 'Retencja (D-060): jeden wiersz. Zmiana tylko przez public.set_retention() (admin, komentarz).';

create table public.retention_runs (
  id      uuid primary key default gen_random_uuid(),
  run_at  timestamptz not null default now(),
  months  integer not null,
  cutoff  timestamptz not null,
  result  jsonb not null
);
comment on table public.retention_runs is 'Przebiegi retencji z crona (D-060): okres, granica i liczby zmienionych wierszy.';

alter table public.retention_settings enable row level security;
alter table public.retention_runs enable row level security;
revoke all on public.retention_settings, public.retention_runs from anon, authenticated, service_role;
grant select on public.retention_settings, public.retention_runs to authenticated;
create policy "admin reads retention settings" on public.retention_settings for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));
create policy "admin reads retention runs" on public.retention_runs for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));

create trigger retention_settings_audit after insert or update or delete on public.retention_settings
  for each row execute function private.audit_row_change('id');
create trigger retention_settings_reject_truncate before truncate on public.retention_settings
  for each statement execute function private.audit_reject_change();
create trigger retention_runs_audit after insert or update or delete on public.retention_runs
  for each row execute function private.audit_row_change('id');
create trigger retention_runs_reject_truncate before truncate on public.retention_runs
  for each statement execute function private.audit_reject_change();

-- =====================================================================================================================
-- Wyjątek w niezmienności odczytów: przy fladze retencji wolno tylko usunąć autora (recorded_by → null).
-- Flagę ustawia wyłącznie private.apply_retention (zmienna transakcji; PostgREST nie wywołuje set_config).
-- =====================================================================================================================

create or replace function private.odometer_readings_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('fleet_guard.retention', true), '') = '1'
     and old.recorded_by is not null and new.recorded_by is null
     and (to_jsonb(new) - 'recorded_by') = (to_jsonb(old) - 'recorded_by') then
    return new;
  end if;
  if old.voided_at is not null
     or new.voided_at is null
     or (to_jsonb(new) - array['voided_reason', 'voided_at', 'voided_by'])
        <> (to_jsonb(old) - array['voided_reason', 'voided_at', 'voided_by']) then
    raise exception 'Odczyt licznika jest niezmienny; administrator może go raz unieważnić.' using errcode = 'FG024';
  end if;
  return new;
end;
$$;

-- =====================================================================================================================
-- Dziennik zmian przy retencji: bez starych wartości. Zwykły trigger zapisałby w old_data pełny wiersz (stację,
-- paragon) z dzisiejszą datą, a dziennika nie da się poprawić (łańcuch skrótów), więc pseudonimizacja byłaby pozorna.
-- Przy fladze retencji wpis UPDATE zawiera tylko nazwy zmienionych kolumn: old_data = {kolumna: "retencja D-060"},
-- new_data = {kolumna: nowa wartość}. Wpis dalej jest w łańcuchu (kto, kiedy, który wiersz). Reszta bez zmian.
-- =====================================================================================================================

create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old     jsonb;
  v_new     jsonb;
  v_at      timestamptz := now();
  v_actor   uuid := auth.uid();
  v_role    text := coalesce(nullif(auth.jwt() ->> 'role', ''), session_user::text);
  v_row_id  text;
  v_prev    bytea;
  v_hash    bytea;
  v_id      bigint;
  v_changed text[];
begin
  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  v_row_id := coalesce(v_new, v_old) ->> coalesce(tg_argv[0], 'id');
  -- D-046: kolumna, której nie zapisujemy w dzienniku (np. skrót tokenu QR).
  if tg_nargs > 1 then
    v_old := v_old - tg_argv[1];
    v_new := v_new - tg_argv[1];
  end if;
  if tg_op = 'UPDATE' and v_old = v_new then
    return null;
  end if;
  -- D-060: retencja zapisuje tylko nazwy zmienionych kolumn i nowe wartości, bez starych.
  if tg_op = 'UPDATE' and coalesce(current_setting('fleet_guard.retention', true), '') = '1' then
    select array_agg(e.key) into v_changed from jsonb_each(v_new) e where (v_old -> e.key) is distinct from e.value;
    select jsonb_object_agg(k, 'retencja D-060') into v_old from unnest(v_changed) k;
    v_new := (select jsonb_object_agg(k, v_new -> k) from unnest(v_changed) k);
  end if;

  select h.last_hash into v_prev from private.audit_chain_head h for update;
  v_hash := private.audit_hash(v_prev, v_at, v_actor, v_role, tg_table_name, tg_op, v_row_id, v_old, v_new);

  insert into public.audit_log (occurred_at, actor_id, actor_role, table_name, operation, row_id, old_data, new_data, prev_hash, hash)
  values (v_at, v_actor, v_role, tg_table_name, tg_op, v_row_id, v_old, v_new, v_prev, v_hash)
  returning id into v_id;

  update private.audit_chain_head set last_id = v_id, last_hash = v_hash where id;
  return null;
end;
$$;

-- =====================================================================================================================
-- Pseudonimizacja
-- =====================================================================================================================

-- Identyfikatory zablokowane: wskazane w dowodach otwartego alertu albo alertu w otwartej sprawie.
create function private.retention_blocked_ids()
returns table (id text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct x.id
    from public.alerts a
    cross join lateral (
      select jsonb_array_elements_text(coalesce(a.evidence -> k, '[]')) as id
        from unnest(array['transaction_ids', 'reading_ids', 'drive_ids', 'charge_ids', 'usage_ids']) k
       where jsonb_typeof(coalesce(a.evidence -> k, '[]')) = 'array'
    ) x
   where a.status = 'open'
      or exists (select 1 from public.case_alerts ca join public.cases c on c.id = ca.case_id
                  where ca.alert_id = a.id and c.status = 'open')
$$;
revoke execute on function private.retention_blocked_ids() from public, anon, authenticated, service_role;

create function private.apply_retention(p_dry_run boolean, p_now timestamptz, p_months integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cutoff  timestamptz := p_now - make_interval(months => p_months);
  v_block   text[];
  v_tx      uuid[];
  v_drives  uuid[];
  v_charges uuid[];
  v_reads   uuid[];
  v_tables  jsonb;
  v_blocked integer;
begin
  if p_months is null or p_months < 13 or p_months > 120 then
    raise exception 'Okres retencji: od 13 do 120 miesięcy.' using errcode = '22023';
  end if;

  select coalesce(array_agg(b.id), '{}') into v_block from private.retention_blocked_ids() b;

  -- Kandydaci: wiersze starsze niż granica, z danymi do usunięcia, bez blokady (tablice id, bez tabel tymczasowych).
  select coalesce(array_agg(t.id), '{}') into v_tx
    from public.fuel_transactions t
   where t.occurred_at < v_cutoff
     and (t.station <> '—' or t.receipt_signature is not null or t.reservation_id is not null)
     and not (t.id::text = any (v_block));
  select coalesce(array_agg(d.id), '{}') into v_drives
    from public.tesla_drives d
   where d.started_at < v_cutoff
     and (d.reservation_id is not null
          or d.started_at <> date_trunc('day', d.started_at at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw'
          or d.ended_at <> date_trunc('day', d.ended_at at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw')
     and not (d.id::text = any (v_block));
  select coalesce(array_agg(c.id), '{}') into v_charges
    from public.tesla_charges c
   where c.started_at < v_cutoff
     and (c.reservation_id is not null
          or c.started_at <> date_trunc('day', c.started_at at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw'
          or c.ended_at <> date_trunc('day', c.ended_at at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw')
     and not (c.id::text = any (v_block));
  select coalesce(array_agg(o.id), '{}') into v_reads
    from public.odometer_readings o
   where o.read_at < v_cutoff and o.recorded_by is not null
     and not (o.id::text = any (v_block));

  select count(*) into v_blocked
    from unnest(v_block) b(id)
   where exists (select 1 from public.fuel_transactions t where t.id::text = b.id and t.occurred_at < v_cutoff)
      or exists (select 1 from public.tesla_drives d where d.id::text = b.id and d.started_at < v_cutoff)
      or exists (select 1 from public.tesla_charges c where c.id::text = b.id and c.started_at < v_cutoff)
      or exists (select 1 from public.odometer_readings o where o.id::text = b.id and o.read_at < v_cutoff);

  -- Liczby według tabel i miesięcy (przed zmianą; miesiąc się nie zmienia, bo czas zaokrąglamy do dnia).
  with rows as (
    select 'fuel_transactions' as tbl, to_char(t.occurred_at at time zone 'Europe/Warsaw', 'YYYY-MM') as month
      from public.fuel_transactions t where t.id = any (v_tx)
    union all
    select 'tesla_drives', to_char(d.started_at at time zone 'Europe/Warsaw', 'YYYY-MM') from public.tesla_drives d where d.id = any (v_drives)
    union all
    select 'tesla_charges', to_char(c.started_at at time zone 'Europe/Warsaw', 'YYYY-MM') from public.tesla_charges c where c.id = any (v_charges)
    union all
    select 'odometer_readings', to_char(o.read_at at time zone 'Europe/Warsaw', 'YYYY-MM') from public.odometer_readings o where o.id = any (v_reads)
  ), by_month as (
    select tbl, month, count(*) as n from rows group by tbl, month
  )
  select coalesce(jsonb_object_agg(tbl, jsonb_build_object('rows', total, 'months', months)), '{}')
    into v_tables
    from (select tbl, sum(n) as total, jsonb_object_agg(month, n) as months from by_month group by tbl) s;

  if not p_dry_run then
    perform set_config('fleet_guard.retention', '1', true);
    update public.fuel_transactions t set station = '—', receipt_signature = null, reservation_id = null
     where t.id = any (v_tx);
    update public.tesla_drives d
       set reservation_id = null,
           started_at = date_trunc('day', d.started_at at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw',
           ended_at = date_trunc('day', d.ended_at at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw'
     where d.id = any (v_drives);
    update public.tesla_charges c
       set reservation_id = null,
           started_at = date_trunc('day', c.started_at at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw',
           ended_at = date_trunc('day', c.ended_at at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw'
     where c.id = any (v_charges);
    update public.odometer_readings o set recorded_by = null
     where o.id = any (v_reads);
    perform set_config('fleet_guard.retention', '', true);
  end if;

  return jsonb_build_object('dry_run', p_dry_run, 'months', p_months, 'cutoff', v_cutoff, 'blocked', v_blocked, 'tables', v_tables);
end;
$$;
revoke execute on function private.apply_retention(boolean, timestamptz, integer) from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- Funkcje wołane przez API
-- =====================================================================================================================

create function public.set_retention(p_enabled boolean, p_months integer, p_comment text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comment text := btrim(p_comment);
begin
  perform private.require_admin();
  if p_enabled is null or p_months is null or p_months < 13 or p_months > 120 then
    raise exception 'Okres retencji: od 13 do 120 miesięcy.' using errcode = '22023';
  end if;
  if v_comment is null or char_length(v_comment) not between 10 and 500 then
    raise exception 'Komentarz: od 10 do 500 znaków.' using errcode = '22023';
  end if;
  update public.retention_settings
     set enabled = p_enabled, months = p_months, comment = v_comment, updated_at = now(), updated_by = auth.uid()
   where id;
end;
$$;
revoke execute on function public.set_retention(boolean, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.set_retention(boolean, integer, text) to authenticated;

create function public.retention_preview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_months integer;
begin
  perform private.require_admin();
  select s.months into v_months from public.retention_settings s where s.id;
  return private.apply_retention(true, now(), v_months);
end;
$$;
revoke execute on function public.retention_preview() from public, anon, authenticated, service_role;
grant execute on function public.retention_preview() to authenticated;

create function public.run_retention()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.retention_settings;
  v_result   jsonb;
begin
  select * into v_settings from public.retention_settings s where s.id for update;
  if not v_settings.enabled then
    return jsonb_build_object('enabled', false);
  end if;
  v_result := private.apply_retention(false, now(), v_settings.months);
  insert into public.retention_runs (months, cutoff, result) values (v_settings.months, (v_result ->> 'cutoff')::timestamptz, v_result);
  return jsonb_build_object('enabled', true) || v_result;
end;
$$;
revoke execute on function public.run_retention() from public, anon, authenticated, service_role;
grant execute on function public.run_retention() to service_role;
