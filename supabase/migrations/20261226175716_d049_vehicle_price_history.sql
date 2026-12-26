-- D-049: historia cen paliwa i energii (ulepszenie 3). Dotąd raport kosztów brał bieżącą cenę auta, więc zmiana ceny
-- przeliczała też miniony miesiąc, już rozliczony z księgowością. Teraz użycie liczy się po cenie obowiązującej
-- w dniu wydania auta (data lokalna, Europe/Warsaw).
--
-- - public.vehicle_prices: cena od dnia (valid_from), jedna na auto i dzień. Czyta admin i księgowość (raport kosztów),
--   zapisuje admin. W dzienniku: cena wstecz zmienia minione koszty.
-- - vehicles.fuel_price_pln zostaje jako cena bieżąca (formularz auta, lista aut). Baza trzyma obie w zgodzie:
--   zmiana ceny w danych auta zapisuje wpis od dziś; wpis historii obowiązujący dziś ustawia cenę bieżącą.
--   Wpis z datą przyszłą zacznie obowiązywać w raporcie od swojej daty; cena bieżąca w danych auta zmieni się przy
--   następnym zapisie ceny (dokumentujemy w README, bez crona).

create table public.vehicle_prices (
  id         uuid primary key default gen_random_uuid(),
  -- Ceny są częścią danych auta; aut nie usuwa nikt przez API (tylko porządki w testach i seedzie).
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  price_pln  numeric(6, 2) not null check (price_pln > 0),
  valid_from date not null check (valid_from >= date '2020-01-01'),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (vehicle_id, valid_from)
);

comment on table public.vehicle_prices is
  'Cena zł/l (spalinowe) albo zł/kWh (Tesla) od dnia valid_from (Europe/Warsaw). Raport kosztów liczy użycie po cenie z dnia wydania.';

alter table public.vehicle_prices enable row level security;

revoke all on public.vehicle_prices from anon, authenticated, service_role;
grant select (id, vehicle_id, price_pln, valid_from, created_at) on public.vehicle_prices to authenticated;
grant insert (vehicle_id, price_pln, valid_from) on public.vehicle_prices to authenticated;
grant update (price_pln) on public.vehicle_prices to authenticated;
grant delete on public.vehicle_prices to authenticated;

create policy "admin and accounting read vehicle prices" on public.vehicle_prices for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));
create policy "admin adds vehicle prices" on public.vehicle_prices for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('admin')));
create policy "admin updates vehicle prices" on public.vehicle_prices for update to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')))
  with check ((select private.is_active_member()) and (select private.has_role('admin')));
-- Usunięcie: pomyłkowy wpis (np. zła data przyszła). W dzienniku jak każda zmiana.
create policy "admin deletes vehicle prices" on public.vehicle_prices for delete to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));

create trigger vehicle_prices_audit after insert or update or delete on public.vehicle_prices
  for each row execute function private.audit_row_change('id');
create trigger vehicle_prices_reject_truncate before truncate on public.vehicle_prices
  for each statement execute function private.audit_reject_change();

-- Wpis historii obowiązujący dziś (najnowszy z valid_from <= dziś) ustawia cenę bieżącą auta. Bez SECURITY DEFINER:
-- pisze ten sam admin, który ma prawo zmienić cenę auta; zapis bez zmiany wartości pomijamy (koniec wzajemnych
-- wywołań z triggerem niżej).
create function private.vehicle_prices_sync_current()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_vehicle uuid := coalesce(new.vehicle_id, old.vehicle_id);
  v_price   numeric(6, 2);
begin
  select p.price_pln into v_price
    from public.vehicle_prices p
   where p.vehicle_id = v_vehicle and p.valid_from <= (now() at time zone 'Europe/Warsaw')::date
   order by p.valid_from desc
   limit 1;
  if v_price is not null then
    update public.vehicles v set fuel_price_pln = v_price
     where v.id = v_vehicle and v.fuel_price_pln is distinct from v_price;
  end if;
  return null;
end;
$$;
revoke execute on function private.vehicle_prices_sync_current() from public, anon, authenticated, service_role;

create trigger vehicle_prices_sync_current after insert or update or delete on public.vehicle_prices
  for each row execute function private.vehicle_prices_sync_current();

-- Cena wpisana w danych auta (formularz, REST) = cena od dziś; drugi zapis tego samego dnia nadpisuje wpis.
create function private.vehicles_record_price()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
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
revoke execute on function private.vehicles_record_price() from public, anon, authenticated, service_role;

create trigger vehicles_record_price after insert or update of fuel_price_pln on public.vehicles
  for each row execute function private.vehicles_record_price();

-- Dotychczasowe ceny: obowiązują od dodania auta (raport dla wcześniejszych użyć bierze najstarszą cenę).
insert into public.vehicle_prices (vehicle_id, price_pln, valid_from)
select v.id, v.fuel_price_pln, greatest((v.created_at at time zone 'Europe/Warsaw')::date, date '2020-01-01')
  from public.vehicles v
 where v.fuel_price_pln is not null;
