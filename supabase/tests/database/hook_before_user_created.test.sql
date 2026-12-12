-- Hook rejestracji before_user_created (Z-02, D-010, D-026).
-- Dostęp ma tylko adres z domeny z allowed_domains albo z ważnym zaproszeniem z invitations.
-- Wszystko inne, także brak e-maila i błędne dane, jest odrzucane (default deny).
--
-- Uruchamiaj przez `pnpm test:db` (lokalny superużytkownik supabase_admin, D-026): tylko on może przełączyć się
-- na rolę supabase_auth_admin. Zwykłe `supabase test db` (jako postgres) przerwie się na SET ROLE.
begin;

create extension if not exists pgtap with schema extensions;

select plan(32);

-- Dane testowe (jako postgres; transakcja jest wycofywana na końcu).
insert into public.allowed_domains (domain) values ('firma.pl');

insert into public.invitations (email, role, created_at, expires_at, used_at) values
  ('gosc@gmail.com',    'employee',   now() - interval '1 day',  now() + interval '7 days',   null),
  ('wygasle@gmail.com', 'accounting', now() - interval '8 days', now() - interval '1 minute', null),
  ('uzyte@gmail.com',   'employee',   now() - interval '2 days', now() + interval '7 days',   now() - interval '1 day');

-- 1. Uprawnienia: funkcję woła wyłącznie Supabase Auth.
select has_function('private', 'hook_before_user_created', array['jsonb'], 'funkcja hooka istnieje w schemacie private');
select ok(
  has_function_privilege('supabase_auth_admin', 'private.hook_before_user_created(jsonb)', 'execute'),
  'supabase_auth_admin może wywołać hook'
);
select ok(
  not has_function_privilege('anon', 'private.hook_before_user_created(jsonb)', 'execute'),
  'anon nie może wywołać hooka'
);
select ok(
  not has_function_privilege('authenticated', 'private.hook_before_user_created(jsonb)', 'execute'),
  'authenticated nie może wywołać hooka'
);

-- 2. Zachowanie hooka. Wołamy go jako supabase_auth_admin, tak jak robi to Auth: gdyby tej roli brakowało
--    uprawnień albo polityki RLS, hook odrzucałby wszystkich, a wywołanie jako postgres (właściciel tabel,
--    pg_read_all_data) by tego nie wykryło. supabase_auth_admin nie widzi funkcji pgTAP (brak USAGE na extensions),
--    więc wyniki trafiają do tabeli tymczasowej, a asercje biegną po reset role.
create temp table hook_cases (
  label    text primary key,
  expected text not null check (expected in ('allow', 'deny')),
  event    jsonb,
  result   jsonb
);
grant select, update on hook_cases to supabase_auth_admin;

insert into hook_cases (label, expected, event) values
  -- Dozwolone.
  ('dozwolona domena',                          'allow', '{"user": {"email": "jan@firma.pl"}}'),
  ('dozwolona domena, wielkie litery',          'allow', '{"user": {"email": "JAN.Kowalski@Firma.PL"}}'),
  ('ważne zaproszenie',                         'allow', '{"user": {"email": "gosc@gmail.com"}}'),
  ('ważne zaproszenie, wielkie litery',         'allow', '{"user": {"email": "Gosc@Gmail.com"}}'),
  -- Zaproszenia nieważne.
  ('wygasłe zaproszenie',                       'deny',  '{"user": {"email": "wygasle@gmail.com"}}'),
  ('użyte zaproszenie',                         'deny',  '{"user": {"email": "uzyte@gmail.com"}}'),
  -- Domeny obce i podobne do dozwolonej.
  ('obca domena',                               'deny',  '{"user": {"email": "obcy@gmail.com"}}'),
  ('dozwolona domena jako sufiks',              'deny',  '{"user": {"email": "x@evil-firma.pl"}}'),
  ('dozwolona domena jako prefiks',             'deny',  '{"user": {"email": "x@firma.pl.evil.com"}}'),
  ('subdomena dozwolonej domeny',               'deny',  '{"user": {"email": "x@dzial.firma.pl"}}'),
  ('dozwolona domena w części lokalnej',        'deny',  '{"user": {"email": "\"x@firma.pl\"@evil.com"}}'),
  ('dwa znaki @, domena po ostatnim',           'deny',  '{"user": {"email": "x@firma.pl@evil.com"}}'),
  ('domena z kropką na końcu',                  'deny',  '{"user": {"email": "jan@firma.pl."}}'),
  -- Brak albo błędny e-mail.
  ('brak klucza email',                         'deny',  '{"user": {}}'),
  ('email null',                                'deny',  '{"user": {"email": null}}'),
  ('pusty email',                               'deny',  '{"user": {"email": ""}}'),
  ('email bez @',                               'deny',  '{"user": {"email": "firma.pl"}}'),
  ('email bez domeny',                          'deny',  '{"user": {"email": "jan@"}}'),
  ('email nie jest tekstem',                    'deny',  '{"user": {"email": 42}}'),
  ('brak obiektu user',                         'deny',  '{"metadata": {"name": "before-user-created"}}'),
  ('zdarzenie null',                            'deny',  null);

set local role supabase_auth_admin;
update hook_cases set result = private.hook_before_user_created(event);
reset role;

select is(result, '{}'::jsonb, label || ': przepuszcza')
  from hook_cases where expected = 'allow' order by label;

select is(result -> 'error' -> 'http_code', '403'::jsonb, label || ': odrzuca (403)')
  from hook_cases where expected = 'deny' order by label;

-- Odmowa nie zdradza, czy domena albo adres są na liście: każda odpowiedź odmowna jest identyczna.
select is(
  (select count(distinct result) from hook_cases where expected = 'deny'),
  1::bigint, 'wszystkie odmowy dają identyczną odpowiedź'
);
select is(
  (select result -> 'error' ->> 'message' from hook_cases where label = 'obca domena'),
  'Brak dostępu do aplikacji. Skontaktuj się z administratorem.',
  'neutralny komunikat odmowy'
);

-- 3. Listy dostępu nie są dostępne przez API (polityki dla ról aplikacji dojdą w Fazie 3).
--    Najgroźniejszy atak: pracownik zaprasza znajomego albo dopisuje jego domenę.
set local role authenticated;
select throws_ok(
  $$ insert into public.allowed_domains (domain) values ('evil.com') $$,
  '42501', null, 'authenticated nie dopisze domeny'
);
select throws_ok(
  $$ insert into public.invitations (email, role, expires_at) values ('kolega@evil.com', 'admin', now() + interval '1 day') $$,
  '42501', null, 'authenticated nie doda zaproszenia'
);
select throws_ok(
  $$ select count(*) from public.invitations $$,
  '42501', null, 'authenticated nie czyta zaproszeń'
);
reset role;

set local role anon;
select throws_ok(
  $$ select count(*) from public.allowed_domains $$,
  '42501', null, 'anon nie czyta domen'
);
select throws_ok(
  $$ insert into public.invitations (email, role, expires_at) values ('kolega@evil.com', 'admin', now() + interval '1 day') $$,
  '42501', null, 'anon nie doda zaproszenia'
);
reset role;

select * from finish();
rollback;
