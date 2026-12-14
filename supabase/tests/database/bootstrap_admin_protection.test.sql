-- Ochrona konta startowego (przegląd F8, ustalenie 1; Z-18). Konto, które przyjęło zaproszenie startowe
-- (invitations.bootstrap, used_by = konto), jest kontem właściciela floty: żaden admin nie zmienia mu roli ani
-- go nie wyłącza (admin_set_role, admin_set_active → 42501). Inaczej drugi admin (np. konto udostępnione do testów)
-- może odciąć właściciela, a przywrócenie wymaga SQL na produkcji. Zmienić je może tylko właściciel bazy (SQL).
begin;

create extension if not exists pgtap with schema extensions;

select plan(9);

create function pg_temp.new_user(p_id uuid, p_email text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data, aud, role, created_at, updated_at)
  values (p_id, p_email, '{"email_verified": true}', '{"provider": "google"}', 'authenticated', 'authenticated', now(), now())
$$;
create function pg_temp.as_user(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;

insert into public.allowed_domains (domain) values ('ochrona.test');
insert into public.invitations (email, role, bootstrap, expires_at)
  values ('wlasciciel@gmail.com', 'admin', true, now() + interval '1 day');
select pg_temp.new_user('b0000000-0000-4000-8000-000000000001', 'wlasciciel@gmail.com');  -- konto startowe
select pg_temp.new_user('b0000000-0000-4000-8000-000000000002', 'drugi@ochrona.test');    -- zostanie adminem
select pg_temp.new_user('b0000000-0000-4000-8000-000000000003', 'jan@ochrona.test');

-- Właściciel nadaje drugiemu kontu rolę admin (zwykła ścieżka).
select pg_temp.as_user('b0000000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok(
  $$ select public.admin_set_role('b0000000-0000-4000-8000-000000000002', 'admin') $$,
  'konto startowe nadaje rolę admin drugiemu kontu'
);
reset role;

-- Drugi admin próbuje odciąć właściciela.
select pg_temp.as_user('b0000000-0000-4000-8000-000000000002');
set local role authenticated;
select throws_ok(
  $$ select public.admin_set_active('b0000000-0000-4000-8000-000000000001', false) $$,
  '42501', null, 'drugi admin nie wyłącza konta startowego'
);
select throws_ok(
  $$ select public.admin_set_role('b0000000-0000-4000-8000-000000000001', 'employee') $$,
  '42501', null, 'drugi admin nie odbiera roli kontu startowemu'
);
select throws_ok(
  $$ select public.admin_set_role('b0000000-0000-4000-8000-000000000001', 'accounting') $$,
  '42501', null, 'drugi admin nie zmienia roli konta startowego na księgowość'
);
-- Zwykłe konta nadal zmienia.
select lives_ok(
  $$ select public.admin_set_role('b0000000-0000-4000-8000-000000000003', 'accounting') $$,
  'drugi admin zmienia rolę zwykłego konta'
);
select lives_ok(
  $$ select public.admin_set_active('b0000000-0000-4000-8000-000000000003', false) $$,
  'drugi admin wyłącza zwykłe konto'
);
reset role;

select ok(
  (select p.is_active and r.role = 'admin' from public.profiles p join public.user_roles r on r.user_id = p.id
    where p.id = 'b0000000-0000-4000-8000-000000000001'),
  'konto startowe nadal aktywne i z rolą admin'
);

-- Właściciel może zdegradować i wyłączyć drugiego admina (ochrona dotyczy tylko konta startowego).
select pg_temp.as_user('b0000000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok(
  $$ select public.admin_set_active('b0000000-0000-4000-8000-000000000002', false) $$,
  'konto startowe wyłącza drugiego admina'
);
select lives_ok(
  $$ select public.admin_set_role('b0000000-0000-4000-8000-000000000002', 'employee') $$,
  'konto startowe odbiera rolę drugiemu adminowi'
);
reset role;

select * from finish();
rollback;
