-- Poprawki po przeglądzie bezpieczeństwa etapu 2 (D-061). Migracje D-051–D-060 bez zmian (nowy plik).
-- S-1: skrót eksportu PDF zapisuje tylko serwer: public.complete_case_export() z EXECUTE dla service_role; sesja
--      admina traci UPDATE (sha256, pages). Inaczej admin mógł zapisać skrót podrobionego pliku przez REST,
--      a weryfikacja potwierdziłaby fałszywkę jako „wygenerowaną przez Fleet Guard”.
-- N-1: mark_alert_explanations_seen odrzuca admina powiązanego z alertem (jak close_alert, Z-07).
-- N-2: potwierdzenie dotyczy pokazanej wersji: wariant z p_seen_through (największe updated_at na stronie);
--      wyjaśnienie zmienione później blokuje zamknięcie (FG033) i nie jest oznaczane.
-- I-1: wyjątek dziennika przy retencji tylko dla czterech tabel i kolumn pseudonimizowanych.
-- I-3: run_retention i record_rule_run sprawdzają rolę service_role z tokenu (jak record_alerts).
-- I-5: tytuł i opis zamkniętej sprawy bez zmian.

-- =====================================================================================================================
-- S-1: skrót eksportu tylko przez serwer
-- =====================================================================================================================

revoke update on public.case_exports from authenticated;
drop policy "admin completes case export" on public.case_exports;

create or replace function private.case_exports_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.generated_at := now();
    new.sha256 := null;
    new.pages := null;
    return new;
  end if;
  if coalesce(current_setting('fleet_guard.case_export', true), '') <> '1' then
    raise exception 'Skrót eksportu zapisuje tylko serwer.' using errcode = '42501';
  end if;
  if old.sha256 is not null then
    raise exception 'Skrót eksportu jest już zapisany.' using errcode = '42501';
  end if;
  new.case_id := old.case_id;
  new.generated_by := old.generated_by;
  new.generated_at := old.generated_at;
  return new;
end;
$$;

