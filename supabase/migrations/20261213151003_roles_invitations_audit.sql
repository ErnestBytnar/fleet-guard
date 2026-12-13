-- F3: role, członkostwo, zaproszenia i dziennik zmian (wymagania 2 i 7; Z-01, Z-09, Z-17, Z-18; D-026 W2 i D2; D-030).
--
-- Jedna migracja, bo dziennik zmian musi istnieć, zanim powstaną tabele audytowane (reguła: trigger audytu w tej
-- samej migracji co tabela), a polityka odczytu dziennika potrzebuje funkcji ról.
--
-- 0. Domyślne uprawnienia w public: nowe tabele, sekwencje i funkcje nie trafiają już automatycznie do anon,
--    authenticated i service_role (ustawienie Supabase). Każdy dostęp nadajemy jawnie; zapomniany GRANT daje
--    bezpieczną porażkę zamiast otwartej tabeli. Meta-testy sprawdzają wynik niezależnie od tego ustawienia.
-- 1. Dziennik zmian: wiersze dopisuje tylko trigger; łańcuch hashy z głową w private.audit_chain_head.
-- 2. Członkostwo (profiles, is_active) i role (user_roles): tworzone raz, przy utworzeniu konta, związane z user_id
--    (W2: zmiana e-maila omija hook, więc nic nie może czytać uprawnień z bieżącego adresu).
-- 3. Zaproszenia: zapis tylko funkcjami admina; jedno otwarte zaproszenie na adres; invited_by puste tylko dla
--    zaproszenia startowego pierwszego admina (bootstrap) (D2).
-- 4. Funkcje dla /rpc (D-017): admin_set_role, admin_set_active, admin_invite, admin_revoke_invitation,
--    verify_audit_chain. Kontrola roli i is_active w środku; EXECUTE tylko authenticated.

-- =====================================================================================================================
-- 0. Domyślne uprawnienia
-- =====================================================================================================================

alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;

-- Listy dostępu z F2: klucz secret (service_role) nie dopisuje domen ani zaproszeń (D-026).
revoke all on table public.allowed_domains, public.invitations from service_role;

-- =====================================================================================================================
-- 1. Dziennik zmian
-- =====================================================================================================================

create table public.audit_log (
  id          bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_id    uuid,          -- auth.uid(); puste dla zmian bez użytkownika (system, migracja, tworzenie konta)
  actor_role  text not null, -- rola z JWT (authenticated, service_role) albo rola sesji bazy (postgres, ...)
  table_name  text not null,
  operation   text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  row_id      text,
  old_data    jsonb,
  new_data    jsonb,
  prev_hash   bytea,
  hash        bytea not null
);

comment on table public.audit_log is
  'Dziennik zmian tylko do dopisywania (wymaganie 7). Wiersze dopisuje private.audit_row_change(); '
  'hash = sha256(poprzedni hash + treść wpisu), weryfikacja: public.verify_audit_chain().';

create index audit_log_table_row_idx on public.audit_log (table_name, row_id);

-- Głowa łańcucha: ostatni wpis i jego hash. Blokada tego wiersza (FOR UPDATE) szereguje dopisywanie, więc
-- równoległe transakcje nie rozwidlą łańcucha; pamięta też koniec, więc obcięcie dziennika jest wykrywalne.
create table private.audit_chain_head (
  id        boolean primary key default true check (id),
  last_id   bigint,
  last_hash bytea
);
insert into private.audit_chain_head default values;

alter table public.audit_log enable row level security;
alter table private.audit_chain_head enable row level security;
revoke all on table public.audit_log from public, anon, authenticated, service_role;
revoke all on table private.audit_chain_head from public, anon, authenticated, service_role;
grant select on table public.audit_log to authenticated;  -- polityka niżej: tylko admin

-- Hash wpisu. Treść w postaci tekstu jsonb (deterministyczny), czas jako epoch (niezależny od strefy sesji).
create function private.audit_hash(
  p_prev_hash bytea, p_occurred_at timestamptz, p_actor_id uuid, p_actor_role text,
  p_table_name text, p_operation text, p_row_id text, p_old_data jsonb, p_new_data jsonb
) returns bytea
language sql
stable
set search_path = ''
as $$
  select sha256(convert_to(jsonb_build_array(
    encode(p_prev_hash, 'hex'), extract(epoch from p_occurred_at), p_actor_id, p_actor_role,
    p_table_name, p_operation, p_row_id, p_old_data, p_new_data
  )::text, 'UTF8'))
