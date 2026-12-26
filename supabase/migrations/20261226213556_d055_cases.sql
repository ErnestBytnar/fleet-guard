-- D-055: teczka sprawy (etap 2, funkcja 4 polecenia). Tylko admin.
--
-- cases: tytuł (3–200), opis (do 4000), stan open/closed, autor i daty z bazy.
-- case_alerts: alert w sprawie; alert w najwyżej jednej otwartej sprawie (trigger z blokadą wiersza alertu, bo stan
--   jest w innej tabeli); zmiany tylko przy otwartej sprawie.
-- case_notes: notatka bez edycji i usuwania (poprawka to nowa notatka); tylko przy otwartej sprawie.
-- case_exports: eksport PDF; numer i czas z bazy, skrót SHA-256 i liczbę stron zapisuje raz autor eksportu (po
--   wygenerowaniu pliku, przed wysłaniem). Pliku nie przechowujemy (minimalizacja); skrót służy weryfikacji.
-- Dziennik zmian na wszystkich czterech tabelach; bez TRUNCATE; klucz secret bez dostępu.

-- =====================================================================================================================
-- Tabele
-- =====================================================================================================================

create table public.cases (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 3 and 200 and title = btrim(title)),
  description text check (description is null or char_length(description) between 1 and 4000),
  status      text not null default 'open' check (status in ('open', 'closed')),
  created_by  uuid not null default auth.uid() references public.profiles (id),
  created_at  timestamptz not null default now(),
  closed_at   timestamptz,
  closed_by   uuid references public.profiles (id),
  check ((status = 'closed') = (closed_at is not null and closed_by is not null))
);

create table public.case_alerts (
  id       uuid primary key default gen_random_uuid(),
  case_id  uuid not null references public.cases (id),
  alert_id uuid not null references public.alerts (id),
  added_by uuid not null default auth.uid() references public.profiles (id),
  added_at timestamptz not null default now(),
  unique (case_id, alert_id)
);
create index case_alerts_alert_idx on public.case_alerts (alert_id);

create table public.case_notes (
  id         uuid primary key default gen_random_uuid(),
  case_id    uuid not null references public.cases (id),
  body       text not null check (char_length(body) between 1 and 4000 and body = btrim(body)),
  created_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now()
);
create index case_notes_case_idx on public.case_notes (case_id, created_at);

create table public.case_exports (
  id           uuid primary key default gen_random_uuid(),
  case_id      uuid not null references public.cases (id),
  export_no    bigint generated always as identity unique,
  generated_by uuid not null default auth.uid() references public.profiles (id),
  generated_at timestamptz not null default now(),
  sha256       text unique check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  pages        integer check (pages is null or pages between 1 and 10000),
  check ((sha256 is null) = (pages is null))
);
create index case_exports_case_idx on public.case_exports (case_id, export_no);

comment on table public.cases is 'Teczki spraw (D-055), tylko admin.';
comment on table public.case_exports is 'Eksporty PDF teczek: numer, autor, czas i skrót SHA-256 pliku (D-055). Pliku nie przechowujemy.';

-- =====================================================================================================================
-- Uprawnienia i RLS: tylko admin
-- =====================================================================================================================

alter table public.cases enable row level security;
alter table public.case_alerts enable row level security;
alter table public.case_notes enable row level security;
alter table public.case_exports enable row level security;

revoke all on public.cases, public.case_alerts, public.case_notes, public.case_exports from anon, authenticated, service_role;

grant select on public.cases, public.case_alerts, public.case_notes, public.case_exports to authenticated;
grant insert (id, title, description) on public.cases to authenticated;
grant update (title, description, status) on public.cases to authenticated;
grant insert (case_id, alert_id) on public.case_alerts to authenticated;
grant delete on public.case_alerts to authenticated;
grant insert (case_id, body) on public.case_notes to authenticated;
grant insert (id, case_id) on public.case_exports to authenticated;
grant update (sha256, pages) on public.case_exports to authenticated;

-- Otwarta sprawa (pomocnicza do polityk; pod RLS i tak widzi ją tylko admin).
create function private.case_is_open(p_case_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.cases c where c.id = p_case_id and c.status = 'open')
$$;
revoke execute on function private.case_is_open(uuid) from public, anon, service_role;
grant execute on function private.case_is_open(uuid) to authenticated;

create policy "admin reads cases" on public.cases for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));
create policy "admin creates cases" on public.cases for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('admin')) and created_by = (select auth.uid()));
create policy "admin updates cases" on public.cases for update to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')))
  with check ((select private.is_active_member()) and (select private.has_role('admin')));

