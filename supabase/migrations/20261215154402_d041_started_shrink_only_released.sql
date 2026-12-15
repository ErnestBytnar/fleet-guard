-- D-041 (przegląd regresji D-040, punkty 1 i 2):
-- 1. W oknie 30 min przed początkiem i w trakcie rezerwacji okres można tylko skracać, pracownik i admin (FG008).
--    Wydłużenie przez REST (ten sam początek, późniejszy koniec) ustawiało nowe period_set_at, więc rezerwacja
--    przestawała pokrywać minione zdarzenia, np. tankowanie 20 min przed początkiem (skutek W-3 inną drogą).
-- 2. Rezerwacja zwolniona przez cancel_reservation (anulowana w oknie albo zakończona przed odbiorem; status booked,
--    D-040) dostaje released_at. check_out jej nie wydaje (FG019), a ekran pokazuje ją jako „Zwolniona” bez akcji.
--    Kolumnę ustawia tylko funkcja: rola authenticated ma UPDATE tylko na (period, purpose, status).
-- Reszta jak w 20261215151558_d040_reservation_start_window.sql; sygnatury i uprawnienia funkcji bez zmian.

alter table public.reservations add column released_at timestamptz;

comment on column public.reservations.released_at is
  'D-041: chwila zwolnienia przez cancel_reservation (skrócenie zamiast anulowania, D-040); takiej rezerwacji nie da się odebrać.';

create or replace function private.reservations_enforce_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- Tolerancja pokrycia zdarzeń (coverage.ts: COVERAGE_TOLERANCE_MS): od tej chwili rezerwacja jest „rozpoczęta”.
  c_started_margin constant interval := interval '30 minutes';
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

  -- D-039, D-040: przed wyjątkiem admina, więc dotyczy każdej roli API. Poprawka przeszłości tylko przez
  -- admin_amend_reservation (skrócenie albo anulowanie, komentarz, dziennik), zwrot przez check_in/admin_check_in.
  if tg_op = 'UPDATE' then
    if upper(old.period) <= now() then
      raise exception 'Zakończonej rezerwacji nie można zmienić.' using errcode = 'FG006';
    end if;
    if lower(old.period) - c_started_margin <= now() then
      if new.status = 'cancelled' and old.status <> 'cancelled' then
        raise exception 'Rozpoczętej rezerwacji nie można anulować; anulowanie skraca ją do teraz.' using errcode = 'FG007';
      end if;
      -- D-041: w oknie i w trakcie okres można tylko skracać (ten sam początek, nowy koniec w starym okresie, nie
      -- w przeszłości). Wydłużenie ustawiało nowe period_set_at i odbierało rezerwacji pokrycie minionych zdarzeń.
      if new.period is distinct from old.period
         and (lower(new.period) <> lower(old.period) or not (new.period <@ old.period) or upper(new.period) < now()) then
        raise exception 'Rozpoczętą rezerwację można tylko skrócić, bez zmiany minionej części.' using errcode = 'FG008';
      end if;
    end if;
  end if;

  -- D-040 (W-1): bez rezerwacji wstecz także dla admina. Przy UPDATE tylko gdy zmienia się początek: wydłużenie
  -- trwającej rezerwacji (ten sam początek w przeszłości) jest dozwolone.
  if (tg_op = 'INSERT' or lower(new.period) is distinct from lower(old.period))
     and lower(new.period) < now() - interval '15 minutes' then
    raise exception 'Rezerwacja nie może zaczynać się w przeszłości.' using errcode = 'FG001';
  end if;

  -- Admin (korekty, serwis) bez progów długości i liczby, tylko przez API jako authenticated. Inne role nie czytają
  -- user_roles i nie mają tu wyjątku.
  if current_user = 'authenticated' then
    select exists (select 1 from public.user_roles r where r.user_id = (select auth.uid()) and r.role = 'admin')
      into v_is_admin;
  end if;
  if v_is_admin then
    return new;
  end if;

  if tg_op = 'INSERT' or new.period is distinct from old.period then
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

create or replace function public.cancel_reservation(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservations%rowtype;
begin
  perform private.require_driver();

  select * into v_res from public.reservations r
   where r.id = p_reservation_id and r.user_id = (select auth.uid())
   for update;
  if not found then
    raise exception 'Nie ma takiej rezerwacji.' using errcode = 'P0002';
  end if;
  if v_res.status <> 'booked' then
    raise exception 'Anulować można tylko rezerwację przed odebraniem auta.' using errcode = 'FG016';
  end if;
  if now() >= upper(v_res.period) then
    raise exception 'Ta rezerwacja już się skończyła.' using errcode = 'FG012';
  end if;

  if now() < lower(v_res.period) - interval '30 minutes' then
    update public.reservations set status = 'cancelled' where id = v_res.id;
  else
    -- Rozpoczęta (od 30 min przed początkiem, jak tolerancja pokrycia), nieodebrana: koniec do teraz, a przed
    -- początkiem do początku + 1 s (zakres niepusty). Auto wolne, minione godziny i tolerancja przed początkiem
    -- zostają w danych reguł; skrócenie nie zmienia period_set_at. D-041: released_at, zwolnionej nie da się odebrać.
    update public.reservations
       set period = tstzrange(lower(v_res.period),
                              case when now() > lower(v_res.period) then now() else lower(v_res.period) + interval '1 second' end,
                              '[)'),
           released_at = now()
     where id = v_res.id;
  end if;
end;
$$;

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
  -- D-041: rezerwacja zwolniona przez cancel_reservation (anulowana w oknie 30 min albo zakończona przed odbiorem).
  if v_res.released_at is not null then
    raise exception 'Ta rezerwacja została zwolniona; auta nie można z niej odebrać.' using errcode = 'FG019';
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
