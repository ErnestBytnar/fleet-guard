-- Usunięcie danych demonstracyjnych z supabase/prod-demo-data.sql. Uruchamiane ręcznie w panelu Supabase (SQL
-- Editor, rola postgres). Jedna transakcja; ponowne uruchomienie nic nie zmienia.
--
-- Usuwa wyłącznie wiersze o stałych identyfikatorach demo (te same co w seedzie) oraz alerty, które na nie
-- wskazują: klucz deduplikacji albo dowody zawierają identyfikator wiersza demo albo osobą powiązaną jest konto demo.
-- Alert liczony z danych demo i prawdziwych naraz (np. luka licznika między odczytem demo a prawdziwym) też znika:
-- jego dowody wskazywałyby na usunięte wiersze. Po usunięciu admin może kliknąć „Uruchom reguły”.
--
-- Nie rusza prawdziwych kont, ról, zaproszeń, aut ani kart. Prawdziwa transakcja, przejazd albo ładowanie
-- przypisane do rezerwacji demo (import po wgraniu demo) zostaje, a przypisanie liczy się od nowa bez demo.
--
-- Dziennik zmian (audit_log) jest tylko do dopisywania: wgranie i usunięcie demo zostają w nim na stałe (wpisy
-- INSERT i DELETE z rolą postgres). Tak ma być: dziennika nie da się czyścić, także właścicielowi bazy.

begin;

create or replace function pg_temp.demo_id(p_prefix int, p_n int) returns uuid language sql immutable as $$
  select (p_prefix::text || '0000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid
$$;

-- Identyfikatory demo: osoby (2), rezerwacje (3) i wydania (4) z arkusza, odczyty (5), transakcje (6), przejazdy (7),
-- ładowania (8). Lista wprost, nie wzorzec: usuwamy dokładnie to, co wgrał skrypt.
create temp table demo_ids (kind int, id uuid primary key) on commit drop;
insert into demo_ids
select 2, pg_temp.demo_id(2, n) from generate_series(1, 4) n
union all select 3, pg_temp.demo_id(3, n) from unnest(array[1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13]) n
union all select 4, pg_temp.demo_id(4, n) from unnest(array[1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13]) n
union all select 5, pg_temp.demo_id(5, n * 10 + k) from unnest(array[1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13]) n, generate_series(1, 2) k
union all select 6, pg_temp.demo_id(6, n) from generate_series(1, 5) n
union all select 7, pg_temp.demo_id(7, n) from generate_series(1, 8) n
union all select 8, pg_temp.demo_id(8, n) from generate_series(1, 2) n;

-- Konto demo to tylko konto z identyfikatorem demo I adresem @przyklad.invalid: prawdziwe konto nie zostanie usunięte.
create temp table demo_people on commit drop as
select u.id from auth.users u join demo_ids d on d.id = u.id and d.kind = 2 where u.email like '%@przyklad.invalid';

do $$
begin
  -- Rezerwacje z prod-demo-live.sql mają osoby z tego skryptu.
  if exists (select 1 from public.reservations where id::text like 'e3000000-0000-4000-8000-%') then
    raise exception 'Najpierw supabase/prod-demo-live-remove.sql. Nic nie zmieniono.';
  end if;
  if exists (select 1 from auth.users u join demo_ids d on d.id = u.id and d.kind = 2 where u.email not like '%@przyklad.invalid') then
    raise exception 'Identyfikator konta demo należy do konta spoza @przyklad.invalid. Nic nie zmieniono.';
  end if;
end;
$$;

-- Alerty wskazujące na dane demo.
create temp table demo_alerts on commit drop as
select a.id
  from public.alerts a
 where exists (select 1 from demo_ids d
                where d.kind <> 2 and (a.dedupe_key like '%' || d.id::text || '%' or a.evidence::text like '%' || d.id::text || '%'))
    or exists (select 1 from public.alert_people p where p.alert_id = a.id and p.user_id in (select id from demo_people));

delete from public.alert_people where alert_id in (select id from demo_alerts);
delete from public.alerts where id in (select id from demo_alerts);

-- Prawdziwe zdarzenia przypisane do rezerwacji demo: najpierw odpięcie, po usunięciu przypisanie od nowa.
create temp table repoint (tbl text, id uuid) on commit drop;
with f as (
  update public.fuel_transactions set reservation_id = null
   where reservation_id in (select id from demo_ids where kind = 3) and id not in (select id from demo_ids where kind = 6)
  returning id
), d as (
  update public.tesla_drives set reservation_id = null
   where reservation_id in (select id from demo_ids where kind = 3) and id not in (select id from demo_ids where kind = 7)
  returning id
), c as (
  update public.tesla_charges set reservation_id = null
   where reservation_id in (select id from demo_ids where kind = 3) and id not in (select id from demo_ids where kind = 8)
  returning id
)
insert into repoint
select 'fuel', id from f union all select 'drive', id from d union all select 'charge', id from c;

delete from public.tesla_charges where id in (select id from demo_ids where kind = 8);
delete from public.tesla_drives where id in (select id from demo_ids where kind = 7);
delete from public.fuel_transactions where id in (select id from demo_ids where kind = 6);
delete from public.odometer_readings where id in (select id from demo_ids where kind = 5);
delete from public.vehicle_usages where id in (select id from demo_ids where kind = 4);
delete from public.reservations where id in (select id from demo_ids where kind = 3);

update public.fuel_transactions t set reservation_id = private.covering_reservation(t.vehicle_id, t.occurred_at)
 where t.id in (select id from repoint where tbl = 'fuel');
update public.tesla_drives t set reservation_id = private.covering_reservation(t.vehicle_id, t.started_at)
 where t.id in (select id from repoint where tbl = 'drive');
update public.tesla_charges t set reservation_id = private.covering_reservation(t.vehicle_id, t.started_at)
 where t.id in (select id from repoint where tbl = 'charge');

-- Konta demo: rola, profil, konto w Auth (sesji i tożsamości nie mają; gdyby były, usuwa je kaskada Auth).
delete from public.user_roles where user_id in (select id from demo_people);
delete from public.profiles where id in (select id from demo_people);
delete from auth.users where id in (select id from demo_people);

-- Kontrola: wszystkie liczby 0; „przypisane od nowa” to prawdziwe zdarzenia odpięte od rezerwacji demo.
select 'konta demo' as dane, count(*) as wiersze from auth.users where email like '%@przyklad.invalid'
union all select 'rezerwacje', count(*) from public.reservations where id in (select id from demo_ids where kind = 3)
union all select 'wydania i zwroty', count(*) from public.vehicle_usages where id in (select id from demo_ids where kind = 4)
union all select 'odczyty licznika', count(*) from public.odometer_readings where id in (select id from demo_ids where kind = 5)
union all select 'transakcje kartą', count(*) from public.fuel_transactions where id in (select id from demo_ids where kind = 6)
union all select 'przejazdy Tesli', count(*) from public.tesla_drives where id in (select id from demo_ids where kind = 7)
union all select 'ładowania Tesli', count(*) from public.tesla_charges where id in (select id from demo_ids where kind = 8)
union all select 'alerty z danymi demo (zostało)', count(*) from public.alerts where id in (select id from demo_alerts)
union all select 'przypisane od nowa', count(*) from repoint;

commit;
