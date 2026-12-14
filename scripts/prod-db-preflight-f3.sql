-- Sprawdzenie produkcji PRZED wdrożeniem migracji F3 (D-030). Tylko odczyt; uruchamiasz sam:
--   pnpm supabase db query --remote=grnwlieuukxdcplsovai --read-only -f scripts/prod-db-preflight-f3.sql
-- Migracja 20261213151003 przerwie się (i wycofa w całości) na danych, które nie spełniają nowych ograniczeń
-- zaproszeń. Wiersze z ok = false trzeba wyjaśnić przed `db push`. Ostatni wiersz pokazuje, jaką rolę dostanie
-- każde istniejące konto (ta sama logika co private.provision_member w migracji; normalize_email jest na produkcji od F2).

with checks(name, value, expected) as (
  values
    -- FK invited_by -> profiles powstaje, zanim migracja utworzy profile istniejących kont.
    ('zaproszenia z wypełnionym invited_by',
     (select count(*)::text from public.invitations where invited_by is not null),
     '0'),
    -- Bez zapraszającego wolno tylko zaproszenie startowe admina (bootstrap).
    ('zaproszenia bez invited_by z rolą inną niż admin',
     (select count(*)::text from public.invitations where invited_by is null and role <> 'admin'),
     '0'),
    -- Unikalny indeks: jedno otwarte zaproszenie na adres.
    ('adresy z więcej niż jednym otwartym zaproszeniem',
     (select count(*)::text from (select email from public.invitations where used_at is null
                                   group by email having count(*) > 1) d),
     '0'),
    ('konta w auth.users',
     (select count(*)::text from auth.users),
     null),
    -- Po migracji ma być co najmniej jeden admin, inaczej nikt nie zaprosi kolejnych osób.
    ('konta, które dostaną rolę admin',
     (select count(*)::text from auth.users u
       where exists (select 1 from public.invitations i
                      where i.email = private.normalize_email(u.email) and i.role = 'admin' and i.used_at is null
                        and i.created_at <= u.created_at and i.expires_at > u.created_at)),
     '1'),
    ('lista rezultatów (id konta: rola po migracji albo brak dostępu)',
     (select string_agg(left(u.id::text, 8) || ': ' || coalesce(
               (select i.role::text from public.invitations i
                 where i.email = private.normalize_email(u.email) and i.used_at is null
                   and i.created_at <= u.created_at and i.expires_at > u.created_at
                 order by i.created_at limit 1),
               (select 'employee' from public.allowed_domains d
                 where d.domain = substring(private.normalize_email(u.email) from '@([^@]+)$')),
               'brak dostępu'), ', ' order by u.created_at)
        from auth.users u),
     null)
)
select name, value, expected,
       case when expected is null then null else value is not distinct from expected end as ok
from checks;
