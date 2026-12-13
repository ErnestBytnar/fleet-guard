-- F3: dane floty z RLS i dziennikiem zmian (wymagania 3, 6, 8; Z-03, Z-06, Z-07, Z-08, Z-14; analiza §6; D-030).
--
-- Zakres F3: tabele, ograniczenia strukturalne (EXCLUDE dla rezerwacji, CHECK-i, klucze), uprawnienia, polityki,
-- audyt, zajętość aut i zamknięcie alertu. Progi [Z] i triggery biznesowe (rezerwacja wstecz, długość i liczba
-- rezerwacji, monotoniczność licznika i limit na dobę, wcześniejszy zwrot) dochodzą w F4 razem z wydaniem i zwrotem
-- (D-020). Ścieżki zapisu importu CSV (F5), alertów z reguł (F6) i synchronizacji Tessie (F7) też dochodzą później;
-- do tego czasu te tabele zapisuje tylko właściciel bazy.
--
-- Dostęp (analiza §6):
--   dane                                   pracownik           księgowość   admin
--   zajętość: vehicle_availability()       tak                 tak          tak
--   rezerwacje                              swoje (zapis)       odczyt       pełny, bez DELETE
--   użycia, liczniki, paliwo, Tesla        swoje (przez rez.)  odczyt       odczyt (zapis w F4–F7)
--   alerty                                 —                   odczyt       odczyt, zamknięcie funkcją
--   auta                                   odczyt              odczyt       dodanie, zmiana
--   karty paliwowe                         —                   odczyt       dodanie, zmiana

create extension if not exists btree_gist with schema extensions;

create type public.vehicle_kind as enum ('ice', 'ev');
create type public.reservation_status as enum ('booked', 'in_use', 'returned', 'cancelled');
create type public.odometer_source as enum ('manual', 'tesla_api');
create type public.charger_type as enum ('company', 'supercharger', 'other');
create type public.alert_status as enum ('open', 'closed');

-- =====================================================================================================================
-- Auta i karty
-- =====================================================================================================================

