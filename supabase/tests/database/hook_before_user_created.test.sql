-- Hook rejestracji before_user_created (Z-02, D-010, D-026, D-028).
-- Dostęp ma tylko adres z domeny z allowed_domains albo z ważnym zaproszeniem z invitations, i tylko przez Google
-- z adresem potwierdzonym przez Google (user_metadata.email_verified = true, D-028).
-- Rejestracja e-mailem i hasłem wyłącznie przy fladze private.auth_settings.allow_email_signup (włącza ją lokalny seed).
-- Wszystko inne, także brak e-maila, adresy spoza ASCII i błędne dane, jest odrzucane (default deny).
--
-- Uruchamiaj przez `pnpm test:db` (lokalny superużytkownik supabase_admin, D-026): tylko on może przełączyć się
-- na rolę supabase_auth_admin. Zwykłe `supabase test db` (jako postgres) przerwie się na SET ROLE.
begin;

create extension if not exists pgtap with schema extensions;

-- Dane testowe (transakcja jest wycofywana na końcu).
insert into public.allowed_domains (domain) values ('firma.pl'), ('kancelaria.pl');

-- Zapraszający: od F3 zaproszenie wymaga invited_by (D2). Konto z dozwolonej domeny dostaje profil przy utworzeniu.
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
  values ('a0000000-0000-0000-0000-0000000000f1', 'zapraszajacy@firma.pl', '{"provider": "google"}', '{"email_verified": true}');

insert into public.invitations (email, role, invited_by, created_at, expires_at, used_at) values
  ('gosc@gmail.com',      'employee',   'a0000000-0000-0000-0000-0000000000f1', now() - interval '1 day',  now() + interval '7 days',   null),
  ('wygasle@gmail.com',   'accounting', 'a0000000-0000-0000-0000-0000000000f1', now() - interval '8 days', now() - interval '1 minute', null),
  ('uzyte@gmail.com',     'employee',   'a0000000-0000-0000-0000-0000000000f1', now() - interval '2 days', now() + interval '7 days',   now() - interval '1 day'),
  ('graniczne@gmail.com', 'employee',   'a0000000-0000-0000-0000-0000000000f1', now() - interval '1 day',  now(),                       null);

-- Zdarzenie w kształcie payloadu Supabase Auth (user.email, user.app_metadata.provider, user.user_metadata).
-- Kształt sprawdzony na prawdziwym logowaniu (D-027): Google daje user_metadata.email_verified = true (boolean),
-- rejestracja e-mailem daje puste user_metadata. p_user_metadata = null oznacza taki właśnie, typowy payload.
create function pg_temp.ev(p_email text, p_provider text default 'google', p_user_metadata jsonb default null) returns jsonb
language sql as $$
  select jsonb_build_object('user', jsonb_build_object(
    'email', p_email,
    'app_metadata', jsonb_build_object('provider', p_provider),
    'user_metadata', coalesce(
      p_user_metadata,
      case when p_provider = 'google' then '{"email_verified": true}'::jsonb else '{}'::jsonb end
    )
  ))
$$;

-- Przypadki hooka. flag: stan private.auth_settings w chwili wywołania (off / on / missing = brak wiersza).
create temp table hook_cases (
  label    text primary key,
  expected text not null check (expected in ('allow', 'deny')),
  flag     text not null default 'off' check (flag in ('off', 'on', 'missing')),
  event    jsonb,
  result   jsonb
);
grant select, update on hook_cases to supabase_auth_admin;

