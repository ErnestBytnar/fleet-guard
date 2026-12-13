-- F4: progi rezerwacji, wydanie i zwrot, licznik (wymagania 3 i 4; Z-04, Z-06; analiza §6; D-020, D-031).
--
-- 1. Progi [Z] dla zapisów pracownika przez API (D-031): bez rezerwacji wstecz (tolerancja 15 min), długość
--    od 15 min do 14 dni lokalnych (Europe/Warsaw, więc także przez zmianę czasu), najwyżej 5 aktywnych rezerwacji.
--    Admin (korekty, serwis) bez progów, jak w W1 (D-030); jego zmiany są w dzienniku i zmieniają period_set_at.
-- 2. Statusy in_use i returned ustawiają wyłącznie check_out i check_in; przez API (także admin) tylko
--    booked → cancelled. Jedno auto wydane najwyżej raz naraz (indeks częściowy).
-- 3. period_set_at: skrócenie okresu (wcześniejszy zwrot) niczego nowego nie pokrywa, więc nie zmienia
--    period_set_at. Inaczej zdarzenia z trwania rezerwacji (tankowanie w trasie) wypadłyby z pokrycia (przegląd W1).
-- 4. Licznik: odczyt nie cofa się względem wcześniejszych i nie przekracza późniejszych (dane mogą spływać nie po
--    kolei), przyrost najwyżej 1000 km na rozpoczętą dobę [Z], bez odczytów z przyszłości. Łańcuch tworzą odczyty
--    źródła wiarygodnego dla auta: ręczne dla spalinowych, z API dla Tesli. Wpis ręczny w Tesli jest tylko
--    deklaracją do porównania z autem (R-05), więc nie blokuje danych z API. Odczyt jest niezmienny; admin może go
--    raz unieważnić z powodem (nie własny odczyt).
-- 5. Funkcje /rpc: check_out, check_in, cancel_reservation, void_odometer_reading (lista meta-testu, D-017).
--
-- Kody błędów FGnnn: stałe dla aplikacji (komunikaty bez szczegółów technicznych) i testów.
--   FG001 rezerwacja wstecz        FG010 nie czeka na wydanie       FG020 źródło odczytu niezgodne z autem
--   FG002 dłuższa niż 14 dni       FG011 za wcześnie na wydanie     FG021 licznik się cofa
--   FG003 krótsza niż 15 min       FG012 rezerwacja się skończyła   FG022 przyrost ponad limit na dobę
--   FG004 ponad 5 aktywnych        FG013 brak licznika (spalinowe)  FG023 odczyt z przyszłości
--   FG005 status tylko funkcjami   FG014 auto jeszcze niezwrócone   FG024 odczyt niezmienny
--                                  FG015 auto nie jest wydane
--                                  FG016 anulowanie po wydaniu
--                                  FG017 auto wyłączone

-- =====================================================================================================================
-- Rezerwacje
-- =====================================================================================================================

create or replace function private.reservations_period_set_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.period_set_at := new.created_at;
  elsif new.period is distinct from old.period and not (new.period <@ old.period) then
    -- Przesunięcie albo wydłużenie może pokryć nowe zdarzenia: od tej chwili. Skrócenie zostawia wartość.
    new.period_set_at := now();
  end if;
  return new;
end;
$$;