create table public.vehicles (
  id                uuid primary key default gen_random_uuid(),
  plate             text not null unique check (plate ~ '^[A-Z]{1,3} [A-Z0-9]{3,5}$'),
  name              text not null check (char_length(btrim(name)) between 1 and 60),
  kind              public.vehicle_kind not null,
  tank_capacity_l   numeric(5, 1) check (tank_capacity_l > 0),
  fuel_norm_l_100km numeric(4, 2) check (fuel_norm_l_100km > 0),
  tessie_vin        text unique check (tessie_vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  -- Spalinowe: pojemność i norma potrzebne regułom paliwowym (R-01, R-03); elektryczne bez baku.
  constraint vehicles_ice_fuel_data check (
    (kind = 'ice' and tank_capacity_l is not null and fuel_norm_l_100km is not null)
    or (kind = 'ev' and tank_capacity_l is null and fuel_norm_l_100km is null)
  ),
  constraint vehicles_vin_only_ev check (kind = 'ev' or tessie_vin is null)
);

comment on table public.vehicles is 'Auta firmy. Zmiana pojemności lub normy zmienia wyniki reguł, więc jest w dzienniku.';

-- Karta przypisana do auta. Transakcja zapisuje ostatnie 4 cyfry z pliku, a nie klucz karty: karta niezgodna
-- z autem to sygnał (R-08), a nie błąd importu.
create table public.fuel_cards (
  id         uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles (id),
  last4      text not null check (last4 ~ '^[0-9]{4}$'),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  unique (vehicle_id, last4)
);

-- =====================================================================================================================
-- Rezerwacje, użycia, liczniki
-- =====================================================================================================================

create table public.reservations (
  id         uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles (id),
  user_id    uuid not null default auth.uid() references public.profiles (id),
  period     tstzrange not null,
  purpose    text not null check (char_length(btrim(purpose)) between 1 and 200),
  status     public.reservation_status not null default 'booked',
  created_at timestamptz not null default now(),          -- nadaje baza (Z-06: reguły sprawdzają created_at)
  created_by uuid default auth.uid() references public.profiles (id),
  constraint reservations_period_check check (
    not isempty(period) and not lower_inf(period) and not upper_inf(period)
    and lower_inc(period) and not upper_inc(period)
  ),
  -- Zakaz nakładania w bazie (wymaganie 3): sprawdzanie w aplikacji ma wyścig. Anulowana nie blokuje auta.
  constraint reservations_no_overlap exclude using gist (vehicle_id with =, period with &&) where (status <> 'cancelled')
);

create index reservations_user_idx on public.reservations (user_id);

comment on table public.reservations is
  'Rezerwacje. period zawsze [) w UTC (timestamptz); Europe/Warsaw tylko na wejściu i wyjściu (lib/time).';

create table public.vehicle_usages (
  id             uuid primary key default gen_random_uuid(),
  reservation_id uuid not null unique references public.reservations (id),
  checked_out_at timestamptz not null default now(),
  checked_out_by uuid not null default auth.uid() references public.profiles (id),
  checked_in_at  timestamptz,
  checked_in_by  uuid references public.profiles (id),
  constraint vehicle_usages_checkin_check check (checked_in_at is null or checked_in_at > checked_out_at),
  constraint vehicle_usages_checkin_by_check check ((checked_in_at is null) = (checked_in_by is null))
);

create table public.odometer_readings (
  id            uuid primary key default gen_random_uuid(),
  vehicle_id    uuid not null references public.vehicles (id),
  usage_id      uuid references public.vehicle_usages (id),  -- puste dla odczytu z API Tesli
  read_at       timestamptz not null,
  km            numeric(8, 1) not null check (km >= 0),
  source        public.odometer_source not null,
  recorded_by   uuid default auth.uid() references public.profiles (id),
  created_at    timestamptz not null default now(),
  voided_reason text check (char_length(btrim(voided_reason)) between 10 and 500),
  voided_at     timestamptz,
  voided_by     uuid references public.profiles (id),
  constraint odometer_manual_has_usage check (source <> 'manual' or usage_id is not null),
  constraint odometer_voided_check check ((voided_reason is null) = (voided_at is null) and (voided_at is null) = (voided_by is null))
);

create index odometer_readings_vehicle_time_idx on public.odometer_readings (vehicle_id, read_at);

comment on table public.odometer_readings is
  'Odczyty licznika. Bez DELETE; korekta tylko unieważnieniem z powodem (F4). Monotoniczność w czasie i limit '
  'na dobę: trigger w F4.';

-- =====================================================================================================================
-- Paliwo i Tesla (przypisanie do osoby wyłącznie przez reservation_id)
-- =====================================================================================================================

create table public.fuel_transactions (
  id                uuid primary key default gen_random_uuid(),
  vehicle_id        uuid not null references public.vehicles (id),
  card_last4        text not null check (card_last4 ~ '^[0-9]{4}$'),
  occurred_at       timestamptz not null,
  station           text not null check (char_length(btrim(station)) between 1 and 120),
  liters            numeric(6, 2) not null check (liters > 0),
  amount_pln        numeric(10, 2) not null check (amount_pln >= 0),
  receipt_signature text check (char_length(receipt_signature) <= 120),  -- dana z paragonu, nie tożsamość
  reservation_id    uuid references public.reservations (id),
  created_at        timestamptz not null default now()
);

create index fuel_transactions_vehicle_time_idx on public.fuel_transactions (vehicle_id, occurred_at);
create index fuel_transactions_reservation_idx on public.fuel_transactions (reservation_id);

-- Minimalizacja (Z-14, analiza „Tesla: dane i dostęp”): brak kolumn na współrzędne, adresy i nazwy miejsc.
create table public.tesla_drives (
  id                uuid primary key default gen_random_uuid(),
  vehicle_id        uuid not null references public.vehicles (id),
  external_id       text not null unique check (char_length(external_id) between 1 and 100),
  started_at        timestamptz not null,
  ended_at          timestamptz not null,
  distance_km       numeric(7, 1) not null check (distance_km >= 0),
  odometer_start_km numeric(8, 1) check (odometer_start_km >= 0),
  odometer_end_km   numeric(8, 1) check (odometer_end_km >= 0),
  reservation_id    uuid references public.reservations (id),
  created_at        timestamptz not null default now(),
  constraint tesla_drives_time_check check (ended_at >= started_at)
);

create table public.tesla_charges (
  id             uuid primary key default gen_random_uuid(),
  vehicle_id     uuid not null references public.vehicles (id),
  external_id    text not null unique check (char_length(external_id) between 1 and 100),
  started_at     timestamptz not null,
  ended_at       timestamptz not null,
  energy_kwh     numeric(6, 2) not null check (energy_kwh >= 0),
  cost_pln       numeric(10, 2) check (cost_pln >= 0),
  charger_type   public.charger_type not null,
  reservation_id uuid references public.reservations (id),
  created_at     timestamptz not null default now(),
  constraint tesla_charges_time_check check (ended_at >= started_at)
);

create index tesla_drives_vehicle_time_idx on public.tesla_drives (vehicle_id, started_at);
create index tesla_charges_vehicle_time_idx on public.tesla_charges (vehicle_id, started_at);

-- =====================================================================================================================
-- Alerty
-- =====================================================================================================================

-- Alert dotyczy auta i okresu; osoba jest „powiązana” (alert_people), nie „winna”.
create table public.alerts (
  id            uuid primary key default gen_random_uuid(),
  rule_code     text not null check (rule_code ~ '^R-[0-9]{2}$'),
  vehicle_id    uuid not null references public.vehicles (id),
  period        tstzrange not null check (not isempty(period)),
  explanation   text not null check (char_length(btrim(explanation)) between 1 and 4000),
  evidence      jsonb not null default '{}' check (jsonb_typeof(evidence) = 'object'),
  dedupe_key    text not null unique check (char_length(dedupe_key) between 1 and 200),
  status        public.alert_status not null default 'open',
  created_at    timestamptz not null default now(),
  closed_at     timestamptz,
  closed_by     uuid references public.profiles (id),
  close_comment text,
  constraint alerts_close_check check (
    (status = 'open' and closed_at is null and closed_by is null and close_comment is null)
    -- `is not null` jawnie: dla pustego komentarza char_length(...) daje null, a CHECK przepuszcza null.
    or (status = 'closed' and closed_at is not null and closed_by is not null
        and close_comment is not null and char_length(btrim(close_comment)) between 10 and 2000)
  )
);

create table public.alert_people (
  alert_id uuid not null references public.alerts (id),
  user_id  uuid not null references public.profiles (id),
  basis    text not null check (char_length(btrim(basis)) between 1 and 200),  -- dlaczego powiązana (np. rezerwacja)
  primary key (alert_id, user_id)
);

create index alert_people_user_idx on public.alert_people (user_id);

-- =====================================================================================================================
-- RLS, uprawnienia, polityki
-- =====================================================================================================================

alter table public.vehicles enable row level security;
alter table public.fuel_cards enable row level security;
alter table public.reservations enable row level security;
alter table public.vehicle_usages enable row level security;
alter table public.odometer_readings enable row level security;
alter table public.fuel_transactions enable row level security;
alter table public.tesla_drives enable row level security;
alter table public.tesla_charges enable row level security;
alter table public.alerts enable row level security;
alter table public.alert_people enable row level security;

revoke all on table
  public.vehicles, public.fuel_cards, public.reservations, public.vehicle_usages, public.odometer_readings,
  public.fuel_transactions, public.tesla_drives, public.tesla_charges, public.alerts, public.alert_people
from public, anon, authenticated, service_role;

grant select on table
  public.vehicles, public.fuel_cards, public.reservations, public.vehicle_usages, public.odometer_readings,
  public.fuel_transactions, public.tesla_drives, public.tesla_charges, public.alerts, public.alert_people
to authenticated;

-- Kolumny zapisywalne przez API. Bez id, created_at, created_by i (przy dodaniu) statusu: nadaje je baza.
grant insert (plate, name, kind, tank_capacity_l, fuel_norm_l_100km, tessie_vin, is_active) on public.vehicles to authenticated;
grant update (name, tank_capacity_l, fuel_norm_l_100km, tessie_vin, is_active) on public.vehicles to authenticated;
grant insert (vehicle_id, last4, is_active) on public.fuel_cards to authenticated;
grant update (is_active) on public.fuel_cards to authenticated;
grant insert (vehicle_id, user_id, period, purpose) on public.reservations to authenticated;
grant update (period, purpose, status) on public.reservations to authenticated;

-- Auta: odczyt dla członków, zapis dla admina.
create policy "member reads vehicles" on public.vehicles for select to authenticated
  using ((select private.is_active_member()));
create policy "admin adds vehicles" on public.vehicles for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('admin')));
create policy "admin updates vehicles" on public.vehicles for update to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')))
  with check ((select private.is_active_member()) and (select private.has_role('admin')));

