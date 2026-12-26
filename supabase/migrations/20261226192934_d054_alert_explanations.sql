-- D-054: wyjaśnienie pracownika do alertu (etap 2, funkcja 5 polecenia). Zmiana zasady „pracownik nie widzi alertów”
-- (analiza §7, D-018): pracownik widzi alerty, w których jest osobą powiązaną, ale tylko przez funkcję z maskowaniem.
--
-- 1. public.my_alerts(): alerty powiązane z auth.uid(): reguła, auto, okres, stan, podstawa powiązania, liczba innych
--    osób powiązanych (bez nazwisk), własne wyjaśnienie. Bez dowodów (evidence) i bez opisu alertu: oba zawierają
--    identyfikatory i dane innych osób. Tabele alerts i alert_people dalej tylko dla admina i księgowości.
-- 2. public.alert_explanations: jedno wyjaśnienie osoby na alert (1–1000 znaków, bez spacji na brzegach). Pracownik
--    dodaje i poprawia swoje, dopóki alert jest otwarty i jest w nim powiązany; poprawka przywraca „nieprzeczytane”.
--    Czyta autor i admin; księgowość nie (minimalizacja, decyzja przy planie etapu 2). Dziennik zmian.
-- 3. public.mark_alert_explanations_seen(alert): admin oznacza wyjaśnienia jako przeczytane.
-- 4. public.close_alert(alert, komentarz, potwierdzenie): nieprzeczytane wyjaśnienie bez potwierdzenia = FG033;
--    potwierdzenie oznacza je jako przeczytane. Stara sygnatura (2 argumenty) woła nową bez potwierdzenia.

-- =====================================================================================================================
-- 1. Wyjaśnienia
-- =====================================================================================================================