-- Działa jako wywołujący: current_user = 'authenticated' tylko przy zapisie przez API. Funkcje check_out
-- i check_in (SECURITY DEFINER) oraz właściciel bazy działają jako postgres i pilnują własnych warunków.
-- Rola admina z public.user_roles (RLS: własna rola, aktywne konto), bo authenticated nie ma USAGE na private.
create function private.reservations_enforce_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_admin boolean;
  v_active   integer;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;

  if (tg_op = 'INSERT' and new.status <> 'booked')
     or (tg_op = 'UPDATE' and new.status is distinct from old.status
         and not (old.status = 'booked' and new.status = 'cancelled')) then
    raise exception 'Wydanie i zwrot zmieniają status tylko przez funkcje wydania i zwrotu.' using errcode = 'FG005';
  end if;

  select exists (select 1 from public.user_roles r where r.user_id = (select auth.uid()) and r.role = 'admin')
    into v_is_admin;
  if v_is_admin then
    return new;
  end if;

  if tg_op = 'INSERT' or new.period is distinct from old.period then
    if lower(new.period) < now() - interval '15 minutes' then
      raise exception 'Rezerwacja nie może zaczynać się w przeszłości.' using errcode = 'FG001';
    end if;
    -- Doby lokalne: 14 dni przez zmianę czasu to 335 albo 337 h.
    if (upper(new.period) at time zone 'Europe/Warsaw') - (lower(new.period) at time zone 'Europe/Warsaw')
       > interval '14 days' then
      raise exception 'Rezerwacja może trwać najwyżej 14 dni.' using errcode = 'FG002';
    end if;
    if upper(new.period) - lower(new.period) < interval '15 minutes' then
      raise exception 'Rezerwacja musi trwać co najmniej 15 minut.' using errcode = 'FG003';
    end if;
  end if;

  if tg_op = 'INSERT' then
    -- Dwa równoległe zapisy tej samej osoby nie przekroczą limitu razem.
    perform pg_advisory_xact_lock(hashtextextended('reservations-active:' || new.user_id::text, 0));
    select count(*) into v_active
      from public.reservations r
     where r.user_id = new.user_id and r.status in ('booked', 'in_use') and upper(r.period) > now();
    if v_active >= 5 then
      raise exception 'Masz już 5 aktywnych rezerwacji.' using errcode = 'FG004';
    end if;
  end if;

  return new;
end;
$$;

-- Nazwa po period_set_at (triggery BEFORE wykonują się alfabetycznie): progi widzą ostateczny wiersz.
create trigger reservations_rules
  before insert or update on public.reservations
  for each row execute function private.reservations_enforce_rules();

create unique index reservations_one_in_use_per_vehicle on public.reservations (vehicle_id) where status = 'in_use';

-- =====================================================================================================================
-- Licznik
-- =====================================================================================================================

create function private.odometer_readings_check()
returns trigger
language plpgsql
security definer  -- widzi wszystkie odczyty auta (RLS wywołującego ukryłby cudze) i blokuje wiersz auta
set search_path = ''
as $$
declare
  v_kind    public.vehicle_kind;
  v_chain   public.odometer_source;
  v_prev_km numeric;
  v_prev_at timestamptz;
  v_next_km numeric;
  v_next_at timestamptz;
  c_km_per_day constant numeric := 1000;  -- [Z] D-031
begin
  -- Szereguje odczyty jednego auta (dwa równoległe zwroty nie ominą kontroli). NO KEY: nie blokuje kluczy obcych.
  select v.kind into v_kind from public.vehicles v where v.id = new.vehicle_id for no key update;

  if v_kind = 'ice' and new.source <> 'manual' then
    raise exception 'Odczyt z API Tesli dotyczy tylko auta elektrycznego.' using errcode = 'FG020';
  end if;
  if new.read_at > now() + interval '5 minutes' then
    raise exception 'Odczyt licznika nie może pochodzić z przyszłości.' using errcode = 'FG023';
  end if;

  v_chain := case when v_kind = 'ev' then 'tesla_api'::public.odometer_source else 'manual'::public.odometer_source end;
  if new.source <> v_chain then
    return new;  -- wpis ręczny w Tesli: deklaracja do porównania z autem (R-05)
  end if;

  select max(o.km), max(o.read_at) into v_prev_km, v_prev_at
    from public.odometer_readings o
   where o.vehicle_id = new.vehicle_id and o.source = v_chain and o.voided_at is null and o.read_at <= new.read_at;
  select min(o.km), min(o.read_at) into v_next_km, v_next_at
    from public.odometer_readings o
   where o.vehicle_id = new.vehicle_id and o.source = v_chain and o.voided_at is null and o.read_at > new.read_at;

  if new.km < v_prev_km or new.km > v_next_km then
    raise exception 'Stan licznika jest niższy niż wcześniej zapisany.' using errcode = 'FG021';
  end if;
  if new.km - v_prev_km
       > c_km_per_day * greatest(1, ceil(extract(epoch from new.read_at - v_prev_at) / 86400))
     or v_next_km - new.km
       > c_km_per_day * greatest(1, ceil(extract(epoch from v_next_at - new.read_at) / 86400)) then
    raise exception 'Przyrost licznika przekracza 1000 km na dobę.' using errcode = 'FG022';
  end if;

  return new;
end;
$$;

create trigger odometer_readings_check
  before insert on public.odometer_readings
  for each row execute function private.odometer_readings_check();