-- Karty: admin i księgowość.
create policy "admin and accounting read fuel cards" on public.fuel_cards for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));
create policy "admin adds fuel cards" on public.fuel_cards for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('admin')));
create policy "admin updates fuel cards" on public.fuel_cards for update to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')))
  with check ((select private.is_active_member()) and (select private.has_role('admin')));

-- Rezerwacje.
create policy "employee reads own reservations" on public.reservations for select to authenticated
  using ((select private.is_active_member()) and user_id = (select auth.uid()));
create policy "admin and accounting read reservations" on public.reservations for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));
create policy "employee books for self" on public.reservations for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('employee'))
              and user_id = (select auth.uid()));
-- Admin rezerwuje dla siebie albo dla aktywnego członka.
create policy "admin books for active member" on public.reservations for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('admin'))
              and exists (select 1 from public.profiles p where p.id = user_id and p.is_active));
-- Pracownik zmienia tylko swoje przyszłe rezerwacje w stanie booked i może je anulować. Wydanie i zwrot (in_use,
-- returned) ustawia funkcja w F4.
create policy "employee updates own future reservations" on public.reservations for update to authenticated
  using ((select private.is_active_member()) and (select private.has_role('employee'))
         and user_id = (select auth.uid()) and status = 'booked' and lower(period) > now())
  with check ((select private.is_active_member()) and (select private.has_role('employee'))
              and user_id = (select auth.uid()) and status in ('booked', 'cancelled'));
