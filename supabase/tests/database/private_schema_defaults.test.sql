-- Domyślne uprawnienia do funkcji (D-026, uwaga D3 z przeglądu, wariant C).
-- Funkcja tworzona przez postgres (migracje) nie może być wołalna przez PUBLIC, dopóki ktoś jawnie jej nie nada.
-- Bez tego zapomniany REVOKE w schemacie private dawałby funkcje pomocnicze (także SECURITY DEFINER)
-- roli supabase_auth_admin, a każdej roli z USAGE na schemacie także.
-- Meta-test „żadna funkcja w private nie jest wołalna przez PUBLIC/anon/authenticated” dochodzi w Fazie 3 (Z-19).
--
-- Uruchamiaj przez `pnpm test:db` (SET ROLE postgres wymaga superużytkownika).
begin;

create extension if not exists pgtap with schema extensions;

select plan(5);

-- Funkcja testowa tworzona tak jak w migracji: jako postgres, bez żadnych GRANT/REVOKE.
set local role postgres;
create function private.defaults_probe() returns int language sql as 'select 1';
create function public.defaults_probe_public() returns int language sql as 'select 1';
reset role;

select ok(not has_function_privilege('anon', 'private.defaults_probe()', 'execute'), 'nowa funkcja w private: anon bez EXECUTE');
select ok(not has_function_privilege('authenticated', 'private.defaults_probe()', 'execute'), 'nowa funkcja w private: authenticated bez EXECUTE');
select ok(not has_function_privilege('supabase_auth_admin', 'private.defaults_probe()', 'execute'), 'nowa funkcja w private: supabase_auth_admin bez EXECUTE');

-- Skutek uboczny wariantu globalnego, świadomie przyjęty: w public uprawnienia nadaje jawnie Supabase
-- (domyślne uprawnienia dla schematu public), więc role API dalej je mają, a PUBLIC już nie.
select ok(has_function_privilege('authenticated', 'public.defaults_probe_public()', 'execute'), 'nowa funkcja w public: authenticated nadal z EXECUTE (ustawienia Supabase)');
select ok(not has_function_privilege('supabase_auth_admin', 'public.defaults_probe_public()', 'execute'), 'nowa funkcja w public: PUBLIC bez EXECUTE');

select * from finish();
rollback;