create policy "admin reads case alerts" on public.case_alerts for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));
create policy "admin adds alerts to open case" on public.case_alerts for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('admin'))
              and added_by = (select auth.uid()) and private.case_is_open(case_id));
create policy "admin removes alerts from open case" on public.case_alerts for delete to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')) and private.case_is_open(case_id));

create policy "admin reads case notes" on public.case_notes for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));
create policy "admin adds notes to open case" on public.case_notes for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('admin'))
              and created_by = (select auth.uid()) and private.case_is_open(case_id));

create policy "admin reads case exports" on public.case_exports for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));
create policy "admin starts case export" on public.case_exports for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('admin')) and generated_by = (select auth.uid()));
create policy "admin completes case export" on public.case_exports for update to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')))
  with check ((select private.is_active_member()) and (select private.has_role('admin')));

-- =====================================================================================================================
-- Triggery: normalizacja, pola z bazy, niezmienność
-- =====================================================================================================================

create function private.cases_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.title := btrim(new.title);
  new.description := nullif(btrim(new.description), '');
  if tg_op = 'INSERT' then
    new.status := 'open';
    new.created_at := now();
    new.closed_at := null;
    new.closed_by := null;
    return new;
  end if;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  if new.status = 'closed' and old.status = 'open' then
    new.closed_at := now();
    new.closed_by := auth.uid();
  elsif new.status = 'open' and old.status = 'closed' then
    -- Ponowne otwarcie: żaden alert sprawy nie może być w innej otwartej sprawie.
    if exists (select 1 from public.case_alerts mine join public.case_alerts other on other.alert_id = mine.alert_id
                 join public.cases oc on oc.id = other.case_id
                where mine.case_id = new.id and other.case_id <> new.id and oc.status = 'open') then
      raise exception 'Alert z tej sprawy jest w innej otwartej sprawie.' using errcode = '23505';
    end if;
    new.closed_at := null;
    new.closed_by := null;
  else
    new.closed_at := old.closed_at;
    new.closed_by := old.closed_by;
  end if;
  return new;
end;
$$;
revoke execute on function private.cases_guard() from public, anon, authenticated, service_role;

create function private.case_alerts_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Blokada wiersza alertu: dwa równoległe dodania tego samego alertu czekają na siebie.
  perform 1 from public.alerts a where a.id = new.alert_id for update;
  if exists (select 1 from public.case_alerts ca join public.cases c on c.id = ca.case_id
              where ca.alert_id = new.alert_id and c.status = 'open' and ca.case_id <> new.case_id) then
    raise exception 'Alert jest już w innej otwartej sprawie.' using errcode = '23505';
  end if;
  new.added_at := now();
  return new;
end;
$$;
revoke execute on function private.case_alerts_guard() from public, anon, authenticated, service_role;

create function private.case_notes_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.body := btrim(new.body);
  new.created_at := now();
  return new;
end;
$$;
revoke execute on function private.case_notes_guard() from public, anon, authenticated, service_role;

create function private.case_exports_guard()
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
  if old.sha256 is not null then
    raise exception 'Skrót eksportu jest już zapisany.' using errcode = '42501';
  end if;
  if old.generated_by is distinct from auth.uid() then
    raise exception 'Skrót zapisuje autor eksportu.' using errcode = '42501';
  end if;
  new.case_id := old.case_id;
  new.generated_by := old.generated_by;
  new.generated_at := old.generated_at;
  return new;
end;
$$;
revoke execute on function private.case_exports_guard() from public, anon, authenticated, service_role;

create trigger cases_guard before insert or update on public.cases for each row execute function private.cases_guard();
create trigger case_alerts_guard before insert on public.case_alerts for each row execute function private.case_alerts_guard();
create trigger case_notes_guard before insert on public.case_notes for each row execute function private.case_notes_guard();
create trigger case_exports_guard before insert or update on public.case_exports for each row execute function private.case_exports_guard();

create trigger cases_audit after insert or update or delete on public.cases for each row execute function private.audit_row_change('id');
create trigger case_alerts_audit after insert or update or delete on public.case_alerts for each row execute function private.audit_row_change('id');
create trigger case_notes_audit after insert or update or delete on public.case_notes for each row execute function private.audit_row_change('id');
create trigger case_exports_audit after insert or update or delete on public.case_exports for each row execute function private.audit_row_change('id');

create trigger cases_reject_truncate before truncate on public.cases for each statement execute function private.audit_reject_change();
create trigger case_alerts_reject_truncate before truncate on public.case_alerts for each statement execute function private.audit_reject_change();
create trigger case_notes_reject_truncate before truncate on public.case_notes for each statement execute function private.audit_reject_change();
create trigger case_exports_reject_truncate before truncate on public.case_exports for each statement execute function private.audit_reject_change();
