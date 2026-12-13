-- Przypisanie zdarzenia do rezerwacji a rzeczywisty przedział użycia (SECURITY.md I3, D-032).
--
-- Spóźniony zwrot nie wydłuża okresu rezerwacji (mógłby nachodzić na następną), więc samo pokrycie okresem
-- przypisałoby tankowanie osoby, która ma auto po końcu okresu, do nikogo (alert R-02) albo do następnej osoby.
-- Rezerwacja pokrywa zdarzenie, gdy:
-- - dotyczy auta, nie jest anulowana, a jej okres ustawiono (period_set_at) WCZEŚNIEJ niż zdarzenie (bez zmian);
-- - zdarzenie mieści się w okresie ±30 min ALBO w przedziale wydanie–zwrot (auto niezwrócone: bez końca).
-- Przy kilku kandydatach wygrywa ta, w której auto faktycznie było wydane, potem okres zawierający zdarzenie, potem
-- najbliższa krawędź. Ta sama zasada jest w lib/rules/coverage.ts (reguły R-02, R-06, R-07, R-08).

create or replace function private.covering_reservation(p_vehicle_id uuid, p_at timestamptz)
returns uuid
language sql
stable
set search_path = ''
as $$
  select r.id
    from public.reservations r
    left join public.vehicle_usages u on u.reservation_id = r.id
   where r.vehicle_id = p_vehicle_id
     and r.status <> 'cancelled'
     and r.period_set_at < p_at
     and ((p_at >= lower(r.period) - interval '30 minutes' and p_at < upper(r.period) + interval '30 minutes')
          or (u.checked_out_at is not null and p_at >= u.checked_out_at
              and (u.checked_in_at is null or p_at < u.checked_in_at)))
   order by (u.checked_out_at is not null and p_at >= u.checked_out_at
             and (u.checked_in_at is null or p_at < u.checked_in_at)) desc,
            (r.period @> p_at) desc,
            least(abs(extract(epoch from p_at - lower(r.period))), abs(extract(epoch from p_at - upper(r.period)))),
            r.id
   limit 1
$$;

revoke execute on function private.covering_reservation(uuid, timestamptz) from public, anon, authenticated, service_role;