$$;

-- Trigger audytu (AFTER, wiersz). Argument: nazwa kolumny klucza (domyślnie id).
-- SECURITY DEFINER: dopisuje do audit_log, do którego role API nie mają INSERT.
create function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old     jsonb;
  v_new     jsonb;
  v_at      timestamptz := now();
  v_actor   uuid := auth.uid();
  v_role    text := coalesce(nullif(auth.jwt() ->> 'role', ''), session_user::text);
  v_row_id  text;
  v_prev    bytea;
  v_hash    bytea;
  v_id      bigint;
begin
  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and v_old = v_new then
    return null;
  end if;
  v_row_id := coalesce(v_new, v_old) ->> coalesce(tg_argv[0], 'id');

  select h.last_hash into v_prev from private.audit_chain_head h for update;
  v_hash := private.audit_hash(v_prev, v_at, v_actor, v_role, tg_table_name, tg_op, v_row_id, v_old, v_new);

  insert into public.audit_log (occurred_at, actor_id, actor_role, table_name, operation, row_id, old_data, new_data, prev_hash, hash)
  values (v_at, v_actor, v_role, tg_table_name, tg_op, v_row_id, v_old, v_new, v_prev, v_hash)
  returning id into v_id;

  update private.audit_chain_head set last_id = v_id, last_hash = v_hash;
  return null;
end;
$$;

-- Blokada zmian dziennika. Działa także dla właściciela bazy i klucza secret; właściciel może ją wyłączyć
-- (ALTER TABLE ... DISABLE TRIGGER, session_replication_role), co wykrywa łańcuch hashy (SECURITY.md, Z-09).
create function private.audit_reject_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Dziennik zmian jest tylko do dopisywania (% na %).', tg_op, tg_table_name using errcode = '42501';
end;
$$;

create trigger audit_log_reject_update_delete
  before update or delete on public.audit_log
  for each row execute function private.audit_reject_change();
create trigger audit_log_reject_truncate
  before truncate on public.audit_log
  for each statement execute function private.audit_reject_change();
create trigger audit_chain_head_reject_delete
  before delete on private.audit_chain_head
  for each row execute function private.audit_reject_change();
create trigger audit_chain_head_reject_truncate
  before truncate on private.audit_chain_head
  for each statement execute function private.audit_reject_change();

-- Weryfikacja łańcucha: pierwszy wpis, którego prev_hash albo hash się nie zgadza; na końcu porównanie z głową.
create function private.audit_chain_status()
returns table (valid boolean, checked bigint, first_invalid_id bigint)
language plpgsql
stable
set search_path = ''
as $$
declare
  r      record;
  v_prev bytea;
  v_n    bigint := 0;
  v_head record;
begin
  for r in select * from public.audit_log order by id loop
    v_n := v_n + 1;
    if r.prev_hash is distinct from v_prev
       or r.hash is distinct from private.audit_hash(r.prev_hash, r.occurred_at, r.actor_id, r.actor_role,
                                                     r.table_name, r.operation, r.row_id, r.old_data, r.new_data) then
      return query select false, v_n, r.id;
      return;
    end if;
    v_prev := r.hash;
  end loop;

  select h.last_id, h.last_hash into v_head from private.audit_chain_head h;
  if v_head.last_hash is distinct from v_prev then
    return query select false, v_n, v_head.last_id;
    return;
  end if;
  return query select true, v_n, null::bigint;
end;
$$;

-- =====================================================================================================================
-- 2. Członkostwo i role
-- =====================================================================================================================

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text not null,  -- adres z chwili przyjęcia konta; informacyjny, nie służy do autoryzacji (W2)
  display_name text check (char_length(display_name) <= 200),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

comment on table public.profiles is
  'Członkostwo w aplikacji. Powstaje raz, przy utworzeniu konta z domeny albo zaproszenia (W2). '
  'is_active = false odbiera dostęp mimo ważnego JWT (Z-17). Zmiana tylko przez admin_set_active().';