create function public.complete_case_export(p_export_id uuid, p_generated_by uuid, p_sha256 text, p_pages integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Tylko serwer.' using errcode = '42501';
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or p_pages is null or p_pages < 1 then
    raise exception 'Skrót SHA-256 i liczba stron.' using errcode = '22023';
  end if;
  perform 1 from public.case_exports e where e.id = p_export_id and e.generated_by = p_generated_by and e.sha256 is null for update;
  if not found then
    raise exception 'Nie ma nieukończonego eksportu tego autora.' using errcode = '42501';
  end if;
  perform set_config('fleet_guard.case_export', '1', true);
  update public.case_exports set sha256 = p_sha256, pages = p_pages where id = p_export_id;
  perform set_config('fleet_guard.case_export', '', true);
end;
$$;
revoke execute on function public.complete_case_export(uuid, uuid, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.complete_case_export(uuid, uuid, text, integer) to service_role;

-- =====================================================================================================================
-- N-1, N-2: przeczytanie i zamknięcie z wersją
-- =====================================================================================================================

create function public.mark_alert_explanations_seen(p_alert_id uuid, p_seen_through timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.require_admin();
  if exists (select 1 from public.alert_people ap where ap.alert_id = p_alert_id and ap.user_id = (select auth.uid())) then
    raise exception 'Alert dotyczy Ciebie: wyjaśnienia oznacza inny administrator.' using errcode = '42501';
  end if;
  perform set_config('fleet_guard.marking_seen', '1', true);
  update public.alert_explanations e
     set seen_at = now(), seen_by = auth.uid()
   where e.alert_id = p_alert_id and e.seen_at is null
     and (p_seen_through is null or e.updated_at <= p_seen_through);
  get diagnostics v_count = row_count;
  perform set_config('fleet_guard.marking_seen', '', true);
  return v_count;
end;
$$;
revoke execute on function public.mark_alert_explanations_seen(uuid, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.mark_alert_explanations_seen(uuid, timestamptz) to authenticated;

-- Stara sygnatura: bez wersji (wszystkie nieprzeczytane), z kontrolą N-1.
create or replace function public.mark_alert_explanations_seen(p_alert_id uuid)
returns integer
language sql
security definer
set search_path = ''
as $$
  select public.mark_alert_explanations_seen(p_alert_id, null::timestamptz)
$$;

create function public.close_alert(p_alert_id uuid, p_comment text, p_ack_explanations boolean, p_seen_through timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comment text := btrim(p_comment);
begin
  perform private.require_admin();
  if v_comment is null or char_length(v_comment) not between 10 and 2000 then
    raise exception 'Komentarz: od 10 do 2000 znaków.' using errcode = '22023';
  end if;

  perform 1 from public.alerts a where a.id = p_alert_id and a.status = 'open' for update;
  if not found then
    raise exception 'Nie ma otwartego alertu o tym identyfikatorze.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.alert_people ap where ap.alert_id = p_alert_id and ap.user_id = (select auth.uid())) then
    raise exception 'Alert dotyczy Ciebie: zamknąć go musi inny administrator.' using errcode = '42501';
  end if;
  if exists (select 1 from public.alert_explanations e where e.alert_id = p_alert_id and e.seen_at is null) then
    if not coalesce(p_ack_explanations, false)
       or exists (select 1 from public.alert_explanations e
                   where e.alert_id = p_alert_id and e.seen_at is null and p_seen_through is not null and e.updated_at > p_seen_through) then
      raise exception 'Alert ma nieprzeczytane wyjaśnienie osoby powiązanej. Przeczytaj je i potwierdź.' using errcode = 'FG033';
    end if;
    perform public.mark_alert_explanations_seen(p_alert_id, p_seen_through);
  end if;

  update public.alerts
     set status = 'closed', closed_at = now(), closed_by = (select auth.uid()), close_comment = v_comment
   where id = p_alert_id;
end;
$$;
revoke execute on function public.close_alert(uuid, text, boolean, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.close_alert(uuid, text, boolean, timestamptz) to authenticated;

-- Sygnatura D-054: bez wersji.
create or replace function public.close_alert(p_alert_id uuid, p_comment text, p_ack_explanations boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.close_alert(p_alert_id, p_comment, p_ack_explanations, null::timestamptz)
$$;

-- =====================================================================================================================
-- I-1: wyjątek dziennika przy retencji tylko dla kolumn pseudonimizowanych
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
  v_allowed text[];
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
  -- D-060/D-061: retencja zapisuje tylko nazwy zmienionych kolumn i nowe wartości, bez starych; wyłącznie gdy
  -- zmieniły się tylko kolumny pseudonimizowane danej tabeli.
  if tg_op = 'UPDATE' and coalesce(current_setting('fleet_guard.retention', true), '') = '1' then
    v_allowed := case tg_table_name
      when 'fuel_transactions' then array['station', 'receipt_signature', 'reservation_id']
      when 'tesla_drives' then array['reservation_id', 'started_at', 'ended_at']
      when 'tesla_charges' then array['reservation_id', 'started_at', 'ended_at']
      when 'odometer_readings' then array['recorded_by']
    end;
    select array_agg(e.key) into v_changed from jsonb_each(v_new) e where (v_old -> e.key) is distinct from e.value;
    if v_allowed is not null and v_changed <@ v_allowed then
      select jsonb_object_agg(k, 'retencja D-060') into v_old from unnest(v_changed) k;
      v_new := (select jsonb_object_agg(k, v_new -> k) from unnest(v_changed) k);
    end if;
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
-- I-3: rola z tokenu w funkcjach serwera
-- =====================================================================================================================

create or replace function public.record_rule_run(
  p_trigger text, p_started_at timestamptz, p_evaluated integer, p_inserted integer, p_status text, p_error_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Tylko serwer.' using errcode = '42501';
  end if;
  if p_trigger is null or p_trigger not in ('import', 'return', 'button', 'tessie', 'cron') then
    raise exception 'Nieznany wyzwalacz.' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('ok', 'failed') then
    raise exception 'Stan: ok albo failed.' using errcode = '22023';
  end if;
  if coalesce(p_evaluated, -1) < 0 or coalesce(p_inserted, -1) < 0 then
    raise exception 'Liczby nieujemne.' using errcode = '22023';
  end if;
  if p_error_code is not null and p_error_code !~ '^[A-Za-z0-9_:-]{1,40}$' then
    raise exception 'Kod błędu: najwyżej 40 znaków (litery, cyfry, _ - :).' using errcode = '22023';
  end if;
  insert into public.rule_runs (trigger, started_at, finished_at, evaluated, inserted, status, error_code)
  values (p_trigger, least(coalesce(p_started_at, now()), now()), now(), p_evaluated, p_inserted, p_status, p_error_code);
end;
$$;

create or replace function public.run_retention()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.retention_settings;
  v_result   jsonb;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Tylko serwer.' using errcode = '42501';
  end if;
  select * into v_settings from public.retention_settings s where s.id for update;
  if not v_settings.enabled then
    return jsonb_build_object('enabled', false);
  end if;
  v_result := private.apply_retention(false, now(), v_settings.months);
  insert into public.retention_runs (months, cutoff, result) values (v_settings.months, (v_result ->> 'cutoff')::timestamptz, v_result);
  return jsonb_build_object('enabled', true) || v_result;
end;
$$;

-- =====================================================================================================================
-- I-5: zamknięta sprawa bez zmian tytułu i opisu
-- =====================================================================================================================

create function private.cases_closed_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'closed' and new.status = 'closed'
     and (new.title is distinct from old.title or new.description is distinct from old.description) then
    raise exception 'Sprawa jest zamknięta: najpierw ją otwórz.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.cases_closed_guard() from public, anon, authenticated, service_role;
-- Po cases_guard (kolejność alfabetyczna: cases_closed… < cases_guard, więc nazwa z prefiksem „z”).
create trigger z_cases_closed_guard before update on public.cases
  for each row execute function private.cases_closed_guard();
