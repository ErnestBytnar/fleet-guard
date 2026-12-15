-- D-040 (przegląd bezpieczeństwa D-039: W-1, W-2, W-3). Uzupełnia D-039, żeby rezerwacja nie znikała z danych reguł
-- i nie przesuwała alertu na inne osoby także tymi drogami:
-- 1. W-1: rezerwacja wstecz (FG001, tolerancja 15 min) obowiązuje każdą rolę API, także admina, przy INSERT i przy
--    zmianie początku okresu. Dotąd admin mógł przez REST przenieść cudzą przyszłą rezerwację w przeszłość (bez
--    komentarza), a potem zakończonej nikt poza funkcją admina nie zmienił. Admin dalej bez progów długości i liczby.
-- 2. W-2: admin_amend_reservation tylko skraca okres (nowy zawiera się w starym) albo anuluje; skrócona rozpoczęta
--    rezerwacja zostaje rozpoczęta. Przesunięcie i wydłużenie pozwalały wstawić cudzą rezerwację w lukę przy
--    zdarzeniu i wypchnąć siebie z osób powiązanych.
-- 3. W-3: rezerwacja liczy się jako rozpoczęta od początku minus 30 min, tak jak pokrycie zdarzeń (tolerancja ±30 min,
--    lib/rules/coverage.ts, private.covering_reservation). Dotąd tankowanie 20 min przed początkiem, a potem anulowanie
--    przed początkiem usuwało rezerwację z danych reguł. W tym oknie anulowanie skraca ją do [początek, początek + 1 s)
--    (status booked, period_set_at bez zmian), a REST jej nie anuluje (FG007) i nie przesuwa (FG008).
-- Reszta jak w 20261215145125_d039_reservation_past_protection.sql; uprawnienia bez zmian (create or replace).

-- ---------------------------------------------------------------------------------------------------------------------
-- Trigger
-- ---------------------------------------------------------------------------------------------------------------------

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
      if new.period is distinct from old.period
         and (lower(new.period) <> lower(old.period) or upper(new.period) < now()) then
        raise exception 'Nie można zmienić części rezerwacji, która już minęła.' using errcode = 'FG008';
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

-- ---------------------------------------------------------------------------------------------------------------------
-- Anulowanie: wcześniej niż 30 min przed początkiem anuluje, potem skraca, po końcu odmawia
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

  if now() < lower(v_res.period) - interval '30 minutes' then
    update public.reservations set status = 'cancelled' where id = v_res.id;
  else
    -- Rozpoczęta (od 30 min przed początkiem, jak tolerancja pokrycia), nieodebrana: koniec do teraz, a przed
    -- początkiem do początku + 1 s (zakres niepusty). Auto wolne, minione godziny i tolerancja przed początkiem
    -- zostają w danych reguł; skrócenie nie zmienia period_set_at.
    update public.reservations
       set period = tstzrange(lower(v_res.period),
                              case when now() > lower(v_res.period) then now() else lower(v_res.period) + interval '1 second' end,
                              '[)')
     where id = v_res.id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Poprawka admina: tylko skrócenie albo anulowanie
-- ---------------------------------------------------------------------------------------------------------------------

create or replace function public.admin_amend_reservation(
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
  v_period tstzrange;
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
  if lower(v_res.period) - interval '30 minutes' > now() or v_res.status = 'cancelled' then
    raise exception 'Funkcja poprawia tylko rozpoczętą albo zakończoną, nieanulowaną rezerwację.' using errcode = 'FG009';
  end if;
  if v_res.status = 'in_use' then
    raise exception 'Auto z tej rezerwacji jest wydane: najpierw zwrot.' using errcode = 'FG009';
  end if;
  if p_cancel and v_res.status <> 'booked' then
    raise exception 'Anulować można tylko rezerwację przed odebraniem auta.' using errcode = 'FG016';
  end if;

  if p_period is not null then
    if isempty(p_period) or lower_inf(p_period) or upper_inf(p_period) then
      raise exception 'Nieprawidłowy okres.' using errcode = '22023';
    end if;
    v_period := tstzrange(lower(p_period), upper(p_period), '[)');
    -- D-040 (W-2): tylko skrócenie. Przesunięcie albo wydłużenie wstawiałoby rezerwację w lukę przy zdarzeniu.
    if v_period = v_res.period or not (v_period <@ v_res.period) then
      raise exception 'Funkcja tylko skraca okres (nowy okres w starym).' using errcode = '22023';
    end if;
    -- Skrócona rozpoczęta rezerwacja zostaje rozpoczęta (inaczej REST mógłby ją potem przesunąć bez komentarza).
    if lower(v_period) - interval '30 minutes' > now() then
      raise exception 'Skrócona rezerwacja musi zaczynać się najpóźniej 30 minut od teraz.' using errcode = '22023';
    end if;
  end if;

  update public.reservations
     set status = case when p_cancel then 'cancelled'::public.reservation_status else status end,
         period = coalesce(v_period, period),
         correction_reason = v_reason,
         corrected_by = (select auth.uid()),
         corrected_at = now()
   where id = v_res.id;
end;
$$;

comment on function public.admin_amend_reservation(uuid, tstzrange, boolean, text) is
  'D-039, D-040: skrócenie albo anulowanie cudzej rozpoczętej (od 30 min przed początkiem) albo zakończonej rezerwacji '
  'z komentarzem w dzienniku.';