create table public.user_roles (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  role       public.app_role not null,
  granted_by uuid references public.profiles (id) on delete set null,  -- puste: nadana przy tworzeniu konta z domeny
  granted_at timestamptz not null default now()
);

comment on table public.user_roles is
  'Jedna rola na osobę. Jedyne źródło ról (nigdy user_metadata). Zmiana tylko przez admin_set_role() (Z-01).';

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
revoke all on table public.profiles, public.user_roles from public, anon, authenticated, service_role;
grant select on table public.profiles, public.user_roles to authenticated;

-- Funkcje polityk RLS. SECURITY DEFINER: czytają profiles i user_roles bez rekurencji polityk.
-- Dotyczą wyłącznie bieżącego użytkownika. has_role wymaga też aktywnego konta (obrona w głąb, gdyby polityka
-- pominęła is_active_member).
create function private.is_active_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_active)
$$;

create function private.has_role(p_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles r
    join public.profiles p on p.id = r.user_id
    where r.user_id = (select auth.uid()) and r.role = p_role and p.is_active
  )
$$;

revoke execute on function private.is_active_member(), private.has_role(public.app_role) from public, anon, authenticated, service_role;
grant execute on function private.is_active_member(), private.has_role(public.app_role) to authenticated;

-- Kontrola wewnątrz funkcji /rpc: aktywny admin. Wołana przez funkcje SECURITY DEFINER (jako postgres),
-- auth.uid() nadal wskazuje wywołującego.
create function private.require_admin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not (private.is_active_member() and private.has_role('admin')) then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
end;
$$;

create policy "member reads own profile"
  on public.profiles for select to authenticated
  using ((select private.is_active_member()) and id = (select auth.uid()));
create policy "admin and accounting read profiles"
  on public.profiles for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));

create policy "member reads own role"
  on public.user_roles for select to authenticated
  using ((select private.is_active_member()) and user_id = (select auth.uid()));
create policy "admin reads roles"
  on public.user_roles for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));

create policy "admin reads audit log"
  on public.audit_log for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));

create trigger profiles_audit after insert or update or delete on public.profiles
  for each row execute function private.audit_row_change('id');
create trigger user_roles_audit after insert or update or delete on public.user_roles
  for each row execute function private.audit_row_change('user_id');

-- =====================================================================================================================
-- 3. Zaproszenia i domeny
-- =====================================================================================================================

create trigger invitations_audit after insert or update or delete on public.invitations
  for each row execute function private.audit_row_change('id');
create trigger allowed_domains_audit after insert or update or delete on public.allowed_domains
  for each row execute function private.audit_row_change('domain');

alter table public.invitations
  add column bootstrap  boolean not null default false,
  add column used_by    uuid references auth.users (id) on delete set null,
  add column revoked_at timestamptz,
  add column revoked_by uuid references public.profiles (id);

-- Zapraszający musi być członkiem (profil). Usunięcie jego konta jest blokowane: zaproszenie to ślad nadania roli.
alter table public.invitations drop constraint invitations_invited_by_fkey;
alter table public.invitations
  add constraint invitations_invited_by_fkey foreign key (invited_by) references public.profiles (id);

-- Zaproszenie startowe pierwszego admina (D-029 pkt 8: dopisane SQL-em, bez zapraszającego).
-- Inny wiersz bez zapraszającego przerwie migrację na ograniczeniu niżej: wtedy trzeba go wyjaśnić ręcznie.
update public.invitations set bootstrap = true where invited_by is null and role = 'admin';

alter table public.invitations
  add constraint invitations_inviter_check check (invited_by is not null or bootstrap),
  add constraint invitations_bootstrap_admin_check check (not bootstrap or role = 'admin'),
  add constraint invitations_used_or_revoked_check check (used_at is null or revoked_at is null),
  add constraint invitations_revoked_check check ((revoked_at is null) = (revoked_by is null));

-- Jedno otwarte (nieużyte i nieunieważnione) zaproszenie na adres. Wygasłe otwarte unieważnia admin_invite().
create unique index invitations_one_open_per_email on public.invitations (email)
  where used_at is null and revoked_at is null;

comment on column public.invitations.bootstrap is
  'Zaproszenie startowe pierwszego admina, dopisane przez właściciela bazy (jedyne bez invited_by).';

create policy "admin reads invitations"
  on public.invitations for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));
