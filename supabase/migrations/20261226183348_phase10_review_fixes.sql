-- Poprawki po przeglądzie bezpieczeństwa fazy 10 (S-11, S-12, S-13, S-18). Zgodne wstecz: aplikacja nie zmienia
-- się, zmienia się moment liczenia użyć celu i zakres dziennika dla samego licznika.
--
-- 1. S-11: cena zapisana w danych auta przez trigger synchronizacji z historią nie tworzy nowego wpisu „od dziś”.
--    Wcześniej poprawka obowiązującego wpisu wstecznego dodawała niewidoczny wpis z dzisiejszą datą, który od tej
--    pory zamrażał cenę bieżącą; usunięcie wpisu na dziś odtwarzało go z poprzednią ceną.
-- 2. S-12: licznik użyć celu rośnie przy odbiorze auta (booked → in_use), nie przy zapisie rezerwacji: pętla
--    zapisz–anuluj przez REST nie wypycha celu na górę listy. Stan licznika przeliczony z rezerwacji odebranych.
-- 3. S-18: zmiana samego licznika (use_count, last_used_at) nie trafia do dziennika; nazwa, ukrycie i autor ukrycia
--    nadal tak. Trigger dziennika rozdzielony na INSERT/DELETE i UPDATE z warunkiem.
-- 4. S-13: stare cele ze znakami formatującymi (sprzed D-047) oczyszczone, ograniczenie zwalidowane. Wcześniej
--    NOT VALID blokowało ukrycie takiego celu i zapis rezerwacji, która go wymienia.

-- =====================================================================================================================
-- 1. Historia cen
-- =====================================================================================================================

create or replace function private.vehicles_record_price()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Zapis z triggera synchronizacji (vehicle_prices → vehicles) już wynika z historii: bez nowego wpisu (S-11).
  if pg_trigger_depth() > 1 then
    return null;
  end if;
  if new.fuel_price_pln is not null
     and (tg_op = 'INSERT' or new.fuel_price_pln is distinct from old.fuel_price_pln) then
    insert into public.vehicle_prices (vehicle_id, price_pln, valid_from)
    values (new.id, new.fuel_price_pln, (now() at time zone 'Europe/Warsaw')::date)
    on conflict (vehicle_id, valid_from) do update set price_pln = excluded.price_pln
      where public.vehicle_prices.price_pln is distinct from excluded.price_pln;
  end if;
  return null;
end;
$$;

-- =====================================================================================================================
-- 2. Licznik użyć celu przy odbiorze
-- =====================================================================================================================

drop trigger reservations_count_purposes on public.reservations;

create trigger reservations_count_purposes after update of status on public.reservations
  for each row when (old.status = 'booked' and new.status = 'in_use')
  execute function private.count_reservation_purposes();

-- =====================================================================================================================
-- 3. Dziennik celów bez samego licznika
-- =====================================================================================================================

drop trigger reservation_purposes_audit on public.reservation_purposes;

create trigger reservation_purposes_audit after insert or delete on public.reservation_purposes
  for each row execute function private.audit_row_change('id');

create trigger reservation_purposes_audit_update after update on public.reservation_purposes
  for each row when (
    old.name is distinct from new.name
    or old.hidden_at is distinct from new.hidden_at
    or old.hidden_by is distinct from new.hidden_by
    or old.created_by is distinct from new.created_by
    or old.created_at is distinct from new.created_at
    or old.id is distinct from new.id
  )
  execute function private.audit_row_change('id');

-- Stan licznika z rezerwacji odebranych (in_use, returned); dane pochodne, poza dziennikiem (warunek wyżej).
update public.reservation_purposes p
   set use_count = coalesce(c.n, 0), last_used_at = c.last_at
  from public.reservation_purposes p2
  left join (select lower(btrim(x)) as name, count(*)::int as n, max(r.created_at) as last_at
               from public.reservations r, unnest(string_to_array(r.purpose, ',')) as x
              where r.status in ('in_use', 'returned')
              group by 1) c on c.name = lower(p2.name)
 where p2.id = p.id
   and (p.use_count, p.last_used_at) is distinct from (coalesce(c.n, 0), c.last_at);

-- =====================================================================================================================
-- 4. Stare cele ze znakami formatującymi
-- =====================================================================================================================

-- Nazwa po usunięciu znaków formatujących za krótka albo równa innemu celowi: wpis usunięty (rezerwacje trzymają
-- cel jako tekst, więc nic nie tracą; usunięcie trafia do dziennika). Pozostałe: nazwa oczyszczona.
delete from public.reservation_purposes p
 where p.name ~ '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]'
   and (char_length(btrim(regexp_replace(p.name, '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'))) < 3
        or exists (select 1 from public.reservation_purposes o
                    where o.id <> p.id
                      and lower(o.name) = lower(btrim(regexp_replace(p.name, '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g')))));

update public.reservation_purposes p
   set name = btrim(regexp_replace(p.name, '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'))
 where p.name ~ '[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]';

alter table public.reservation_purposes validate constraint reservation_purposes_no_format_chars;