insert into hook_cases (label, expected, flag, event) values
  -- Dozwolone.
  ('Google, dozwolona domena',                    'allow', 'off', pg_temp.ev('jan@firma.pl')),
  ('Google, dozwolona domena, wielkie litery',    'allow', 'off', pg_temp.ev('JAN.Kowalski@Firma.PL')),
  ('Google, ważne zaproszenie',                   'allow', 'off', pg_temp.ev('gosc@gmail.com')),
  ('Google, ważne zaproszenie, wielkie litery',   'allow', 'off', pg_temp.ev('Gosc@Gmail.com')),
  ('e-mail z flagą, dozwolona domena',            'allow', 'on',  pg_temp.ev('jan@firma.pl', 'email')),
  ('e-mail z flagą, ważne zaproszenie',           'allow', 'on',  pg_temp.ev('gosc@gmail.com', 'email')),
  -- Provider (W1).
  ('e-mail bez flagi, dozwolona domena',          'deny',  'off', pg_temp.ev('jan@firma.pl', 'email')),
  ('e-mail bez flagi, ważne zaproszenie',         'deny',  'off', pg_temp.ev('gosc@gmail.com', 'email')),
  ('e-mail bez wiersza flagi, dozwolona domena',  'deny',  'missing', pg_temp.ev('jan@firma.pl', 'email')),
  ('e-mail z flagą, obca domena',                 'deny',  'on',  pg_temp.ev('obcy@gmail.com', 'email')),
  ('provider github, mimo flagi',                 'deny',  'on',  pg_temp.ev('jan@firma.pl', 'github')),
  ('provider phone, mimo flagi',                  'deny',  'on',  pg_temp.ev('jan@firma.pl', 'phone')),
  ('provider Google wielkimi literami',           'deny',  'on',  pg_temp.ev('jan@firma.pl', 'Google')),
  ('provider null',                               'deny',  'on',  pg_temp.ev('jan@firma.pl', null)),
  ('provider nie jest tekstem',                   'deny',  'on',  '{"user": {"email": "jan@firma.pl", "app_metadata": {"provider": ["google"]}}}'),
  ('brak app_metadata',                           'deny',  'on',  '{"user": {"email": "jan@firma.pl"}}'),
  -- Potwierdzenie adresu przez Google (D-028, zamyka D-026 B).
  ('Google, email_verified false, domena',        'deny',  'off', pg_temp.ev('jan@firma.pl', 'google', '{"email_verified": false}')),
  ('Google, email_verified false, zaproszenie',   'deny',  'off', pg_temp.ev('gosc@gmail.com', 'google', '{"email_verified": false}')),
  ('Google, bez email_verified',                  'deny',  'off', pg_temp.ev('jan@firma.pl', 'google', '{}')),
  ('Google, email_verified null',                 'deny',  'off', pg_temp.ev('jan@firma.pl', 'google', '{"email_verified": null}')),
  ('Google, email_verified jako tekst',           'deny',  'off', pg_temp.ev('jan@firma.pl', 'google', '{"email_verified": "true"}')),
  ('Google, email_verified jako liczba',          'deny',  'off', pg_temp.ev('jan@firma.pl', 'google', '{"email_verified": 1}')),
  ('Google, user_metadata nie jest obiektem',     'deny',  'off', pg_temp.ev('jan@firma.pl', 'google', '"email_verified"')),
  ('Google, brak user_metadata',                  'deny',  'off', '{"user": {"email": "jan@firma.pl", "app_metadata": {"provider": "google"}}}'),
  ('Google, email_verified w app_metadata',       'deny',  'off', '{"user": {"email": "jan@firma.pl", "app_metadata": {"provider": "google", "email_verified": true}, "user_metadata": {}}}'),
  ('Google, email_verified true poza user_metadata', 'deny', 'off', '{"user": {"email": "jan@firma.pl", "email_verified": true, "app_metadata": {"provider": "google"}}}'),
  -- Zaproszenia nieważne albo cudze.
  ('wygasłe zaproszenie',                         'deny',  'off', pg_temp.ev('wygasle@gmail.com')),
  ('użyte zaproszenie',                           'deny',  'off', pg_temp.ev('uzyte@gmail.com')),
  ('zaproszenie wygasające dokładnie teraz',      'deny',  'off', pg_temp.ev('graniczne@gmail.com')),
  ('zaproszenie nie otwiera swojej domeny',       'deny',  'off', pg_temp.ev('inny@gmail.com')),
  -- Domeny obce i podobne do dozwolonej.
  ('obca domena',                                 'deny',  'off', pg_temp.ev('obcy@gmail.com')),
  ('dozwolona domena jako sufiks',                'deny',  'off', pg_temp.ev('x@evil-firma.pl')),
  ('dozwolona domena jako prefiks',               'deny',  'off', pg_temp.ev('x@firma.pl.evil.com')),
  ('subdomena dozwolonej domeny',                 'deny',  'off', pg_temp.ev('x@dzial.firma.pl')),
  ('dozwolona domena w części lokalnej',          'deny',  'off', pg_temp.ev('"x@firma.pl"@evil.com')),
  ('dwa znaki @, domena po ostatnim',             'deny',  'off', pg_temp.ev('x@firma.pl@evil.com')),
  ('domena z kropką na końcu',                    'deny',  'off', pg_temp.ev('jan@firma.pl.')),
  -- Białe znaki i Unicode (D1).
  ('spacje wokół adresu',                         'deny',  'off', pg_temp.ev(' jan@firma.pl ')),
  ('znak nowej linii na końcu',                   'deny',  'off', pg_temp.ev(E'jan@firma.pl\n')),
  ('tabulator na końcu',                          'deny',  'off', pg_temp.ev(E'jan@firma.pl\t')),
  ('znak Kelvina (lower daje k)',                 'deny',  'off', pg_temp.ev(U&'x@\212Aancelaria.pl')),
  ('cyrylica udająca łacinę',                     'deny',  'off', pg_temp.ev(U&'jan@firm\0430.pl')),
  ('polskie znaki w części lokalnej',             'deny',  'off', pg_temp.ev('jań@firma.pl')),
  -- Brak albo błędny e-mail.
  ('brak klucza email',                           'deny',  'off', '{"user": {"app_metadata": {"provider": "google"}}}'),
  ('email null',                                  'deny',  'off', pg_temp.ev(null)),
  ('pusty email',                                 'deny',  'off', pg_temp.ev('')),
  ('email bez @',                                 'deny',  'off', pg_temp.ev('firma.pl')),
  ('email bez domeny',                            'deny',  'off', pg_temp.ev('jan@')),
  ('email nie jest tekstem',                      'deny',  'off', '{"user": {"email": 42, "app_metadata": {"provider": "google"}}}'),
  ('brak obiektu user',                           'deny',  'off', '{"metadata": {"name": "before-user-created"}}'),
  ('zdarzenie null',                              'deny',  'off', null);

