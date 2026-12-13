-- Role, członkostwo i zaproszenia (Z-01, Z-02, Z-17, Z-18; D-026 W2 i D2; D-030).
-- - członkostwo (profil) i rola powstają raz, przy utworzeniu konta, i są związane z user_id, nie z e-mailem (W2);
-- - rolę zmienia tylko aktywny admin funkcją admin_set_role, nigdy własną; zapisu do tabel nie ma nikt (Z-01);
-- - zaproszenia zapisuje tylko admin_invite / admin_revoke_invitation; jedno otwarte zaproszenie na adres;
--   invited_by puste tylko dla zaproszenia startowego pierwszego admina (bootstrap, D-029 pkt 8) (D2);
-- - nieaktywny użytkownik (is_active = false) nie widzi niczego i nie ma roli (Z-17).
--
-- Uruchamiaj przez `pnpm test:db`. Użytkowników tworzymy wstawieniem do auth.users (jak robi to Supabase Auth),
-- a „logujemy” ustawieniem request.jwt.claims i roli authenticated, tak jak PostgREST.
begin;

create extension if not exists pgtap with schema extensions;

select plan(78);

-- Konto jak z Supabase Auth: domyślnie Google z adresem potwierdzonym przez Google (payload z D-027).
create function pg_temp.new_user(p_id uuid, p_email text, p_name text default null,
                                 p_provider text default 'google', p_verified jsonb default 'true') returns void
language sql as $$
  insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email,
          jsonb_strip_nulls(jsonb_build_object('full_name', p_name, 'email_verified', p_verified)),
          jsonb_build_object('provider', p_provider), 'authenticated', 'authenticated', now(), now())
$$;

-- Ustawia tożsamość jak PostgREST; rolę przełączamy osobno (`set local role authenticated`).
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

create function pg_temp.role_of(p_id uuid) returns text language sql as $$
  select role::text from public.user_roles where user_id = p_id
$$;

-- Dane: dozwolona domena, zaproszenie startowe admina (bootstrap), konta.
insert into public.allowed_domains (domain) values ('firma.pl');
insert into public.invitations (email, role, bootstrap, expires_at)
  values ('szef@firma.pl', 'admin', true, now() + interval '7 days');

select pg_temp.new_user('a0000000-0000-0000-0000-000000000001', 'szef@firma.pl', 'Szef Testowy');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000001', 'jan@firma.pl', 'Jan K.');
select pg_temp.new_user('e0000000-0000-0000-0000-000000000002', 'Ewa@Firma.PL');
select pg_temp.new_user('f0000000-0000-0000-0000-000000000001', 'obcy@gmail.com');

-- 1. Przyjęcie konta (trigger na auth.users).
select is(pg_temp.role_of('a0000000-0000-0000-0000-000000000001'), 'admin', 'zaproszenie startowe nadaje rolę admin');
select ok(
  (select used_at is not null and used_by = 'a0000000-0000-0000-0000-000000000001'
     from public.invitations where email = 'szef@firma.pl'),
  'zaproszenie oznaczone jako użyte przez to konto'
);
select is(pg_temp.role_of('e0000000-0000-0000-0000-000000000001'), 'employee', 'dozwolona domena: rola employee');
select is(
  (select granted_by from public.user_roles where user_id = 'e0000000-0000-0000-0000-000000000001'),
  null, 'rola z domeny: granted_by puste (system)'
);
select is(
  (select email from public.profiles where id = 'e0000000-0000-0000-0000-000000000002'),
  'ewa@firma.pl', 'profil zapisuje adres w postaci kanonicznej'
);
select is(
  (select display_name from public.profiles where id = 'e0000000-0000-0000-0000-000000000001'),
  'Jan K.', 'nazwa z danych Google'
);
select ok(
  (select is_active from public.profiles where id = 'e0000000-0000-0000-0000-000000000001'),
  'nowy profil jest aktywny'
);
select ok(
  not exists (select 1 from public.profiles where id = 'f0000000-0000-0000-0000-000000000001')
  and pg_temp.role_of('f0000000-0000-0000-0000-000000000001') is null,
  'konto spoza domeny i bez zaproszenia (np. z pominięciem hooka): bez profilu i roli'
);