create policy "admin updates reservations" on public.reservations for update to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')))
  with check ((select private.is_active_member()) and (select private.has_role('admin')));

-- Użycia, liczniki, paliwo, Tesla: pracownik przez własną rezerwację; admin i księgowość wszystko (odczyt).
create policy "employee reads own usages" on public.vehicle_usages for select to authenticated
  using ((select private.is_active_member())
         and exists (select 1 from public.reservations r where r.id = reservation_id and r.user_id = (select auth.uid())));
create policy "admin and accounting read usages" on public.vehicle_usages for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));

create policy "employee reads own odometer readings" on public.odometer_readings for select to authenticated
  using ((select private.is_active_member())
         and exists (select 1 from public.vehicle_usages u join public.reservations r on r.id = u.reservation_id
                     where u.id = usage_id and r.user_id = (select auth.uid())));
create policy "admin and accounting read odometer readings" on public.odometer_readings for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));

create policy "employee reads own fuel transactions" on public.fuel_transactions for select to authenticated
  using ((select private.is_active_member())
         and exists (select 1 from public.reservations r where r.id = reservation_id and r.user_id = (select auth.uid())));
create policy "admin and accounting read fuel transactions" on public.fuel_transactions for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));

create policy "employee reads own tesla drives" on public.tesla_drives for select to authenticated
  using ((select private.is_active_member())
         and exists (select 1 from public.reservations r where r.id = reservation_id and r.user_id = (select auth.uid())));
create policy "admin and accounting read tesla drives" on public.tesla_drives for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));

create policy "employee reads own tesla charges" on public.tesla_charges for select to authenticated
  using ((select private.is_active_member())
         and exists (select 1 from public.reservations r where r.id = reservation_id and r.user_id = (select auth.uid())));
create policy "admin and accounting read tesla charges" on public.tesla_charges for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));

-- Alerty: tylko admin i księgowość, także o sobie pracownik ich nie widzi (Z-08). Zamknięcie: close_alert().
create policy "admin and accounting read alerts" on public.alerts for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));
create policy "admin and accounting read alert people" on public.alert_people for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));

-- =====================================================================================================================
-- Dziennik zmian
-- =====================================================================================================================

create trigger vehicles_audit after insert or update or delete on public.vehicles
  for each row execute function private.audit_row_change('id');
create trigger fuel_cards_audit after insert or update or delete on public.fuel_cards
  for each row execute function private.audit_row_change('id');
create trigger reservations_audit after insert or update or delete on public.reservations
  for each row execute function private.audit_row_change('id');
create trigger vehicle_usages_audit after insert or update or delete on public.vehicle_usages
  for each row execute function private.audit_row_change('id');
create trigger odometer_readings_audit after insert or update or delete on public.odometer_readings
  for each row execute function private.audit_row_change('id');
create trigger alerts_audit after insert or update or delete on public.alerts
  for each row execute function private.audit_row_change('id');
create trigger alert_people_audit after insert or update or delete on public.alert_people
  for each row execute function private.audit_row_change('alert_id');

-- =====================================================================================================================
-- Funkcje dla /rpc (D-017)
-- =====================================================================================================================

-- Zajętość aut (wymaganie 8): auto i okres, bez osoby, celu i licznika. Okres zapytania najwyżej 62 dni.
create function public.vehicle_availability(p_from timestamptz, p_to timestamptz)
returns table (vehicle_id uuid, period tstzrange)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_active_member() then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '62 days' then
    raise exception 'Okres: koniec po początku, najwyżej 62 dni.' using errcode = '22023';
  end if;

  return query
    select r.vehicle_id, r.period
    from public.reservations r
    join public.vehicles v on v.id = r.vehicle_id and v.is_active
    where r.status <> 'cancelled'
      and r.period && tstzrange(p_from, p_to, '[)')
    order by r.vehicle_id, lower(r.period);
end;
$$;

-- Zamknięcie alertu (wymaganie 6, Z-07): aktywny admin, komentarz >= 10 znaków, nie we własnej sprawie.
create function public.close_alert(p_alert_id uuid, p_comment text)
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

  update public.alerts
     set status = 'closed', closed_at = now(), closed_by = (select auth.uid()), close_comment = v_comment
   where id = p_alert_id;
end;
$$;

revoke execute on function
  public.vehicle_availability(timestamptz, timestamptz),
  public.close_alert(uuid, text)
from public, anon, authenticated, service_role;
grant execute on function
  public.vehicle_availability(timestamptz, timestamptz),
  public.close_alert(uuid, text)
to authenticated;
