-- D-048: admin zmienia przyszłą rezerwację innej osoby albo własną (F-2: awaria lub serwis auta, zwolnienie
-- lekarskie, wyłączenie konta). Dotąd admin mógł ją tylko anulować przez REST, bez komentarza, a przenieść na inne
-- auto nie mógł wcale (vehicle_id bez uprawnienia UPDATE), więc wyłączenie auta z przyszłą rezerwacją (FG031) było
-- w aplikacji ślepą uliczką.
--
-- public.admin_change_upcoming_reservation(rezerwacja, nowe auto, nowy okres, anulowanie, komentarz):
-- - tylko admin; komentarz 10–500 znaków; anulowanie albo zmiana auta i/lub okresu, nie obie naraz;
-- - tylko rezerwacja przed odbiorem (booked, niezwolniona), która jeszcze się nie rozpoczęła (początek ponad 30 min
--   od teraz, D-040). Rezerwacja przyszła nie pokrywa jeszcze żadnych zdarzeń, więc zmiana nie przesuwa alertów.
--   Rozpoczętą poprawia nadal tylko admin_amend_reservation (skrócenie albo anulowanie);
-- - nowy okres nie zaczyna się w przeszłości (FG001, jak dla każdej roli); kolizję odrzuca EXCLUDE (23P01),
--   wyłączone auto trigger z blokadą (FG017, D-047);
-- - correction_reason, corrected_by i corrected_at jak przy admin_amend_reservation; zmiana w dzienniku.

create function public.admin_change_upcoming_reservation(
  p_reservation_id uuid,
  p_vehicle_id uuid,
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
  v_cancel boolean := coalesce(p_cancel, false);
  v_res    public.reservations%rowtype;
  v_period tstzrange;
begin
  perform private.require_admin();
  if v_reason is null or char_length(v_reason) not between 10 and 500 then
    raise exception 'Komentarz: od 10 do 500 znaków.' using errcode = '22023';
  end if;
  if v_cancel = (p_vehicle_id is not null or p_period is not null) then
    raise exception 'Podaj anulowanie albo zmianę auta lub terminu.' using errcode = '22023';
  end if;

  select * into v_res from public.reservations r where r.id = p_reservation_id for update;
  if not found then
    raise exception 'Nie ma takiej rezerwacji.' using errcode = 'P0002';
  end if;
  if v_res.status <> 'booked' or v_res.released_at is not null then
    raise exception 'Zmienić można tylko rezerwację przed odebraniem auta.' using errcode = 'FG016';
  end if;
  if lower(v_res.period) - interval '30 minutes' <= now() then
    raise exception 'Rezerwacja już się rozpoczęła: popraw ją skróceniem albo anulowaniem z komentarzem.' using errcode = 'FG009';
  end if;

  if p_period is not null then
    if isempty(p_period) or lower_inf(p_period) or upper_inf(p_period) then
      raise exception 'Nieprawidłowy okres.' using errcode = '22023';
    end if;
    v_period := tstzrange(lower(p_period), upper(p_period), '[)');
    if lower(v_period) < now() - interval '15 minutes' then
      raise exception 'Rezerwacja nie może zaczynać się w przeszłości.' using errcode = 'FG001';
    end if;
  end if;
  if not v_cancel and coalesce(p_vehicle_id, v_res.vehicle_id) = v_res.vehicle_id
     and coalesce(v_period, v_res.period) = v_res.period then
    raise exception 'Nowe auto i termin są takie same jak obecne.' using errcode = '22023';
  end if;

  update public.reservations
     set status = case when v_cancel then 'cancelled'::public.reservation_status else status end,
         vehicle_id = coalesce(p_vehicle_id, vehicle_id),
         period = coalesce(v_period, period),
         correction_reason = v_reason,
         corrected_by = (select auth.uid()),
         corrected_at = now()
   where id = v_res.id;
end;
$$;

revoke execute on function public.admin_change_upcoming_reservation(uuid, uuid, tstzrange, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_change_upcoming_reservation(uuid, uuid, tstzrange, boolean, text) to authenticated;
