-- Poprawki po przeglądzie bezpieczeństwa F4 (D-032).
--
-- W1. Auto niezwrócone (konto wyłączone, zmiana roli, brak zwrotu) blokowało kolejne wydania bez wyjścia w aplikacji.
--     public.admin_check_in(): aktywny admin zwraca cudzą rezerwację z powodem (10–500 znaków) i licznikiem, tą samą
--     logiką co check_in (wspólna private.complete_check_in). Nie własną (dwie pary oczu; własną zwraca check_in).
--     Powód w vehicle_usages.admin_check_in_reason, więc trafia do dziennika razem z autorem.
-- W2. Wydanie do 15 min przed początkiem nie może wejść w cudzą rezerwację, która jeszcze trwa (nieodebraną):
--     zdarzenia z tych minut przypisałyby się do niej (osoba „powiązana” bez związku). FG018.
-- W3. Zasada pokrycia zapisana przy kolumnie period_set_at: rezerwacja pokrywa zdarzenie tylko, gdy period_set_at
--     jest wcześniejsze niż zdarzenie; tolerancja ±30 min dotyczy wyłącznie krawędzi okresu. Reguły w F6.
-- D1. Trigger progów i statusów pomija tylko właściciela bazy (postgres: migracje, funkcje SECURITY DEFINER,
--     SQL Editor; supabase_admin lokalnie). Każda inna rola z prawem zapisu (np. service_role, gdyby je dostał)
--     podlega kontrolom; wcześniej kontrole obejmowały wyłącznie authenticated.
-- D2. Odczyt wyższy niż późniejszy (dane spływające nie po kolei) ma własny kod FG025 zamiast mylącego FG021.
--
-- Nowe kody: FG018 auto zarezerwowane przed Twoją rezerwacją, FG025 odczyt wyższy niż późniejszy.

-- =====================================================================================================================
-- D1: progi i statusy dla każdej roli poza właścicielem
-- =====================================================================================================================

create or replace function private.reservations_enforce_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_admin boolean := false;
  v_active   integer;
begin
  -- Lista wyjątków, nie lista kontrolowanych: nowa rola z prawem zapisu jest kontrolowana domyślnie.
  if current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if (tg_op = 'INSERT' and new.status <> 'booked')
     or (tg_op = 'UPDATE' and new.status is distinct from old.status
         and not (old.status = 'booked' and new.status = 'cancelled')) then
    raise exception 'Wydanie i zwrot zmieniają status tylko przez funkcje wydania i zwrotu.' using errcode = 'FG005';
  end if;

  -- Admin (korekty, serwis) bez progów, tylko przez API jako authenticated. Inne role nie czytają user_roles
  -- i nie mają tu wyjątku.
  if current_user = 'authenticated' then
    select exists (select 1 from public.user_roles r where r.user_id = (select auth.uid()) and r.role = 'admin')
      into v_is_admin;
  end if;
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

-- =====================================================================================================================
-- W3: zasada pokrycia
-- =====================================================================================================================

comment on column public.reservations.period_set_at is
  'Chwila ostatniego ustawienia okresu (trigger; skrócenie jej nie zmienia). Rezerwacja pokrywa zdarzenie tylko, '
  'gdy period_set_at < chwila zdarzenia, bez tolerancji. Tolerancja ±30 min dotyczy wyłącznie krawędzi okresu '
  '(D-032, Z-06).';

-- =====================================================================================================================
-- D2: osobny kod dla odczytu wyższego niż późniejszy
-- =====================================================================================================================

create or replace function private.odometer_readings_check()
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

  if new.km < v_prev_km then
    raise exception 'Stan licznika jest niższy niż wcześniej zapisany.' using errcode = 'FG021';
  end if;
  if new.km > v_next_km then
    raise exception 'Stan licznika jest wyższy niż odczyt zapisany później.' using errcode = 'FG025';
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

-- =====================================================================================================================
-- W2: wydanie przed początkiem bez wchodzenia w cudzą rezerwację
-- =====================================================================================================================

