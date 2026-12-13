-- Sprawdzenia bazy produkcji tylko do odczytu (D-029, przegląd F2-3: W6, I2).
-- Uruchamiasz sam, w sesji z zalogowanym CLI (Claude Code ma `db query --remote` w deny):
--   pnpm supabase db query --remote --read-only -f scripts/prod-db-checks.sql
-- Lokalnie (bez --remote) wynik różni się tylko flagą allow_email_signup (seed ją włącza).
-- Każdy wiersz: nazwa, wartość, oczekiwanie, ok. Wszystkie wiersze mają mieć ok = true.

with hook as (
  select 'private.hook_before_user_created(jsonb)'::regprocedure as oid
),
checks(name, value, expected) as (
  values
    ('allow_email_signup',
     (select allow_email_signup::text from private.auth_settings),
     'false'),
    ('EXECUTE na hooku (poza właścicielem)',
     (select string_agg(a.grantee::regrole::text, ',' order by a.grantee::regrole::text)
        from pg_proc p, hook, aclexplode(p.proacl) a
       where p.oid = hook.oid and a.privilege_type = 'EXECUTE' and a.grantee <> p.proowner),
     'supabase_auth_admin'),
    ('md5 definicji hooka (jak lokalnie)',
     (select md5(pg_get_functiondef(hook.oid)) from hook),
     'fa2aa3b129ea41d51b5de2a028beeff0'),  -- po F3 (hook odrzuca unieważnione zaproszenia)
    ('tabele public bez RLS',
     (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity),
     '0'),
    ('tabele w publikacji supabase_realtime',
     (select count(*)::text from pg_publication_tables where pubname = 'supabase_realtime'),
     '0'),
    ('łańcuch dziennika zmian spójny (F3)',
     (select valid::text from private.audit_chain_status()),
     'true'),
    ('aktywni administratorzy (F3)',
     (select (count(*) > 0)::text from public.user_roles r join public.profiles p on p.id = r.user_id
       where r.role = 'admin' and p.is_active),
     'true'),
    ('funkcje public wołalne przez anon (F3)',
     (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')),
     '0'),
    ('publiczne buckety Storage',
     (select count(*)::text from storage.buckets where public),
     '0')
)
select name, value, expected, value is not distinct from expected as ok
from checks;