-- 34 asercje stałe + po jednej na przypadek hooka.
select plan(34 + (select count(*)::int from hook_cases));

-- 1. Hook: woła go wyłącznie Supabase Auth.
select has_function('private', 'hook_before_user_created', array['jsonb'], 'funkcja hooka istnieje w schemacie private');
select ok(has_function_privilege('supabase_auth_admin', 'private.hook_before_user_created(jsonb)', 'execute'), 'supabase_auth_admin może wywołać hook');
select ok(not has_function_privilege('anon', 'private.hook_before_user_created(jsonb)', 'execute'), 'anon nie może wywołać hooka');
select ok(not has_function_privilege('authenticated', 'private.hook_before_user_created(jsonb)', 'execute'), 'authenticated nie może wywołać hooka');

-- 2. Normalizacja e-maila (D1): jedna funkcja dla hooka, CHECK-a i Fazy 3. Tylko ASCII bez białych znaków.
select has_function('private', 'normalize_email', array['text'], 'funkcja normalize_email istnieje w schemacie private');
select is(private.normalize_email('JAN.Kowalski@Firma.PL'), 'jan.kowalski@firma.pl', 'normalize_email: małe litery');
select is(private.normalize_email(U&'x@\212Aancelaria.pl'), null, 'normalize_email: znak Kelvina odrzucony');
select is(private.normalize_email(' jan@firma.pl'), null, 'normalize_email: spacja odrzucona');
select is(private.normalize_email(E'jan@firma.pl\n'), null, 'normalize_email: nowa linia odrzucona');
select is(private.normalize_email('jań@firma.pl'), null, 'normalize_email: znak spoza ASCII odrzucony');
select is(private.normalize_email(''), null, 'normalize_email: pusty tekst odrzucony');
select is(private.normalize_email(null), null, 'normalize_email: null daje null');
select ok(has_function_privilege('supabase_auth_admin', 'private.normalize_email(text)', 'execute'), 'supabase_auth_admin może wywołać normalize_email (hook jest SECURITY INVOKER)');
select ok(not has_function_privilege('anon', 'private.normalize_email(text)', 'execute'), 'anon nie może wywołać normalize_email');
select ok(not has_function_privilege('authenticated', 'private.normalize_email(text)', 'execute'), 'authenticated nie może wywołać normalize_email');

-- Zaproszenie zapisuje się tylko w postaci znormalizowanej, więc hook i Faza 3 dopasowują ten sam tekst.
select throws_ok(
  $$ insert into public.invitations (email, invited_by, expires_at) values ('Jan@gmail.com', 'a0000000-0000-0000-0000-0000000000f1', now() + interval '1 day') $$,
  '23514', null, 'zaproszenie z wielkimi literami odrzucone przez CHECK'
);
select throws_ok(
  $$ insert into public.invitations (email, invited_by, expires_at) values (U&'x@\212Aancelaria.pl', 'a0000000-0000-0000-0000-0000000000f1', now() + interval '1 day') $$,
  '23514', null, 'zaproszenie ze znakiem spoza ASCII odrzucone przez CHECK'
);