-- 2. Funkcje pomocnicze polityk. authenticated nie ma USAGE na schemacie private (polityki wołają je bez tego),
--    więc wołamy je z tożsamością użytkownika (JWT), bez przełączania roli; wynik zależy tylko od auth.uid().
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select ok(private.is_active_member(), 'pracownik jest aktywnym członkiem');
select ok(private.has_role('employee') and not private.has_role('admin'), 'has_role: pracownik ma tylko employee');

select pg_temp.as_user('f0000000-0000-0000-0000-000000000001');
select ok(not private.is_active_member(), 'konto bez profilu nie jest członkiem');

-- 3. Zapis ról poza funkcją: nikt, także admin i klucz secret (Z-01).
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ update public.user_roles set role = 'admin' where user_id = 'e0000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'pracownik: UPDATE własnej roli odrzucony'
);
select throws_ok(
  $$ insert into public.user_roles (user_id, role) values ('e0000000-0000-0000-0000-000000000001', 'admin') $$,
  '42501', null, 'pracownik: INSERT roli odrzucony'
);
select throws_ok(
  $$ delete from public.user_roles where user_id = 'e0000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'pracownik: DELETE roli odrzucony'
);
select throws_ok(
  $$ update public.profiles set is_active = true where id = 'e0000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'pracownik: UPDATE profilu odrzucony'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ update public.user_roles set role = 'accounting' where user_id = 'e0000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'admin: bezpośredni UPDATE roli odrzucony (tylko przez funkcję)'
);
reset role;

select ok(
  not has_table_privilege('service_role', 'public.user_roles', 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('service_role', 'public.profiles', 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('service_role', 'public.invitations', 'INSERT, UPDATE, DELETE, TRUNCATE')
  and not has_table_privilege('service_role', 'public.allowed_domains', 'INSERT, UPDATE, DELETE, TRUNCATE'),
  'service_role (klucz secret) nie zapisuje ról, profili ani list dostępu'
);

-- 4. admin_set_role.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.admin_set_role('e0000000-0000-0000-0000-000000000001', 'admin') $$,
  '42501', null, 'pracownik: admin_set_role na sobie odrzucone'
);
select throws_ok(
  $$ select public.admin_set_role('e0000000-0000-0000-0000-000000000002', 'accounting') $$,
  '42501', null, 'pracownik: admin_set_role na innym odrzucone'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.admin_set_role('a0000000-0000-0000-0000-000000000001', 'employee') $$,
  '42501', 'Nie można zmienić własnej roli.', 'admin nie zmienia własnej roli'
);
select lives_ok(
  $$ select public.admin_set_role('e0000000-0000-0000-0000-000000000002', 'accounting') $$,
  'admin nadaje rolę accounting'
);
select throws_ok(
  $$ select public.admin_set_role('f0000000-0000-0000-0000-000000000001', 'admin') $$,
  'P0002', null, 'admin nie nadaje roli kontu bez członkostwa'
);
select throws_ok(
  $$ select public.admin_set_role(null, 'admin') $$,
  '22004', null, 'admin_set_role: brak użytkownika odrzucony'
);
reset role;

select is(pg_temp.role_of('e0000000-0000-0000-0000-000000000002'), 'accounting', 'rola zmieniona');
select is(
  (select granted_by from public.user_roles where user_id = 'e0000000-0000-0000-0000-000000000002'),
  'a0000000-0000-0000-0000-000000000001'::uuid, 'granted_by = admin wywołujący funkcję'
);

select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.admin_set_role('e0000000-0000-0000-0000-000000000001', 'admin') $$,
  '42501', null, 'księgowość: admin_set_role odrzucone'
);
reset role;

-- Drugi admin (przez funkcję) może zmienić rolę pierwszego; pierwszy wraca do roli admin.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ select public.admin_set_role('e0000000-0000-0000-0000-000000000001', 'admin') $$,
  'admin nadaje rolę admin innemu członkowi'
);
-- Przy dwóch adminach reguła „ostatni admin” nie blokuje, więc odmowa wynika wyłącznie z zakazu zmiany własnej roli.
select throws_ok(
  $$ select public.admin_set_role('a0000000-0000-0000-0000-000000000001', 'employee') $$,
  '42501', 'Nie można zmienić własnej roli.', 'admin nie odbiera sobie roli także przy drugim adminie'
);
reset role;

