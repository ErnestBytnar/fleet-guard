-- Przegląd bezpieczeństwa F5–F6, W-1 (decyzja z 2026-12-14, D-034): przedział użycia (wydanie–zwrot) pokrywa
-- zdarzenia najwyżej do początku następnej nieanulowanej rezerwacji tego auta. Wcześniej auto niezwrócone w systemie
-- pokrywało wszystko do zwrotu, więc prywatny przejazd, ładowanie albo tankowanie w tym czasie nie dawało R-02,
-- R-06 ani R-07. Sam spóźniony zwrot ocenia nowa reguła R-09 (lib/rules/r09-late-return.ts).
--
-- Do tego okres rezerwacji (±30 min) nie pokrywa zdarzenia, gdy auto jest w tej chwili wydane w innej rezerwacji:
-- następna osoba nie mogła go odebrać (FG014), więc zdarzenie w czasie spóźnionego zwrotu nie trafia do niej, tylko
-- zostaje bez przypisania (alert R-02, R-06, R-07), a spóźniony zwrot ocenia R-09.
--
-- Reszta zasady bez zmian (D-032, I3): auto, nieanulowana, period_set_at wcześniejsze niż zdarzenie, okres ±30 min
-- albo przedział użycia; przy kilku kandydatach wygrywa ta z wydanym autem. Ta sama zasada: lib/rules/coverage.ts.

create or replace function private.covering_reservation(p_vehicle_id uuid, p_at timestamptz)
returns uuid
language sql
stable
set search_path = ''
as $$
  with candidate as (
    select r.id, r.period,
           (u.checked_out_at is not null and p_at >= u.checked_out_at
            and (u.checked_in_at is null or p_at < u.checked_in_at)
            and not exists (
              select 1 from public.reservations n
               where n.vehicle_id = r.vehicle_id
                 and n.id <> r.id
                 and n.status <> 'cancelled'
                 and lower(n.period) > lower(r.period)
                 and lower(n.period) <= p_at)) as in_usage
      from public.reservations r
      left join public.vehicle_usages u on u.reservation_id = r.id
     where r.vehicle_id = p_vehicle_id
       and r.status <> 'cancelled'
       and r.period_set_at < p_at
  )
  select c.id
    from candidate c
   where c.in_usage
      or (p_at >= lower(c.period) - interval '30 minutes' and p_at < upper(c.period) + interval '30 minutes'
          and not exists (
            select 1 from public.vehicle_usages o
              join public.reservations orr on orr.id = o.reservation_id
             where orr.vehicle_id = p_vehicle_id
               and o.reservation_id <> c.id
               and p_at >= o.checked_out_at
               and (o.checked_in_at is null or p_at < o.checked_in_at)))
   order by c.in_usage desc,
            (c.period @> p_at) desc,
            least(abs(extract(epoch from p_at - lower(c.period))), abs(extract(epoch from p_at - upper(c.period)))),
            c.id
   limit 1
$$;

revoke execute on function private.covering_reservation(uuid, timestamptz) from public, anon, authenticated, service_role;
