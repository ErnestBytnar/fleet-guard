-- D-039 (audyt A-01, zmiana Z-05): przeszłość rezerwacji jest dowodem dla reguł.
-- Problem: anulowanie albo skrócenie rezerwacji, która już się zaczęła lub skończyła, usuwało ją z danych reguł
-- (anulowana nie pokrywa zdarzeń i nie wskazuje osoby powiązanej), więc alert z jej okresu wskazywał sąsiednie
-- rezerwacje. Pracownik mógł to zrobić funkcją cancel_reservation (także po końcu okresu), admin przez REST także
-- na cudzej rezerwacji albo na własnej (wyjście spod Z-07).
--
-- 1. Trigger reservations_rules, dla każdej roli poza właścicielem bazy (także admina, przed jego wyjątkiem progów):
--    - FG006: zakończonej rezerwacji (koniec okresu minął) nie zmienia nikt przez REST;
--    - FG007: rozpoczętej rezerwacji nie anuluje się przez REST;
--    - FG008: zmiana okresu rozpoczętej rezerwacji nie rusza minionej części (ten sam początek, koniec nie przed teraz).
--    Funkcje SECURITY DEFINER (wydanie, zwrot, anulowanie, poprawka admina) działają jako właściciel bazy i mają
--    własne kontrole.
-- 2. cancel_reservation: przed początkiem anuluje (status cancelled), po początku skraca koniec do teraz (status
--    zostaje booked: okres do teraz dalej pokrywa zdarzenia i wskazuje osobę), po końcu odmawia (FG012).
-- 3. admin_amend_reservation: jedyna droga zmiany cudzej rozpoczętej albo zakończonej rezerwacji; obowiązkowy
--    komentarz zapisany w wierszu (correction_reason/corrected_by/corrected_at), więc w dzienniku zmian razem
--    z autorem. Nie dla własnej rezerwacji ani utworzonej przez siebie dla innej osoby (D-036).

-- ---------------------------------------------------------------------------------------------------------------------
-- Kolumny poprawki admina (bez uprawnień UPDATE dla ról API; ustawia je tylko admin_amend_reservation)
-- ---------------------------------------------------------------------------------------------------------------------

alter table public.reservations
  add column correction_reason text,
  add column corrected_by uuid references public.profiles (id),
  add column corrected_at timestamptz,
  add constraint reservations_correction_check check (
    (correction_reason is null and corrected_by is null and corrected_at is null)
    or (correction_reason is not null and corrected_by is not null and corrected_at is not null
        and char_length(btrim(correction_reason)) between 10 and 500)
  );

comment on column public.reservations.correction_reason is
  'D-039: komentarz ostatniej poprawki admina (admin_amend_reservation); historia poprawek w audit_log.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Trigger: przeszłości rezerwacji nie zmienia żadna rola API
-- ---------------------------------------------------------------------------------------------------------------------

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

  -- D-039: przed wyjątkiem admina, więc dotyczy każdej roli API. Poprawka przeszłości tylko przez
  -- admin_amend_reservation (komentarz, dziennik), zwrot przez check_in/admin_check_in.
  if tg_op = 'UPDATE' then
    if upper(old.period) <= now() then
      raise exception 'Zakończonej rezerwacji nie można zmienić.' using errcode = 'FG006';
    end if;
    if lower(old.period) <= now() then
      if new.status = 'cancelled' and old.status <> 'cancelled' then
        raise exception 'Rozpoczętej rezerwacji nie można anulować; anulowanie skraca ją do teraz.' using errcode = 'FG007';
      end if;
      if new.period is distinct from old.period
         and (lower(new.period) <> lower(old.period) or upper(new.period) < now()) then
        raise exception 'Nie można zmienić części rezerwacji, która już minęła.' using errcode = 'FG008';
      end if;
    end if;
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Anulowanie: przed początkiem anuluje, po początku skraca do teraz, po końcu odmawia
-- ---------------------------------------------------------------------------------------------------------------------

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

  if now() < lower(v_res.period) then
    update public.reservations set status = 'cancelled' where id = v_res.id;
  else
    -- Rozpoczęta, nieodebrana: koniec do teraz (auto wolne), minione godziny zostają w danych reguł. Skrócenie
    -- nie zmienia period_set_at. Sekunda tylko przy anulowaniu dokładnie w chwili początku (zakres niepusty).
    update public.reservations
       set period = tstzrange(lower(v_res.period),
                              case when now() > lower(v_res.period) then now() else lower(v_res.period) + interval '1 second' end,
                              '[)')
     where id = v_res.id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Poprawka admina: cudza rozpoczęta albo zakończona rezerwacja, z komentarzem
-- ---------------------------------------------------------------------------------------------------------------------

create function public.admin_amend_reservation(
  p_reservation_id uuid,
  p_period tstzrange,
  p_cancel boolean,
  p_reason text
)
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
  if v_reason is null or char_length(v_reason) not between 10 and 500 then
    raise exception 'Komentarz: od 10 do 500 znaków.' using errcode = '22023';
  end if;
  if (p_period is null) = (coalesce(p_cancel, false) = false) then
    raise exception 'Podaj dokładnie jedną zmianę: nowy okres albo anulowanie.' using errcode = '22023';
  end if;

  select * into v_res from public.reservations r where r.id = p_reservation_id for update;
  if not found then
    raise exception 'Nie ma takiej rezerwacji.' using errcode = 'P0002';
  end if;
  -- Własna: osoba z rezerwacji albo jej autor (D-036: autor jest osobą powiązaną z alertami tej rezerwacji).
  if v_res.user_id = (select auth.uid()) or v_res.created_by = (select auth.uid()) then
    raise exception 'Własnej rezerwacji nie poprawiasz; poprawia ją inny administrator.' using errcode = '42501';
  end if;
  if lower(v_res.period) > now() or v_res.status = 'cancelled' then
    raise exception 'Funkcja poprawia tylko rozpoczętą albo zakończoną, nieanulowaną rezerwację.' using errcode = 'FG009';
  end if;
  if v_res.status = 'in_use' then
    raise exception 'Auto z tej rezerwacji jest wydane: najpierw zwrot.' using errcode = 'FG009';
  end if;
  if p_cancel and v_res.status <> 'booked' then
    raise exception 'Anulować można tylko rezerwację przed odebraniem auta.' using errcode = 'FG016';
  end if;
  if p_period is not null and (isempty(p_period) or lower_inf(p_period) or upper_inf(p_period)) then
    raise exception 'Nieprawidłowy okres.' using errcode = '22023';
  end if;

  update public.reservations
     set status = case when p_cancel then 'cancelled'::public.reservation_status else status end,
         period = case when p_period is null then period else tstzrange(lower(p_period), upper(p_period), '[)') end,
         correction_reason = v_reason,
         corrected_by = (select auth.uid()),
         corrected_at = now()
   where id = v_res.id;
end;
$$;

comment on function public.admin_amend_reservation(uuid, tstzrange, boolean, text) is
  'D-039: poprawka cudzej rozpoczętej albo zakończonej rezerwacji (okres albo anulowanie) z komentarzem w dzienniku.';

revoke execute on function public.admin_amend_reservation(uuid, tstzrange, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_amend_reservation(uuid, tstzrange, boolean, text) to authenticated;