-- 5. admin_set_active (Z-17).
select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.admin_set_active('e0000000-0000-0000-0000-000000000001', false) $$,
  '42501', null, 'księgowość: admin_set_active odrzucone'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.admin_set_active('a0000000-0000-0000-0000-000000000001', false) $$,
  '42501', null, 'admin nie wyłącza własnego konta'
);
select lives_ok(
  $$ select public.admin_set_active('e0000000-0000-0000-0000-000000000001', false) $$,
  'admin wyłącza konto innego admina (zostaje aktywny admin)'
);
reset role;

-- Wyłączony admin: ważny JWT nic nie daje (Z-17, Z-20), rola nie działa.
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select ok(not private.is_active_member(), 'wyłączone konto nie jest członkiem');
select ok(not private.has_role('admin'), 'wyłączone konto: has_role(admin) = false mimo wiersza w user_roles');
set local role authenticated;
select is((select count(*) from public.profiles), 0::bigint, 'wyłączone konto nie widzi nawet własnego profilu');
select is((select count(*) from public.user_roles), 0::bigint, 'wyłączone konto nie widzi ról');
select throws_ok(
  $$ select public.admin_set_role('e0000000-0000-0000-0000-000000000002', 'admin') $$,
  '42501', null, 'wyłączony admin: admin_set_role odrzucone'
);
select throws_ok(
  $$ select public.admin_invite('kolega@gmail.com', 'admin') $$,
  '42501', null, 'wyłączony admin: admin_invite odrzucone'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ select public.admin_set_active('e0000000-0000-0000-0000-000000000001', true) $$,
  'admin włącza konto z powrotem'
);
select lives_ok(
  $$ select public.admin_set_role('e0000000-0000-0000-0000-000000000001', 'employee') $$,
  'admin przywraca rolę employee'
);
reset role;

-- 6. Odczyt (RLS). Liczby „wszystkich” liczone jako właściciel bazy: seed ma też osoby z arkusza zadania.
create temp table totals as
  select (select count(*) from public.profiles) as profiles, (select count(*) from public.user_roles) as roles;
grant select on totals to authenticated;
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select array_agg(id) from public.profiles), array['e0000000-0000-0000-0000-000000000001'::uuid], 'pracownik widzi tylko swój profil');
select is((select array_agg(user_id) from public.user_roles), array['e0000000-0000-0000-0000-000000000001'::uuid], 'pracownik widzi tylko swoją rolę');
select is((select count(*) from public.invitations), 0::bigint, 'pracownik nie widzi zaproszeń');
select is((select count(*) from public.allowed_domains), 0::bigint, 'pracownik nie widzi listy domen');
reset role;

select pg_temp.as_user('e0000000-0000-0000-0000-000000000002');
set local role authenticated;
select is((select count(*) from public.profiles), (select profiles from totals), 'księgowość widzi wszystkie profile (nazwiska w raportach)');
select is((select count(*) from public.user_roles), 1::bigint, 'księgowość widzi tylko swoją rolę');
select is((select count(*) from public.invitations), 0::bigint, 'księgowość nie widzi zaproszeń');
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select is((select count(*) from public.user_roles), (select roles from totals), 'admin widzi wszystkie role');
select ok((select count(*) from public.invitations) >= 1, 'admin widzi zaproszenia');
select is((select count(*) from public.allowed_domains), 1::bigint, 'admin widzi listę domen');
reset role;

-- 7. Zaproszenia (D2).
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ select public.admin_invite('kolega@gmail.com', 'admin') $$,
  '42501', null, 'pracownik: admin_invite odrzucone (druga droga do roli)'
);
select throws_ok(
  $$ insert into public.invitations (email, role, invited_by, expires_at)
     values ('kolega@gmail.com', 'admin', 'e0000000-0000-0000-0000-000000000001', now() + interval '1 day') $$,
  '42501', null, 'pracownik: INSERT zaproszenia odrzucony'
);
reset role;