-- Odczyt jest niezmienny; jedyna zmiana to jednorazowe unieważnienie (void_odometer_reading). Dotyczy też
-- właściciela bazy. DELETE: role API nie mają uprawnień.
create function private.odometer_readings_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.voided_at is not null
     or new.voided_at is null
     or (to_jsonb(new) - array['voided_reason', 'voided_at', 'voided_by'])
        <> (to_jsonb(old) - array['voided_reason', 'voided_at', 'voided_by']) then
    raise exception 'Odczyt licznika jest niezmienny; administrator może go raz unieważnić.' using errcode = 'FG024';
  end if;
  return new;
end;
$$;

create trigger odometer_readings_guard_update
  before update on public.odometer_readings
  for each row execute function private.odometer_readings_guard();

comment on table public.odometer_readings is
  'Odczyty licznika. Bez DELETE i bez zmian; korekta tylko unieważnieniem z powodem (void_odometer_reading). '
  'Monotoniczność w czasie i limit 1000 km na dobę: trigger odometer_readings_check (F4, D-031).';

-- =====================================================================================================================
-- Funkcje /rpc
-- =====================================================================================================================

-- Kierowca: aktywne konto z rolą pracownika albo admina (księgowość tylko czyta).
create function private.require_driver()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not (private.is_active_member() and (private.has_role('employee') or private.has_role('admin'))) then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
end;
$$;

create function private.check_odometer_input(p_km numeric)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_km is not null and (p_km < 0 or p_km >= 10000000 or p_km <> round(p_km, 1)) then
    raise exception 'Stan licznika: liczba km od 0 do 9 999 999.' using errcode = '22023';
  end if;
end;
$$;

-- Wydanie: własna rezerwacja w stanie booked, od 15 min przed początkiem do końca. Auto spalinowe wymaga licznika;
-- w Tesli licznik pochodzi z API, a wpis jest opcjonalny (do porównania, R-05).
create function public.check_out(p_reservation_id uuid, p_odometer_km numeric default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res   public.reservations%rowtype;
  v_kind  public.vehicle_kind;
  v_usage uuid;
begin
  perform private.require_driver();
  perform private.check_odometer_input(p_odometer_km);

  -- Cudza rezerwacja wygląda jak nieistniejąca (bez potwierdzania, że istnieje).
  select * into v_res from public.reservations r
   where r.id = p_reservation_id and r.user_id = (select auth.uid())
   for update;
  if not found then
    raise exception 'Nie ma takiej rezerwacji.' using errcode = 'P0002';
  end if;
  if v_res.status <> 'booked' then
    raise exception 'Ta rezerwacja nie czeka na wydanie.' using errcode = 'FG010';
  end if;
  if now() < lower(v_res.period) - interval '15 minutes' then
    raise exception 'Auto można odebrać najwcześniej 15 minut przed początkiem rezerwacji.' using errcode = 'FG011';
  end if;
  if now() >= upper(v_res.period) then
    raise exception 'Ta rezerwacja już się skończyła.' using errcode = 'FG012';
  end if;

  select v.kind into v_kind from public.vehicles v where v.id = v_res.vehicle_id and v.is_active;
  if not found then
    raise exception 'Auto jest wyłączone z użytku.' using errcode = 'FG017';
  end if;
  if v_kind = 'ice' and p_odometer_km is null then
    raise exception 'Podaj stan licznika.' using errcode = 'FG013';
  end if;
  -- Komunikat bez osoby. Wyścig dwóch wydań rozstrzyga indeks reservations_one_in_use_per_vehicle.
  if exists (select 1 from public.reservations r where r.vehicle_id = v_res.vehicle_id and r.status = 'in_use') then
    raise exception 'Auto nie zostało jeszcze zwrócone po poprzedniej rezerwacji.' using errcode = 'FG014';
  end if;

  insert into public.vehicle_usages (reservation_id, checked_out_at, checked_out_by)
  values (v_res.id, now(), (select auth.uid()))
  returning id into v_usage;

  if p_odometer_km is not null then
    insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source, recorded_by)
    values (v_res.vehicle_id, v_usage, now(), p_odometer_km, 'manual', (select auth.uid()));
  end if;

  update public.reservations set status = 'in_use' where id = v_res.id;
  return v_usage;
end;
$$;