create table public.alert_explanations (
  id         uuid primary key default gen_random_uuid(),
  alert_id   uuid not null references public.alerts (id),
  user_id    uuid not null default auth.uid() references public.profiles (id),
  body       text not null check (char_length(body) between 1 and 1000 and body = btrim(body)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  seen_at    timestamptz,
  seen_by    uuid references public.profiles (id),
  unique (alert_id, user_id)
);

comment on table public.alert_explanations is
  'Wyjaśnienia osób powiązanych z alertem (D-054). Pisze osoba powiązana przy otwartym alercie; czyta ona i admin.';

alter table public.alert_explanations enable row level security;

revoke all on public.alert_explanations from anon, authenticated, service_role;
grant select (id, alert_id, user_id, body, created_at, updated_at, seen_at, seen_by) on public.alert_explanations to authenticated;
grant insert (alert_id, user_id, body) on public.alert_explanations to authenticated;
grant update (body) on public.alert_explanations to authenticated;

-- Osoba powiązana z otwartym alertem (pomocnicza do polityk; SECURITY DEFINER, bo pracownik nie czyta alertów).
-- Zwraca tylko prawda/fałsz dla alertu i auth.uid(); na liście dozwolonych meta-testu jak has_role.
create function private.can_explain(p_alert_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_member()
     and exists (select 1 from public.alert_people ap join public.alerts a on a.id = ap.alert_id
                  where ap.alert_id = p_alert_id and ap.user_id = auth.uid() and a.status = 'open')
$$;
revoke execute on function private.can_explain(uuid) from public, anon, service_role;
grant execute on function private.can_explain(uuid) to authenticated;

create policy "author and admin read explanations" on public.alert_explanations for select to authenticated
  using ((select private.is_active_member())
         and (user_id = (select auth.uid()) or (select private.has_role('admin'))));
create policy "related person adds explanation" on public.alert_explanations for insert to authenticated
  with check ((select private.is_active_member()) and user_id = (select auth.uid()) and private.can_explain(alert_id));
create policy "author edits explanation while alert is open" on public.alert_explanations for update to authenticated
  using ((select private.is_active_member()) and user_id = (select auth.uid()) and private.can_explain(alert_id))
  with check ((select private.is_active_member()) and user_id = (select auth.uid()) and private.can_explain(alert_id));

-- Treść bez spacji na brzegach; daty i przeczytanie ustawia baza. Poprawka treści = znowu nieprzeczytane. Zmiana pól
-- przeczytania tylko z funkcji admina (flaga transakcyjna), nie z UPDATE pracownika (i tak bez grantu na te kolumny).
create function private.alert_explanations_normalize()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.body := btrim(new.body);
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.updated_at := now();
    new.seen_at := null;
    new.seen_by := null;
  else
    new.alert_id := old.alert_id;
    new.user_id := old.user_id;
    new.created_at := old.created_at;
    if new.body is distinct from old.body then
      new.updated_at := now();
      new.seen_at := null;
      new.seen_by := null;
    elsif coalesce(current_setting('fleet_guard.marking_seen', true), '') <> '1' then
      new.seen_at := old.seen_at;
      new.seen_by := old.seen_by;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.alert_explanations_normalize() from public, anon, authenticated, service_role;

create trigger alert_explanations_normalize before insert or update on public.alert_explanations
  for each row execute function private.alert_explanations_normalize();
create trigger alert_explanations_audit after insert or update or delete on public.alert_explanations
  for each row execute function private.audit_row_change('id');
create trigger alert_explanations_reject_truncate before truncate on public.alert_explanations
  for each statement execute function private.audit_reject_change();

-- =====================================================================================================================
-- 2. Alerty pracownika z maskowaniem
-- =====================================================================================================================

create function public.my_alerts()
returns table (
  alert_id        uuid,
  rule_code       text,
  vehicle_name    text,
  vehicle_plate   text,
  period          tstzrange,
  status          public.alert_status,
  created_at      timestamptz,
  basis           text,
  others_count    integer,
  body            text,
  body_updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_active_member() then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
  return query
    select a.id, a.rule_code, v.name, v.plate, a.period, a.status, a.created_at, ap.basis,
           (select count(*)::int from public.alert_people o where o.alert_id = a.id and o.user_id <> ap.user_id),
           e.body, e.updated_at
      from public.alert_people ap
      join public.alerts a on a.id = ap.alert_id
      join public.vehicles v on v.id = a.vehicle_id
      left join public.alert_explanations e on e.alert_id = a.id and e.user_id = ap.user_id
     where ap.user_id = auth.uid()
     order by (a.status = 'open') desc, a.created_at desc
     limit 500;
end;
$$;
revoke execute on function public.my_alerts() from public, anon, authenticated, service_role;
grant execute on function public.my_alerts() to authenticated;

-- =====================================================================================================================
-- 3. Przeczytanie i zamknięcie z potwierdzeniem
-- =====================================================================================================================

create function public.mark_alert_explanations_seen(p_alert_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.require_admin();
  perform set_config('fleet_guard.marking_seen', '1', true);
  update public.alert_explanations e
     set seen_at = now(), seen_by = auth.uid()
   where e.alert_id = p_alert_id and e.seen_at is null;
  get diagnostics v_count = row_count;
  perform set_config('fleet_guard.marking_seen', '', true);
  return v_count;
end;
$$;
revoke execute on function public.mark_alert_explanations_seen(uuid) from public, anon, authenticated, service_role;
grant execute on function public.mark_alert_explanations_seen(uuid) to authenticated;

create function public.close_alert(p_alert_id uuid, p_comment text, p_ack_explanations boolean)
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
    if not coalesce(p_ack_explanations, false) then
      raise exception 'Alert ma nieprzeczytane wyjaśnienie osoby powiązanej. Przeczytaj je i potwierdź.' using errcode = 'FG033';
    end if;
    perform public.mark_alert_explanations_seen(p_alert_id);
  end if;

  update public.alerts
     set status = 'closed', closed_at = now(), closed_by = (select auth.uid()), close_comment = v_comment
   where id = p_alert_id;
end;
$$;
revoke execute on function public.close_alert(uuid, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.close_alert(uuid, text, boolean) to authenticated;

-- Stara sygnatura (aplikacja sprzed D-054 w czasie wdrożenia): ta sama logika, bez potwierdzenia.
create or replace function public.close_alert(p_alert_id uuid, p_comment text)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.close_alert(p_alert_id, p_comment, false)
$$;
