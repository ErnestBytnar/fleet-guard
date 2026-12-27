-- Usunięcie historii demonstracyjnej z supabase/prod-demo-history.sql. Uruchamiane ręcznie w panelu Supabase (SQL
-- Editor, rola postgres). Jedna transakcja; ponowne uruchomienie nic nie zmienia. Nie rusza danych z zadania
-- (supabase/prod-demo-data.sql) ani prawdziwych kont, ról, zaproszeń, aut i kart.
--
-- Usuwa wiersze z przestrzeni identyfikatorów historii („dK000000-0000-4000-8000-…”), alerty, które na nie wskazują
-- (klucz deduplikacji, dowody albo osoba powiązana z kontem demo), karty demo …9101 i …9102 oraz konta
-- @historia-demo.invalid. Prawdziwe zdarzenie przypisane do rezerwacji demo zostaje i jest przypisane od nowa.
-- Dziennik zmian (audit_log) zachowuje wpisy wgrania i usunięcia (jest tylko do dopisywania).

begin;

create temp table hist_ids (kind int, id uuid primary key) on commit drop;
insert into hist_ids
select 2, id from auth.users where id::text like 'd2000000-0000-4000-8000-%' and email like '%@historia-demo.invalid'
union all select 3, id from public.reservations where id::text like 'd3000000-0000-4000-8000-%'
union all select 4, id from public.vehicle_usages where id::text like 'd4000000-0000-4000-8000-%'
union all select 5, id from public.odometer_readings where id::text like 'd5000000-0000-4000-8000-%'
union all select 6, id from public.fuel_transactions where id::text like 'd6000000-0000-4000-8000-%'
union all select 7, id from public.tesla_drives where id::text like 'd7000000-0000-4000-8000-%'
union all select 9, id from public.fuel_cards where id::text like 'd9000000-0000-4000-8000-%';

do $$
begin
  -- Rezerwacje z prod-demo-live.sql mają osoby z tego skryptu.
  if exists (select 1 from public.reservations where id::text like 'e3000000-0000-4000-8000-%') then
    raise exception 'Najpierw supabase/prod-demo-live-remove.sql. Nic nie zmieniono.';
  end if;
  if exists (select 1 from auth.users where id::text like 'd2000000-0000-4000-8000-%' and email not like '%@historia-demo.invalid') then
    raise exception 'Identyfikator konta demo należy do konta spoza @historia-demo.invalid. Nic nie zmieniono.';
  end if;
  -- Prawdziwa transakcja (np. z importu) kartą demo: usunięcie karty zmieniłoby jej ocenę (R-08).
  if exists (select 1 from public.fuel_transactions t join public.fuel_cards c on c.vehicle_id = t.vehicle_id and c.last4 = t.card_last4
              where c.id in (select id from hist_ids where kind = 9) and t.id not in (select id from hist_ids where kind = 6)) then
    raise exception 'Karta demo …9101 albo …9102 ma prawdziwe transakcje. Nic nie zmieniono.';
  end if;
end;
$$;

create temp table hist_alerts on commit drop as
select a.id from public.alerts a
 where exists (select 1 from hist_ids d where d.kind <> 2
                and (a.dedupe_key like '%' || d.id::text || '%' or a.evidence::text like '%' || d.id::text || '%'))
    or exists (select 1 from public.alert_people p join hist_ids d on d.kind = 2 and d.id = p.user_id where p.alert_id = a.id);

-- S-7: alert zamknięty przez admina (komentarz, decyzja) albo w toku nie znika po cichu razem z demo.
do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.alerts a where a.id in (select id from hist_alerts) and a.status <> 'open';
  if v_count > 0 then
    raise exception 'Historia demo ma % alertów już obsłużonych (status inny niż otwarty). Sprawdź je przed usunięciem; nic nie zmieniono.', v_count;
  end if;
end;
$$;

delete from public.alert_people where alert_id in (select id from hist_alerts);
delete from public.alerts where id in (select id from hist_alerts);