select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select throws_ok(
  $$ insert into public.invitations (email, role, invited_by, expires_at)
     values ('kolega@gmail.com', 'admin', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day') $$,
  '42501', null, 'admin: bezpośredni INSERT zaproszenia odrzucony (tylko przez funkcję)'
);
select lives_ok(
  $$ select public.admin_invite('  Rekruter@Gmail.com ', 'admin', 3) $$,
  'admin zaprasza adres spoza domeny'
);
select throws_ok(
  $$ select public.admin_invite('rekruter@gmail.com', 'employee') $$,
  '23505', null, 'drugie otwarte zaproszenie na ten sam adres odrzucone'
);
select throws_ok(
  $$ select public.admin_invite('jan@firma.pl', 'admin') $$,
  '23505', null, 'zaproszenie na adres z kontem odrzucone (rolę zmienia admin_set_role)'
);
select throws_ok($$ select public.admin_invite('bez-malpy', 'employee') $$, '22023', null, 'zły adres odrzucony');
select throws_ok($$ select public.admin_invite(U&'x@\212Aancelaria.pl', 'employee') $$, '22023', null, 'adres spoza ASCII odrzucony');
select throws_ok($$ select public.admin_invite('dlugo@gmail.com', 'employee', 31) $$, '22023', null, 'ważność > 30 dni odrzucona');
select throws_ok($$ select public.admin_invite('krotko@gmail.com', 'employee', 0) $$, '22023', null, 'ważność < 1 dnia odrzucona');
reset role;

select ok(
  (select invited_by = 'a0000000-0000-0000-0000-000000000001' and not bootstrap and role = 'admin'
          and expires_at > now() + interval '2 days' and expires_at <= now() + interval '3 days'
     from public.invitations where email = 'rekruter@gmail.com'),
  'zaproszenie: adres kanoniczny, invited_by = admin, bez bootstrap, ważne 3 dni'
);

-- Wygasłe otwarte zaproszenie nie blokuje nowego: funkcja je unieważnia.
insert into public.invitations (email, role, invited_by, created_at, expires_at)
  values ('stary@gmail.com', 'employee', 'a0000000-0000-0000-0000-000000000001', now() - interval '10 days', now() - interval '3 days');
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$ select public.admin_invite('stary@gmail.com', 'employee') $$, 'ponowne zaproszenie po wygaśnięciu');
reset role;
select is(
  (select count(*) filter (where revoked_at is not null) || '/' || count(*) from public.invitations where email = 'stary@gmail.com'),
  '1/2', 'wygasłe zaproszenie unieważnione, nowe otwarte'
);

-- Unieważnienie: hook odrzuca unieważnione zaproszenie.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok(
  $$ select public.admin_revoke_invitation((select id from public.invitations where email = 'rekruter@gmail.com')) $$,
  'admin unieważnia zaproszenie'
);
select throws_ok(
  $$ select public.admin_revoke_invitation((select id from public.invitations where email = 'rekruter@gmail.com')) $$,
  'P0002', null, 'drugie unieważnienie: brak otwartego zaproszenia'
);
reset role;

create temp table hook_result (result jsonb);
grant select, insert on hook_result to supabase_auth_admin;
set local role supabase_auth_admin;
insert into hook_result select private.hook_before_user_created(
  '{"user": {"email": "rekruter@gmail.com", "app_metadata": {"provider": "google"}, "user_metadata": {"email_verified": true}}}'
);
reset role;
select is((select result -> 'error' ->> 'http_code' from hook_result), '403', 'hook odrzuca unieważnione zaproszenie');

-- Ograniczenia tabeli (także dla właściciela bazy).
select throws_ok(
  $$ insert into public.invitations (email, role, expires_at) values ('bez-zapraszajacego@gmail.com', 'employee', now() + interval '1 day') $$,
  '23514', null, 'invited_by puste bez bootstrap odrzucone'
);
select throws_ok(
  $$ insert into public.invitations (email, role, bootstrap, expires_at) values ('start@gmail.com', 'employee', true, now() + interval '1 day') $$,
  '23514', null, 'bootstrap tylko dla roli admin'
);
select throws_ok(
  $$ insert into public.invitations (email, role, invited_by, expires_at)
     values ('stary@gmail.com', 'employee', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day') $$,
  '23505', null, 'indeks: jedno otwarte zaproszenie na adres'
);

-- Zaproszenie z rolą dla adresu z dozwolonej domeny ma pierwszeństwo przed domeną.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$ select public.admin_invite('anna@firma.pl', 'accounting') $$, 'zaproszenie dla adresu z domeny');
reset role;
select pg_temp.new_user('e0000000-0000-0000-0000-000000000003', 'anna@firma.pl');
select is(pg_temp.role_of('e0000000-0000-0000-0000-000000000003'), 'accounting', 'rola z zaproszenia ma pierwszeństwo przed domeną');
select is(
  (select granted_by from public.user_roles where user_id = 'e0000000-0000-0000-0000-000000000003'),
  'a0000000-0000-0000-0000-000000000001'::uuid, 'rola z zaproszenia: granted_by = zapraszający'
);