-- 3. Flaga rejestracji e-mailem (W1): domyślnie wyłączona, zmienia ją tylko właściciel bazy (seed, SQL).
select has_table('private', 'auth_settings', 'tabela private.auth_settings istnieje');
select col_default_is('private', 'auth_settings', 'allow_email_signup', 'false', 'flaga e-maila domyślnie wyłączona');
select ok(has_table_privilege('supabase_auth_admin', 'private.auth_settings', 'select'), 'supabase_auth_admin czyta flagę');
select ok(
  not (has_table_privilege('supabase_auth_admin', 'private.auth_settings', 'insert')
    or has_table_privilege('supabase_auth_admin', 'private.auth_settings', 'update')
    or has_table_privilege('supabase_auth_admin', 'private.auth_settings', 'delete')),
  'supabase_auth_admin nie zmienia flagi'
);

-- 4. RLS włączone na listach dostępu (do czasu meta-testu z Fazy 3).
select ok((select relrowsecurity from pg_class where oid = 'public.allowed_domains'::regclass), 'RLS włączone na allowed_domains');
select ok((select relrowsecurity from pg_class where oid = 'public.invitations'::regclass), 'RLS włączone na invitations');

-- 5. Zachowanie hooka. Wołamy go jako supabase_auth_admin, tak jak robi to Auth: gdyby tej roli brakowało
--    uprawnień albo polityki RLS, hook odrzucałby wszystkich, a wywołanie jako postgres (właściciel tabel,
--    pg_read_all_data) by tego nie wykryło. supabase_auth_admin nie widzi funkcji pgTAP (brak USAGE na extensions),
--    więc wyniki trafiają do tabeli tymczasowej, a asercje biegną po reset role.
update private.auth_settings set allow_email_signup = false;
set local role supabase_auth_admin;
update hook_cases set result = private.hook_before_user_created(event) where flag = 'off';
reset role;

update private.auth_settings set allow_email_signup = true;
set local role supabase_auth_admin;
update hook_cases set result = private.hook_before_user_created(event) where flag = 'on';
reset role;

delete from private.auth_settings;
set local role supabase_auth_admin;
update hook_cases set result = private.hook_before_user_created(event) where flag = 'missing';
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

-- 6. Listy dostępu i flaga nie są zapisywalne przez API (zaproszenia tylko funkcją admina, D2; domeny tylko SQL-em).
--    Najgroźniejsze ataki: pracownik zaprasza znajomego, dopisuje jego domenę, „ożywia” zużyte zaproszenie
--    albo włącza rejestrację e-mailem.
set local role authenticated;
select throws_ok($$ insert into public.allowed_domains (domain) values ('evil.com') $$, '42501', null, 'authenticated nie dopisze domeny');
select throws_ok($$ delete from public.allowed_domains $$, '42501', null, 'authenticated nie usunie domeny');
select throws_ok(
  $$ insert into public.invitations (email, role, expires_at) values ('kolega@evil.com', 'admin', now() + interval '1 day') $$,
  '42501', null, 'authenticated nie doda zaproszenia'
);
select throws_ok($$ update public.invitations set used_at = null, expires_at = now() + interval '1 year' $$, '42501', null, 'authenticated nie ożywi zaproszenia');
select throws_ok($$ delete from public.invitations $$, '42501', null, 'authenticated nie usunie zaproszenia');
select is((select count(*) from public.invitations), 0::bigint, 'authenticated bez członkostwa nie widzi zaproszeń (RLS)');
select throws_ok($$ update private.auth_settings set allow_email_signup = true $$, '42501', null, 'authenticated nie włączy rejestracji e-mailem');
reset role;

set local role anon;
select throws_ok($$ select count(*) from public.allowed_domains $$, '42501', null, 'anon nie czyta domen');
select throws_ok(
  $$ insert into public.invitations (email, role, expires_at) values ('kolega@evil.com', 'admin', now() + interval '1 day') $$,
  '42501', null, 'anon nie doda zaproszenia'
);
reset role;

select * from finish();
rollback;