create temp table repoint (tbl text, id uuid) on commit drop;
with f as (
  update public.fuel_transactions set reservation_id = null
   where reservation_id in (select id from hist_ids where kind = 3) and id not in (select id from hist_ids where kind = 6)
  returning id
), d as (
  update public.tesla_drives set reservation_id = null
   where reservation_id in (select id from hist_ids where kind = 3) and id not in (select id from hist_ids where kind = 7)
  returning id
), c as (
  update public.tesla_charges set reservation_id = null where reservation_id in (select id from hist_ids where kind = 3)
  returning id
)
insert into repoint select 'fuel', id from f union all select 'drive', id from d union all select 'charge', id from c;

delete from public.tesla_drives where id in (select id from hist_ids where kind = 7);
delete from public.fuel_transactions where id in (select id from hist_ids where kind = 6);
delete from public.odometer_readings where id in (select id from hist_ids where kind = 5);
delete from public.vehicle_usages where id in (select id from hist_ids where kind = 4);
delete from public.reservations where id in (select id from hist_ids where kind = 3);
delete from public.fuel_cards where id in (select id from hist_ids where kind = 9);

update public.fuel_transactions t set reservation_id = private.covering_reservation(t.vehicle_id, t.occurred_at)
 where t.id in (select id from repoint where tbl = 'fuel');
update public.tesla_drives t set reservation_id = private.covering_reservation(t.vehicle_id, t.started_at)
 where t.id in (select id from repoint where tbl = 'drive');
update public.tesla_charges t set reservation_id = private.covering_reservation(t.vehicle_id, t.started_at)
 where t.id in (select id from repoint where tbl = 'charge');

-- Licznik użyć celów od nowa z rezerwacji odebranych (jak w migracji phase10_review_fixes; przegląd S-15), żeby
-- kolejność celów w formularzu odpowiadała rezerwacjom, które zostały w bazie. Zmiana samego licznika jest poza
-- dziennikiem.
update public.reservation_purposes p
   set use_count = coalesce(c.n, 0), last_used_at = c.last_at
  from public.reservation_purposes p2
  left join (select lower(btrim(x)) as name, count(*)::int as n, max(r.created_at) as last_at
               from public.reservations r, unnest(string_to_array(r.purpose, ',')) as x
              where r.status in ('in_use', 'returned')
              group by 1) c on c.name = lower(p2.name)
 where p2.id = p.id
   and (p.use_count, p.last_used_at) is distinct from (coalesce(c.n, 0), c.last_at);

delete from public.user_roles where user_id in (select id from hist_ids where kind = 2);
delete from public.profiles where id in (select id from hist_ids where kind = 2);
delete from auth.users where id in (select id from hist_ids where kind = 2);

-- Kontrola: wszystkie liczby 0 (poza „przypisane od nowa”: prawdziwe zdarzenia odpięte od rezerwacji demo).
select 'konta demo' as dane, count(*) as wiersze from auth.users where email like '%@historia-demo.invalid'
union all select 'rezerwacje', count(*) from public.reservations where id::text like 'd3000000-0000-4000-8000-%'
union all select 'wydania i zwroty', count(*) from public.vehicle_usages where id::text like 'd4000000-0000-4000-8000-%'
union all select 'odczyty licznika', count(*) from public.odometer_readings where id::text like 'd5000000-0000-4000-8000-%'
union all select 'transakcje kartą', count(*) from public.fuel_transactions where id::text like 'd6000000-0000-4000-8000-%'
union all select 'przejazdy Tesli', count(*) from public.tesla_drives where id::text like 'd7000000-0000-4000-8000-%'
union all select 'karty demo', count(*) from public.fuel_cards where id::text like 'd9000000-0000-4000-8000-%'
union all select 'alerty z historią demo (zostało)', count(*) from public.alerts where id in (select id from hist_alerts)
union all select 'przypisane od nowa', count(*) from repoint;

commit;