create policy "admin reads allowed domains"
  on public.allowed_domains for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));
grant select on table public.invitations, public.allowed_domains to authenticated;

-- Hook rejestracji: unieważnione zaproszenie nie otwiera dostępu. Reszta bez zmian (D-026, D-028).
create or replace function private.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_provider text := event -> 'user' -> 'app_metadata' ->> 'provider';
  v_email    text;
  v_domain   text;
begin
  if jsonb_typeof(event -> 'user' -> 'email') = 'string' then
    v_email := private.normalize_email(event -> 'user' ->> 'email');
    -- Domena to wszystko po ostatnim @ (adres z @ w części lokalnej nie przemyci dozwolonej domeny).
    v_domain := substring(v_email from '@([^@]+)$');
  end if;

  if v_domain is not null
     and (
       (
         v_provider = 'google'
         and event -> 'user' -> 'user_metadata' -> 'email_verified' = 'true'::jsonb
       )
       or (
         v_provider = 'email'
         and exists (select 1 from private.auth_settings s where s.allow_email_signup)
       )
     )
     and (
       exists (select 1 from public.allowed_domains d where d.domain = v_domain)
       or exists (
         select 1 from public.invitations i
         where i.email = v_email
           and i.used_at is null
           and i.revoked_at is null
           and i.expires_at > now()
       )
     ) then
    return '{}'::jsonb;
  end if;

  return jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', 'Brak dostępu do aplikacji. Skontaktuj się z administratorem.'
    )
  );
end;
$$;

-- =====================================================================================================================
-- Przyjęcie konta: profil i rola przy utworzeniu konta (po hooku)
-- =====================================================================================================================

-- p_at: chwila utworzenia konta. Zaproszenie musiało być wtedy ważne. Zaproszenie ma pierwszeństwo przed domeną
-- (nadaje rolę wyższą niż employee). Bez zaproszenia i bez domeny: konto bez członkostwa, czyli bez dostępu
-- (np. utworzone z pominięciem hooka).
create function private.provision_member(p_user_id uuid, p_email text, p_full_name text, p_at timestamptz)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_email      text := private.normalize_email(p_email);
  v_invitation public.invitations%rowtype;
  v_role       public.app_role;
begin
  if v_email is null or exists (select 1 from public.profiles p where p.id = p_user_id) then
    return;
  end if;

  select i.* into v_invitation
  from public.invitations i
  where i.email = v_email
    and i.used_at is null
    and i.revoked_at is null
    and i.created_at <= p_at
    and i.expires_at > p_at
  for update;

  if found then
    v_role := v_invitation.role;
    update public.invitations set used_at = p_at, used_by = p_user_id where id = v_invitation.id;
  elsif exists (select 1 from public.allowed_domains d where d.domain = substring(v_email from '@([^@]+)$')) then
    v_role := 'employee';
  else
    return;
  end if;

  insert into public.profiles (id, email, display_name)
  values (p_user_id, v_email, left(nullif(btrim(p_full_name), ''), 200));
  insert into public.user_roles (user_id, role, granted_by)
  values (p_user_id, v_role, v_invitation.invited_by);
end;
$$;

create function private.on_auth_user_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.provision_member(new.id, new.email, new.raw_user_meta_data ->> 'full_name', now());
  return null;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.on_auth_user_created();

-- Konta sprzed F3 (produkcja: pierwszy admin z zaproszenia startowego, D-029 pkt 8).
select private.provision_member(u.id, u.email, u.raw_user_meta_data ->> 'full_name', u.created_at)
from auth.users u
order by u.created_at;

-- =====================================================================================================================
-- 4. Funkcje dla /rpc (D-017)
-- =====================================================================================================================