create or replace function public.check_out(p_reservation_id uuid, p_odometer_km numeric default null)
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
  -- W2: przed początkiem własnego okresu auto może mieć jeszcze cudzą, nieodebraną rezerwację (booked). Wydana
  -- to FG014; zwrócona nie blokuje (auto wróciło, okres skrócony do zwrotu, najwyżej do minuty od początku).
  -- Zagnieżdżone IF: plpgsql nie gwarantuje skróconego AND, a zakres po początku byłby pusty-odwrócony (błąd).
  if now() < lower(v_res.period) then
    if exists (
         select 1 from public.reservations r
          where r.vehicle_id = v_res.vehicle_id and r.id <> v_res.id and r.status = 'booked'
            and r.period && tstzrange(now(), lower(v_res.period), '[)')) then
      raise exception 'Auto jest jeszcze zarezerwowane przed początkiem tej rezerwacji.' using errcode = 'FG018';
    end if;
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

-- =====================================================================================================================
-- W1: zwrot przez admina; wspólna logika zwrotu
-- =====================================================================================================================

alter table public.vehicle_usages
  add column admin_check_in_reason text
    constraint vehicle_usages_admin_reason_check check (char_length(admin_check_in_reason) between 10 and 500),
  add constraint vehicle_usages_admin_reason_returned_check
    check (admin_check_in_reason is null or checked_in_at is not null);

comment on column public.vehicle_usages.admin_check_in_reason is
  'Powód zwrotu przez admina (admin_check_in, W1 D-032); puste przy zwrocie przez kierowcę.';

-- Zwrot zablokowanej już rezerwacji w stanie in_use (wywołujący sprawdza uprawnienia i status). Wcześniejszy zwrot
-- skraca okres do chwili zwrotu (przed początkiem: do minuty); spóźniony nie wydłuża okresu (rzeczywisty czas jest
-- w vehicle_usages). Zwracający to auth.uid() (kierowca albo admin).
create function private.complete_check_in(p_res public.reservations, p_km numeric, p_reason text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_kind public.vehicle_kind;
  v_end  timestamptz;
begin
  select v.kind into v_kind from public.vehicles v where v.id = p_res.vehicle_id;
  if v_kind = 'ice' and p_km is null then
    raise exception 'Podaj stan licznika.' using errcode = 'FG013';
  end if;

  update public.vehicle_usages
     set checked_in_at = now(), checked_in_by = (select auth.uid()), admin_check_in_reason = p_reason
   where reservation_id = p_res.id and checked_in_at is null;

  if p_km is not null then
    insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source, recorded_by)
    select p_res.vehicle_id, u.id, now(), p_km, 'manual', (select auth.uid())
      from public.vehicle_usages u where u.reservation_id = p_res.id;
  end if;

  if now() < upper(p_res.period) then
    v_end := least(upper(p_res.period), greatest(now(), lower(p_res.period) + interval '1 minute'));
    update public.reservations
       set status = 'returned', period = tstzrange(lower(p_res.period), v_end, '[)')
     where id = p_res.id;
  else
    update public.reservations set status = 'returned' where id = p_res.id;
  end if;
end;
$$;

create or replace function public.check_in(p_reservation_id uuid, p_odometer_km numeric default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservations%rowtype;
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

  perform private.complete_check_in(v_res, p_odometer_km, null);
end;
$$;

create function public.admin_check_in(p_reservation_id uuid, p_odometer_km numeric, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(p_reason);
  v_res    public.reservations%rowtype;
begin
  perform private.require_admin();
  perform private.check_odometer_input(p_odometer_km);
  if v_reason is null or char_length(v_reason) not between 10 and 500 then
    raise exception 'Powód: od 10 do 500 znaków.' using errcode = '22023';
  end if;

  select * into v_res from public.reservations r where r.id = p_reservation_id for update;
  if not found then
    raise exception 'Nie ma takiej rezerwacji.' using errcode = 'P0002';
  end if;
  if v_res.user_id = (select auth.uid()) then
    raise exception 'Własną rezerwację zwracasz zwykłym zwrotem.' using errcode = '42501';
  end if;
  if v_res.status <> 'in_use' then
    raise exception 'Auto z tej rezerwacji nie jest wydane.' using errcode = 'FG015';
  end if;

  perform private.complete_check_in(v_res, p_odometer_km, v_reason);
end;
$$;

revoke execute on function private.complete_check_in(public.reservations, numeric, text)
  from public, anon, authenticated, service_role;
revoke execute on function public.admin_check_in(uuid, numeric, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_check_in(uuid, numeric, text) to authenticated;