-- Zwrot: własna rezerwacja w stanie in_use. Wcześniejszy zwrot skraca okres do chwili zwrotu (auto wolne od razu);
-- zwrot przed początkiem okresu (wydanie do 15 min wcześniej) skraca go do minuty. Spóźniony zwrot nie wydłuża
-- okresu (mógłby nachodzić na następną rezerwację); rzeczywisty czas jest w vehicle_usages.
create function public.check_in(p_reservation_id uuid, p_odometer_km numeric default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res  public.reservations%rowtype;
  v_kind public.vehicle_kind;
  v_end  timestamptz;
begin
  perform private.require_driver();
  perform private.check_odometer_input(p_odometer_km);

  select * into v_res from public.reservations r
   where r.id = p_reservation_id and r.user_id = (select auth.uid())
   for update;
  if not found then
    raise exception 'Nie ma takiej rezerwacji.' using errcode = 'P0002';
  end if;
  if v_res.status <> 'in_use' then
    raise exception 'Auto z tej rezerwacji nie jest wydane.' using errcode = 'FG015';
  end if;

  select v.kind into v_kind from public.vehicles v where v.id = v_res.vehicle_id;
  if v_kind = 'ice' and p_odometer_km is null then
    raise exception 'Podaj stan licznika.' using errcode = 'FG013';
  end if;

  update public.vehicle_usages
     set checked_in_at = now(), checked_in_by = (select auth.uid())
   where reservation_id = v_res.id and checked_in_at is null;

  if p_odometer_km is not null then
    insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source, recorded_by)
    select v_res.vehicle_id, u.id, now(), p_odometer_km, 'manual', (select auth.uid())
      from public.vehicle_usages u where u.reservation_id = v_res.id;
  end if;

  if now() < upper(v_res.period) then
    v_end := least(upper(v_res.period), greatest(now(), lower(v_res.period) + interval '1 minute'));
    update public.reservations
       set status = 'returned', period = tstzrange(lower(v_res.period), v_end, '[)')
     where id = v_res.id;
  else
    update public.reservations set status = 'returned' where id = v_res.id;
  end if;
end;
$$;

-- Anulowanie własnej rezerwacji przed wydaniem auta, także już rozpoczętej (auto nieodebrane zwalnia się od razu).
-- Anulowana rezerwacja niczego nie pokrywa, więc anulowanie po fakcie nie ukryje przejazdu.
create function public.cancel_reservation(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.reservation_status;
begin
  perform private.require_driver();

  select r.status into v_status from public.reservations r
   where r.id = p_reservation_id and r.user_id = (select auth.uid())
   for update;
  if not found then
    raise exception 'Nie ma takiej rezerwacji.' using errcode = 'P0002';
  end if;
  if v_status <> 'booked' then
    raise exception 'Anulować można tylko rezerwację przed wydaniem auta.' using errcode = 'FG016';
  end if;

  update public.reservations set status = 'cancelled' where id = p_reservation_id;
end;
$$;

-- Unieważnienie odczytu (Z-04): aktywny admin, powód 10–500 znaków, nie własny odczyt (dwie pary oczu, jak Z-07).
create function public.void_odometer_reading(p_reading_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason      text := btrim(p_reason);
  v_recorded_by uuid;
begin
  perform private.require_admin();
  if v_reason is null or char_length(v_reason) not between 10 and 500 then
    raise exception 'Powód: od 10 do 500 znaków.' using errcode = '22023';
  end if;

  select o.recorded_by into v_recorded_by from public.odometer_readings o
   where o.id = p_reading_id and o.voided_at is null
   for update;
  if not found then
    raise exception 'Nie ma ważnego odczytu o tym identyfikatorze.' using errcode = 'P0002';
  end if;
  if v_recorded_by = (select auth.uid()) then
    raise exception 'Własny odczyt unieważnia inny administrator.' using errcode = '42501';
  end if;

  update public.odometer_readings
     set voided_reason = v_reason, voided_at = now(), voided_by = (select auth.uid())
   where id = p_reading_id;
end;
$$;

revoke execute on function
  private.reservations_enforce_rules(),
  private.odometer_readings_check(),
  private.odometer_readings_guard(),
  private.require_driver(),
  private.check_odometer_input(numeric)
from public, anon, authenticated, service_role;

revoke execute on function
  public.check_out(uuid, numeric),
  public.check_in(uuid, numeric),
  public.cancel_reservation(uuid),
  public.void_odometer_reading(uuid, text)
from public, anon, authenticated, service_role;
grant execute on function
  public.check_out(uuid, numeric),
  public.check_in(uuid, numeric),
  public.cancel_reservation(uuid),
  public.void_odometer_reading(uuid, text)
to authenticated;