-- Zmiana roli. Admin nie zmienia własnej roli; firma zawsze ma aktywnego admina (Z-18).
create function public.admin_set_role(p_user_id uuid, p_role public.app_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  if p_user_id is null or p_role is null then
    raise exception 'Brak użytkownika albo roli.' using errcode = '22004';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'Nie można zmienić własnej roli.' using errcode = '42501';
  end if;

  -- Blokada wierszy adminów szereguje równoległe zmiany; po niej ponowna kontrola (wywołujący mógł właśnie
  -- stracić rolę w innej transakcji).
  perform 1 from public.user_roles r where r.role = 'admin' for update;
  perform private.require_admin();

  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'Nie ma takiego użytkownika.' using errcode = 'P0002';
  end if;
  if p_role <> 'admin' and not exists (
       select 1 from public.user_roles r join public.profiles p on p.id = r.user_id
       where r.role = 'admin' and p.is_active and r.user_id <> p_user_id) then
    raise exception 'Firma musi mieć aktywnego administratora.' using errcode = '42501';
  end if;

  insert into public.user_roles (user_id, role, granted_by, granted_at)
  values (p_user_id, p_role, (select auth.uid()), now())
  on conflict (user_id) do update
    set role = excluded.role, granted_by = excluded.granted_by, granted_at = excluded.granted_at
    where public.user_roles.role is distinct from excluded.role;
end;
$$;

-- Włączenie i wyłączenie konta (Z-17). Admin nie wyłącza siebie; zostaje aktywny admin.
create function public.admin_set_active(p_user_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  if p_user_id is null or p_active is null then
    raise exception 'Brak użytkownika albo stanu.' using errcode = '22004';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'Nie można zmienić stanu własnego konta.' using errcode = '42501';
  end if;

  perform 1 from public.user_roles r where r.role = 'admin' for update;
  perform private.require_admin();

  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'Nie ma takiego użytkownika.' using errcode = 'P0002';
  end if;
  if not p_active and not exists (
       select 1 from public.user_roles r join public.profiles p on p.id = r.user_id
       where r.role = 'admin' and p.is_active and r.user_id <> p_user_id) then
    raise exception 'Firma musi mieć aktywnego administratora.' using errcode = '42501';
  end if;

  update public.profiles set is_active = p_active where id = p_user_id and is_active is distinct from p_active;
end;
$$;

-- Zaproszenie (D2): jedyna droga zapisu zaproszeń przez API. invited_by = wywołujący admin.
create function public.admin_invite(p_email text, p_role public.app_role default 'employee', p_valid_days integer default 7)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := private.normalize_email(btrim(p_email));
  v_id    uuid;
begin
  perform private.require_admin();
  if v_email is null or v_email !~ '^[^@]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' then
    raise exception 'Nieprawidłowy adres e-mail.' using errcode = '22023';
  end if;
  if p_role is null or p_valid_days is null or p_valid_days not between 1 and 30 then
    raise exception 'Rola wymagana, ważność od 1 do 30 dni.' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles p where p.email = v_email)
     or exists (select 1 from auth.users u where private.normalize_email(u.email) = v_email) then
    raise exception 'Ten adres ma już konto; zmień jego rolę.' using errcode = '23505';
  end if;

  update public.invitations
     set revoked_at = now(), revoked_by = (select auth.uid())
   where email = v_email and used_at is null and revoked_at is null and expires_at <= now();
  if exists (select 1 from public.invitations i where i.email = v_email and i.used_at is null and i.revoked_at is null) then
    raise exception 'Ten adres ma już ważne zaproszenie.' using errcode = '23505';
  end if;

  insert into public.invitations (email, role, invited_by, expires_at)
  values (v_email, p_role, (select auth.uid()), now() + make_interval(days => p_valid_days))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.admin_revoke_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  update public.invitations
     set revoked_at = now(), revoked_by = (select auth.uid())
   where id = p_invitation_id and used_at is null and revoked_at is null;
  if not found then
    raise exception 'Nie ma otwartego zaproszenia o tym identyfikatorze.' using errcode = 'P0002';
  end if;
end;
$$;

create function public.verify_audit_chain()
returns table (valid boolean, checked bigint, first_invalid_id bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query select * from private.audit_chain_status();
end;
$$;

revoke execute on function
  public.admin_set_role(uuid, public.app_role),
  public.admin_set_active(uuid, boolean),
  public.admin_invite(text, public.app_role, integer),
  public.admin_revoke_invitation(uuid),
  public.verify_audit_chain()
from public, anon, authenticated, service_role;
grant execute on function
  public.admin_set_role(uuid, public.app_role),
  public.admin_set_active(uuid, boolean),
  public.admin_invite(text, public.app_role, integer),
  public.admin_revoke_invitation(uuid),
  public.verify_audit_chain()
to authenticated;
