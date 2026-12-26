-- D-047: moderacja listy celów (F-4, S-4, S-9) i blokada auta przy zapisie rezerwacji (S-5).
--
-- 1. reservation_purposes:
--    - hidden_at, hidden_by: admin ukrywa cel (wpis zostaje, rezerwacje zachowują swój tekst); pracownik i księgowość
--      ukrytego nie widzą; autora ukrycia i chwilę nadaje baza;
--    - admin poprawia nazwę (te same ograniczenia i normalizacja); nikt inny nie zmienia;
--    - use_count, last_used_at: licznik użyć do sortowania listy w formularzu (najczęstsze na górze); zwiększa go
--      trigger po zapisie rezerwacji, porównując cele z reservations.purpose bez względu na wielkość liter;
--    - limit: najwyżej 5 nowych celów na osobę na dobę (admin bez limitu), FG032; spam przez REST nie wypchnie
--      prawdziwych celów z listy;
--    - znaki formatujące Unicode (miękki dywiz, zerowa szerokość, zmiana kierunku tekstu, BOM) odrzucone, tak jak
--      w imporcie (A-03); NOT VALID: istniejące wiersze bez zmian, nowe i zmieniane sprawdzane;
--    - created_at niewidoczne przez API (słaby kanał korelacji „kto dodał cel” z rezerwacją, S-9).
-- 2. reservations: przy zapisie i zmianie auta wiersz auta jest blokowany (FOR SHARE) i musi być aktywny (FG017).
--    Wyłączenie auta (UPDATE) czeka na zatwierdzenie rezerwacji i jego trigger (FG031) ją widzi; rezerwacja czeka
--    na wyłączenie i po nim widzi auto nieaktywne. Wcześniej RLS sprawdzał is_active bez blokady (wyścig).

-- =====================================================================================================================
-- 1. Lista celów
-- =====================================================================================================================

alter table public.reservation_purposes
  add column hidden_at    timestamptz,
  add column hidden_by    uuid references public.profiles (id),
  add column use_count    integer not null default 0 check (use_count >= 0),
  add column last_used_at timestamptz,
  add constraint reservation_purposes_no_format_chars
    check (name !~ '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]') not valid;

comment on column public.reservation_purposes.hidden_at is
  'Cel ukryty przez admina (D-047): nie pokazuje się w formularzu; rezerwacje zachowują swój tekst.';
comment on column public.reservation_purposes.use_count is
  'Liczba rezerwacji z tym celem (D-047), do sortowania listy; zwiększa trigger na reservations.';

-- Ukrycie: chwilę i autora nadaje baza; wartość od klienta znaczy tylko „ukryj” albo „pokaż”.
create function private.reservation_purposes_guard() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    -- Limit dzienny dla wpisów z API (właściciel bazy i seed bez limitu); admin bez limitu.
    if v_uid is not null and not private.has_role('admin') then
      perform pg_advisory_xact_lock(hashtextextended('reservation_purposes:' || v_uid::text, 0));
      if (select count(*) from public.reservation_purposes p
           where p.created_by = v_uid and p.created_at > now() - interval '1 day') >= 5 then
        raise exception 'Dzienny limit nowych celów (5) wyczerpany.' using errcode = 'FG032';
      end if;
    end if;
    new.hidden_at := null;
    new.hidden_by := null;
    new.use_count := 0;
    new.last_used_at := null;
    return new;
  end if;

  if new.hidden_at is not null and old.hidden_at is null then
    new.hidden_at := now();
    new.hidden_by := v_uid;
  elsif new.hidden_at is null then
    new.hidden_by := null;
  else
    new.hidden_at := old.hidden_at;
    new.hidden_by := old.hidden_by;
  end if;
  return new;
end;
$$;
revoke execute on function private.reservation_purposes_guard() from public, anon, authenticated, service_role;

create trigger reservation_purposes_guard before insert or update on public.reservation_purposes
  for each row execute function private.reservation_purposes_guard();

-- Uprawnienia: bez created_at; admin zmienia nazwę i ukrycie (licznik zmienia tylko trigger).
revoke select on public.reservation_purposes from authenticated;
grant select (id, name, hidden_at, use_count) on public.reservation_purposes to authenticated;
grant update (name, hidden_at) on public.reservation_purposes to authenticated;

drop policy "member reads reservation purposes" on public.reservation_purposes;
create policy "member reads visible reservation purposes" on public.reservation_purposes for select to authenticated
  using ((select private.is_active_member()) and (hidden_at is null or (select private.has_role('admin'))));
create policy "admin updates reservation purpose" on public.reservation_purposes for update to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')))
  with check ((select private.is_active_member()) and (select private.has_role('admin')));

-- Licznik użyć po zapisie rezerwacji.
create function private.count_reservation_purposes() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.reservation_purposes p
     set use_count = p.use_count + 1, last_used_at = now()
   where lower(p.name) in (select lower(btrim(x)) from unnest(string_to_array(new.purpose, ',')) as x);
  return null;
end;
$$;
revoke execute on function private.count_reservation_purposes() from public, anon, authenticated, service_role;

create trigger reservations_count_purposes after insert on public.reservations
  for each row execute function private.count_reservation_purposes();

-- Stan początkowy licznika z dotychczasowych rezerwacji (bez triggera audytu zmiany: to dane pochodne).
update public.reservation_purposes p
   set use_count = c.n, last_used_at = c.last_at
  from (select lower(btrim(x)) as name, count(*)::int as n, max(r.created_at) as last_at
          from public.reservations r, unnest(string_to_array(r.purpose, ',')) as x
         group by 1) c
 where lower(p.name) = c.name;

-- =====================================================================================================================
-- 2. Blokada auta przy zapisie rezerwacji
-- =====================================================================================================================

create function private.reservations_lock_active_vehicle() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.vehicle_id = old.vehicle_id then
    return new;
  end if;
  perform 1 from public.vehicles v where v.id = new.vehicle_id and v.is_active for share;
  if not found then
    raise exception 'Auto jest wyłączone z użytku.' using errcode = 'FG017';
  end if;
  return new;
end;
$$;
revoke execute on function private.reservations_lock_active_vehicle() from public, anon, authenticated, service_role;

create trigger reservations_lock_active_vehicle before insert or update of vehicle_id on public.reservations
  for each row execute function private.reservations_lock_active_vehicle();
