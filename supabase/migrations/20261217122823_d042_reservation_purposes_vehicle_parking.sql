-- D-042: lista celów rezerwacji (wielokrotny wybór w formularzu) i stałe miejsce postoju auta (mapa „Gdzie odebrać
-- auto”).
--
-- 1. reservation_purposes: wspólna lista celów. Cel wpisany w „Inne” dopisuje akcja serwera sesją użytkownika po
--    zapisaniu rezerwacji; o tym, co przejdzie, decyduje baza: normalizacja spacji (trigger), 3–80 znaków, bez
--    przecinka (wybrane cele łączymy przecinkiem w reservations.purpose, więc reguły i raporty się nie zmieniają),
--    bez znaków sterujących, bez duplikatów bez względu na wielkość liter (indeks na lower(name)).
--    Dostęp: czyta każdy aktywny członek; dopisuje pracownik i admin (ci, którzy rezerwują); usuwa admin
--    (moderacja: wpis widzą wszyscy); nikt nie zmienia. Autor wpisu (created_by) nadaje baza i nie jest widoczny
--    przez API. Tabela jest w dzienniku zmian (kto dopisał i kto usunął).
-- 2. vehicles: stałe miejsce postoju (parking_lat, parking_lng, parking_label), ustawiane przez admina. To miejsce
--    firmy, a nie położenie auta: danych o lokalizacji z Tessie nadal nie zapisujemy (Z-14, tabele Tesli bez zmian).

-- =====================================================================================================================
-- 1. Lista celów
-- =====================================================================================================================

create table public.reservation_purposes (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (
    char_length(name) between 3 and 80 and strpos(name, ',') = 0 and name !~ '[[:cntrl:]]'
  ),
  created_by uuid default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now()
);

create unique index reservation_purposes_name_key on public.reservation_purposes (lower(name));

comment on table public.reservation_purposes is
  'Wspólna lista celów rezerwacji (D-042). Wpis widzą wszyscy członkowie; usuwa admin.';

-- Spacje na brzegach i wielokrotne (także twarde spacje, tabulatory i nowe linie) zamieniamy przed sprawdzeniem
-- ograniczeń, żeby „ Klient  w Tarnowie” było duplikatem „Klient w Tarnowie”.
create function private.normalize_reservation_purpose() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name := btrim(regexp_replace(new.name, E'[[:space:]\u00A0]+', ' ', 'g'));
  return new;
end;
$$;
revoke execute on function private.normalize_reservation_purpose() from public, anon, authenticated;

create trigger reservation_purposes_normalize before insert or update of name on public.reservation_purposes
  for each row execute function private.normalize_reservation_purpose();
create trigger reservation_purposes_audit after insert or update or delete on public.reservation_purposes
  for each row execute function private.audit_row_change('id');

alter table public.reservation_purposes enable row level security;

revoke all on table public.reservation_purposes from public, anon, authenticated, service_role;
grant select (id, name, created_at) on public.reservation_purposes to authenticated;
grant insert (name) on public.reservation_purposes to authenticated;
grant delete on public.reservation_purposes to authenticated;

create policy "member reads reservation purposes" on public.reservation_purposes for select to authenticated
  using ((select private.is_active_member()));
create policy "driver adds reservation purpose" on public.reservation_purposes for insert to authenticated
  with check ((select private.is_active_member())
              and ((select private.has_role('employee')) or (select private.has_role('admin'))));
create policy "admin deletes reservation purpose" on public.reservation_purposes for delete to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));

-- =====================================================================================================================
-- 2. Miejsce postoju auta
-- =====================================================================================================================

alter table public.vehicles
  add column parking_lat   numeric(8, 6) check (parking_lat between -90 and 90),
  add column parking_lng   numeric(9, 6) check (parking_lng between -180 and 180),
  add column parking_label text check (char_length(btrim(parking_label)) between 1 and 120),
  add constraint vehicles_parking_all_or_none check (
    (parking_lat is null) = (parking_lng is null) and (parking_lat is null) = (parking_label is null)
  );

comment on column public.vehicles.parking_lat is
  'Stałe miejsce postoju auta (D-042), nie położenie z Tessie. Razem z parking_lng i parking_label albo wcale.';

-- Zapis tylko przez istniejące polityki admina (dodanie, zmiana auta).
grant insert (parking_lat, parking_lng, parking_label) on public.vehicles to authenticated;
grant update (parking_lat, parking_lng, parking_label) on public.vehicles to authenticated;