-- 8. W2: zmiana e-maila po utworzeniu konta nie zmienia członkostwa ani roli. Hook działa tylko przy tworzeniu
--    konta, więc nic nie może czytać uprawnień z bieżącego adresu.
select pg_temp.as_user('a0000000-0000-0000-0000-000000000001');
set local role authenticated;
select lives_ok($$ select public.admin_invite('vip@gmail.com', 'admin') $$, 'zaproszenie admina dla vip@gmail.com');
reset role;
update auth.users set email = 'vip@gmail.com' where id = 'e0000000-0000-0000-0000-000000000001';
select is(pg_temp.role_of('e0000000-0000-0000-0000-000000000001'), 'employee', 'W2: po zmianie e-maila na zaproszony adres rola bez zmian');
select ok(
  (select used_at is null from public.invitations where email = 'vip@gmail.com' and revoked_at is null),
  'W2: zaproszenie nie zostało przejęte'
);
update auth.users set email = 'jan@obca-domena.pl' where id = 'e0000000-0000-0000-0000-000000000001';
select pg_temp.as_user('e0000000-0000-0000-0000-000000000001');
select ok(private.is_active_member(), 'W2: członkostwo związane z user_id, nie z bieżącą domeną adresu');

-- 9. Przegląd F3, W2: przyjęcie konta powtarza warunki hooka. Konto utworzone z pominięciem hooka (hook wyłączony
--    w panelu, Auth Admin API z kluczem secret) nie dostaje członkostwa ani roli i nie zużywa zaproszenia.
insert into public.invitations (email, role, invited_by, expires_at) values
  ('niepotwierdzony@gmail.com', 'admin', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day'),
  ('bez-pola@gmail.com',        'admin', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day'),
  ('haslo@gmail.com',           'admin', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day'),
  ('github@gmail.com',          'admin', 'a0000000-0000-0000-0000-000000000001', now() + interval '1 day');
update private.auth_settings set allow_email_signup = false;
select pg_temp.new_user('f0000000-0000-0000-0000-000000000011', 'niepotwierdzony@gmail.com', null, 'google', 'false');
select pg_temp.new_user('f0000000-0000-0000-0000-000000000012', 'bez-pola@gmail.com', null, 'google', null);
select pg_temp.new_user('f0000000-0000-0000-0000-000000000013', 'haslo@gmail.com', null, 'email', null);
select pg_temp.new_user('f0000000-0000-0000-0000-000000000014', 'github@gmail.com', null, 'github', 'true');
select pg_temp.new_user('f0000000-0000-0000-0000-000000000015', 'ktos@firma.pl', null, 'google', 'false');
select is(
  (select count(*) from public.profiles where id::text like 'f0000000-0000-0000-0000-0000000000%'),
  0::bigint, 'W2: konta, które hook by odrzucił (niepotwierdzony adres, brak pola, e-mail bez flagi, inny provider), bez profilu'
);
select is(
  (select count(*) from public.invitations
    where email in ('niepotwierdzony@gmail.com', 'bez-pola@gmail.com', 'haslo@gmail.com', 'github@gmail.com') and used_at is not null),
  0::bigint, 'W2: zaproszenia admina nie zostały zużyte'
);
update private.auth_settings set allow_email_signup = true;
select pg_temp.new_user('f0000000-0000-0000-0000-000000000016', 'haslo2@firma.pl', null, 'email', null);
select is(pg_temp.role_of('f0000000-0000-0000-0000-000000000016'), 'employee', 'e-mail przy włączonej fladze (lokalne testy API): rola employee');

select * from finish();
rollback;
