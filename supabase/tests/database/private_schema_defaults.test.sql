-- Domyślne uprawnienia do funkcji (D-026, uwaga D3 z przeglądu, wariant C).
-- Funkcja tworzona przez postgres (migracje) nie może być wołalna przez PUBLIC, dopóki ktoś jawnie jej nie nada.
-- Bez tego zapomniany REVOKE w schemacie private dawałby funkcje pomocnicze (także SECURITY DEFINER)
-- roli supabase_auth_admin, a każdej roli z USAGE na schemacie także.
-- Meta-test „żadna funkcja w private nie jest wołalna przez PUBLIC/anon/authenticated poza listą” jest w meta_security.test.sql.
--
-- Uruchamiaj przez `pnpm test:db` (SET ROLE postgres wymaga superużytkownika).
begin;

create extension if not exists pgtap with schema extensions;

select plan(9);

-- Funkcja testowa tworzona tak jak w migracji: jako postgres, bez żadnych GRANT/REVOKE.
set local role postgres;
create function private.defaults_probe() returns int language sql as 'select 1';
create function public.defaults_probe_public() returns int language sql as 'select 1';
reset role;

select ok(not has_function_privilege('anon', 'private.defaults_probe()', 'execute'), 'nowa funkcja w private: anon bez EXECUTE');
select ok(not has_function_privilege('authenticated', 'private.defaults_probe()', 'execute'), 'nowa funkcja w private: authenticated bez EXECUTE');
select ok(not has_function_privilege('supabase_auth_admin', 'private.defaults_probe()', 'execute'), 'nowa funkcja w private: supabase_auth_admin bez EXECUTE');

-- W public od F3 (D-030) też bez domyślnych uprawnień dla ról API: Supabase nadawał anon, authenticated
-- i service_role wszystko na nowych tabelach i funkcjach; migracja cofnęła te ustawienia, więc dostęp jest jawny.
set local role postgres;
create table public.defaults_probe_table (id int);
reset role;
select ok(not has_function_privilege('authenticated', 'public.defaults_probe_public()', 'execute'), 'nowa funkcja w public: authenticated bez EXECUTE');
select ok(not has_function_privilege('anon', 'public.defaults_probe_public()', 'execute'), 'nowa funkcja w public: anon bez EXECUTE');
select ok(not has_function_privilege('service_role', 'public.defaults_probe_public()', 'execute'), 'nowa funkcja w public: service_role bez EXECUTE');
select ok(not has_table_privilege('anon', 'public.defaults_probe_table', 'SELECT, INSERT, UPDATE, DELETE'), 'nowa tabela w public: anon bez uprawnień');
select ok(not has_table_privilege('authenticated', 'public.defaults_probe_table', 'SELECT, INSERT, UPDATE, DELETE'), 'nowa tabela w public: authenticated bez uprawnień');
select ok(not has_table_privilege('service_role', 'public.defaults_probe_table', 'SELECT, INSERT, UPDATE, DELETE'), 'nowa tabela w public: service_role bez uprawnień');

select * from finish();
rollback;
