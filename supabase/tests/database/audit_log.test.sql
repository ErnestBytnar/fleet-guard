-- Dziennik zmian tylko do dopisywania (wymaganie 7, Z-09, Z-18; D-030).
-- - wiersze dopisuje wyłącznie trigger; kto (actor_id, actor_role), kiedy, co (tabela, operacja, stara i nowa wartość);
-- - nikt nie edytuje ani nie usuwa wpisów: role API nie mają uprawnień, a triggery blokują też właściciela bazy;
-- - łańcuch hashy wykrywa podmianę, usunięcie wpisu ze środka i obcięcie końca bez przeliczenia hashy; właściciel,
--   który przeliczy cały łańcuch i głowę, wymaga kotwicy poza bazą (SECURITY.md, ryzyka szczątkowe).
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(33);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"provider": "google"}', '{"email_verified": true}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at) values ('szef@firma.pl', 'admin', true, now() + interval '1 day');
insert into public.invitations (email, role, bootstrap, expires_at) values ('zastepca@firma.pl', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl');
select pg_temp.new_user('a0000000-0000-0000-0000-000000000002', 'zastepca@firma.pl');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl');
select pg_temp.new_user('c0000000-0000-0000-0000-000000000001', 'ksiegowa@firma.pl');

-- 1. Tabele audytowane mają trigger audytu (lista z .claude/rules/database.md i D-030).
select is(
  (select array_agg(t order by t) from unnest(array[
     'allowed_domains', 'invitations', 'profiles', 'user_roles'
   ]) as t
   where not exists (
     select 1 from pg_trigger tg
     join pg_proc p on p.oid = tg.tgfoid
     where tg.tgrelid = ('public.' || t)::regclass and p.proname = 'audit_row_change' and not tg.tgisinternal
   )),
  null, 'każda tabela audytowana ma trigger audytu'
);

-- 2. Co zapisuje trigger.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.admin_set_role('c0000000-0000-0000-0000-000000000001', 'accounting');
reset role;

select results_eq(
  $$ select actor_id, actor_role, operation, row_id, old_data ->> 'role', new_data ->> 'role', new_data ->> 'granted_by'
       from public.audit_log where table_name = 'user_roles' and operation = 'UPDATE'
        and row_id = 'c0000000-0000-0000-0000-000000000001' $$,
  $$ values ('a0000000-0000-0000-0000-000000000001'::uuid, 'authenticated', 'UPDATE',
             'c0000000-0000-0000-0000-000000000001', 'employee', 'accounting', 'a0000000-0000-0000-0000-000000000001') $$,
  'zmiana roli w dzienniku: kto, rola API, operacja, wiersz, stara i nowa wartość'
);
select is(
  (select occurred_at from public.audit_log where table_name = 'user_roles' and operation = 'UPDATE'
     and row_id = 'c0000000-0000-0000-0000-000000000001'),
  now(), 'kiedy: czas transakcji'
);
select ok(
  (select count(*) = 4 from public.audit_log where table_name = 'profiles' and operation = 'INSERT'
     and row_id in ('a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
                    'e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001')),
  'utworzenie profili zapisane'
);
select is(
  (select actor_role from public.audit_log where table_name = 'invitations' and operation = 'UPDATE' and row_id =
     (select id::text from public.invitations where email = 'szef@firma.pl')),
  session_user::text, 'zmiana bez JWT (trigger przy tworzeniu konta, migracja): rola sesji bazy'
);

-- Zmiana bez różnic nie tworzy wpisu.
select is(
  (select count(*) from public.audit_log where table_name = 'allowed_domains' and row_id = 'firma.pl'), 1::bigint, 'dodanie domeny zapisane'
);
update public.allowed_domains set domain = domain;
select is(
  (select count(*) from public.audit_log where table_name = 'allowed_domains' and row_id = 'firma.pl'), 1::bigint, 'UPDATE bez zmian nie tworzy wpisu'
);

-- 3. Odczyt: tylko admin.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*) from public.audit_log), 0::bigint, 'pracownik nie widzi dziennika');
reset role;
select pg_temp.as_user('c0000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*) from public.audit_log), 0::bigint, 'księgowość nie widzi dziennika');
reset role;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select ok((select count(*) from public.audit_log) > 0, 'admin widzi dziennik');

-- 4. Edycja i usuwanie: admin przez API.
select throws_ok($$ update public.audit_log set new_data = '{}' $$, '42501', null, 'admin: UPDATE dziennika odrzucony');
select throws_ok($$ delete from public.audit_log $$, '42501', null, 'admin: DELETE dziennika odrzucony');
select throws_ok(
  $$ insert into public.audit_log (actor_role, table_name, operation, hash) values ('authenticated', 'x', 'INSERT', '\x00') $$,
  '42501', null, 'admin: INSERT do dziennika odrzucony (dopisuje tylko trigger)'
);
select throws_ok($$ truncate public.audit_log $$, '42501', null, 'admin: TRUNCATE dziennika odrzucony');
reset role;

-- Klucz secret (service_role, omija RLS): brak uprawnień.
set local role service_role;
select throws_ok($$ update public.audit_log set new_data = '{}' $$, '42501', null, 'service_role: UPDATE dziennika odrzucony');
select throws_ok($$ delete from public.audit_log $$, '42501', null, 'service_role: DELETE dziennika odrzucony');
select throws_ok($$ truncate public.audit_log $$, '42501', null, 'service_role: TRUNCATE dziennika odrzucony');
select throws_ok($$ select count(*) from public.audit_log $$, '42501', null, 'service_role: odczyt dziennika odrzucony');
reset role;

-- Właściciel bazy (postgres, SQL Editor): blokują go triggery (Z-09). Mógłby je wyłączyć: opis w SECURITY.md.
set local role postgres;
select throws_ok($$ update public.audit_log set new_data = '{}' $$, '42501', null, 'właściciel: UPDATE zablokowany triggerem');
select throws_ok($$ delete from public.audit_log $$, '42501', null, 'właściciel: DELETE zablokowany triggerem');
select throws_ok($$ truncate public.audit_log $$, '42501', null, 'właściciel: TRUNCATE zablokowany triggerem');
select throws_ok($$ delete from private.audit_chain_head $$, '42501', null, 'właściciel: usunięcie głowy łańcucha zablokowane');
reset role;

-- 5. Łańcuch hashy.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select results_eq(
  $$ select valid, first_invalid_id from public.verify_audit_chain() $$,
  $$ values (true, null::bigint) $$,
  'admin: łańcuch spójny'
);
reset role;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok($$ select * from public.verify_audit_chain() $$, '42501', null, 'pracownik: verify_audit_chain odrzucone');
reset role;

select is(
  (select count(*) from (select prev_hash, lag(hash) over (order by id) as previous from public.audit_log) x
    where x.prev_hash is distinct from x.previous),
  0::bigint, 'każdy wpis wskazuje hash poprzedniego'
);

-- Podmiana przez właściciela z wyłączonymi triggerami (session_replication_role = replica) zostaje wykryta.
create temp table tamper as select id from public.audit_log
  where table_name = 'user_roles' and operation = 'UPDATE' and row_id = 'c0000000-0000-0000-0000-000000000001';
set local session_replication_role = replica;
update public.audit_log set new_data = jsonb_set(new_data, '{role}', '"admin"') where id = (select id from tamper);
set local session_replication_role = origin;
select results_eq(
  $$ select valid, first_invalid_id from private.audit_chain_status() $$,
  $$ select false, id from tamper $$,
  'podmiana treści wpisu wykryta, wskazany wpis'
);

-- Przywrócenie treści przywraca spójność (hash liczony z treści, nie z czasu sprawdzenia).
set local session_replication_role = replica;
update public.audit_log set new_data = jsonb_set(new_data, '{role}', '"accounting"') where id = (select id from tamper);
set local session_replication_role = origin;
select is((select valid from private.audit_chain_status()), true, 'po przywróceniu treści łańcuch znów spójny');

-- Usunięcie wpisu ze środka (tu: pierwszego) wykrywa następny wpis.
create temp table removed as select * from public.audit_log where id = (select min(id) from public.audit_log);
set local session_replication_role = replica;
delete from public.audit_log where id = (select id from removed);
set local session_replication_role = origin;
select is(
  (select first_invalid_id from private.audit_chain_status()),
  (select min(id) from public.audit_log),
  'usunięcie wpisu wykryte na następnym wpisie'
);
set local session_replication_role = replica;
insert into public.audit_log overriding system value select * from removed;
set local session_replication_role = origin;

-- Obcięcie końca: ostatni wpis usunięty, głowa łańcucha go pamięta.
create temp table last_entry as select * from public.audit_log where id = (select max(id) from public.audit_log);
set local session_replication_role = replica;
delete from public.audit_log where id = (select id from last_entry);
set local session_replication_role = origin;
select results_eq(
  $$ select valid, first_invalid_id from private.audit_chain_status() $$,
  $$ select false, id from last_entry $$,
  'obcięcie końca dziennika wykryte (głowa łańcucha)'
);
set local session_replication_role = replica;
insert into public.audit_log overriding system value select * from last_entry;
set local session_replication_role = origin;
select is((select valid from private.audit_chain_status()), true, 'po przywróceniu łańcuch spójny');

-- 6. Kolejne wpisy po sprawdzeniu dalej tworzą spójny łańcuch.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
set local role authenticated;
select public.admin_set_active('e0000000-0000-0000-0000-000000000001', false);
reset role;
select is(
  (select actor_id from public.audit_log where table_name = 'profiles' and operation = 'UPDATE'
     and row_id = 'e0000000-0000-0000-0000-000000000001'),
  'a0000000-0000-0000-0000-000000000002'::uuid, 'wyłączenie konta zapisane z autorem'
);
select is((select valid from private.audit_chain_status()), true, 'łańcuch spójny po kolejnych zmianach');

-- 7. PostgREST ładuje rozszerzenie safeupdate (UPDATE i DELETE bez WHERE są odrzucane). Trigger audytu działa
--    w tej samej sesji, więc nie może używać takich poleceń (wykrył to test API, nie pgTAP).
load 'safeupdate';
select lives_ok(
  $$ update public.allowed_domains set created_at = created_at + interval '1 second' where domain = 'firma.pl' $$,
  'zmiana audytowana działa z safeupdate (jak w PostgREST)'
);

select * from finish();
rollback;
