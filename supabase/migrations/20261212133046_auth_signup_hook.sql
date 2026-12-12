-- Hook rejestracji before_user_created: default deny (Z-02, D-010, D-026).
-- Nowe konto powstaje tylko dla adresu z domeny z allowed_domains albo z ważnym zaproszeniem.
--
-- Zakres F2: tabele list dostępu z RLS i odczytem wyłącznie dla Supabase Auth.
-- W Fazie 3 dochodzą: polityki dla ról aplikacji (admin zarządza listami), nadanie roli z zaproszenia
-- przy pierwszym logowaniu i trigger audytu na invitations (audit_log jeszcze nie istnieje).

-- Schemat nieeksponowany przez API na funkcje pomocnicze i hooki (D-017).
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to supabase_auth_admin;

create type public.app_role as enum ('employee', 'accounting', 'admin');

-- Domeny, z których można się zarejestrować. Dokładne dopasowanie, bez subdomen.
create table public.allowed_domains (
  domain     text primary key
             check (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  created_at timestamptz not null default now()
);

comment on table public.allowed_domains is
  'Domeny e-mail z dostępem do aplikacji (hook before_user_created). Małe litery, bez @ i subdomen.';

-- Zaproszenia: dostęp spoza domeny i rola nadawana przy pierwszym logowaniu (D-010).
create table public.invitations (
  id         uuid primary key default gen_random_uuid(),
  email      text not null check (email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  role       public.app_role not null default 'employee',
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz,
  check (expires_at > created_at)
);

comment on table public.invitations is
  'Zaproszenia z rolą. Ważne, gdy used_at is null i expires_at > now().';

create index invitations_email_idx on public.invitations (email);

-- RLS: dla anon i authenticated brak polityk i brak uprawnień, czyli pełna odmowa.
-- Hook działa jako supabase_auth_admin (SECURITY INVOKER), więc ta rola potrzebuje SELECT i polityki.
alter table public.allowed_domains enable row level security;
alter table public.invitations enable row level security;

revoke all on table public.allowed_domains, public.invitations from public, anon, authenticated;
grant select on table public.allowed_domains, public.invitations to supabase_auth_admin;

create policy "auth hook reads allowed domains"
  on public.allowed_domains for select
  to supabase_auth_admin
  using (true);

create policy "auth hook reads invitations"
  on public.invitations for select
  to supabase_auth_admin
  using (true);

-- Hook. Jedyna droga do zgody ('{}') to dopasowanie domeny albo zaproszenia; wszystko inne daje 403.
-- Komunikat jest ten sam dla każdej odmowy, żeby nie zdradzać, które adresy są na listach.
create function private.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_email  text;
  v_domain text;
begin
  if jsonb_typeof(event -> 'user' -> 'email') = 'string' then
    v_email := lower(btrim(event -> 'user' ->> 'email'));
    -- Domena to wszystko po ostatnim @ (adres z @ w części lokalnej nie przemyci dozwolonej domeny).
    v_domain := substring(v_email from '@([^@]+)$');
  end if;

  if v_domain is not null and (
       exists (select 1 from public.allowed_domains d where d.domain = v_domain)
       or exists (
         select 1 from public.invitations i
         where i.email = v_email
           and i.used_at is null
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

comment on function private.hook_before_user_created(jsonb) is
  'Supabase Auth hook before_user_created: domena z allowed_domains albo ważne zaproszenie, inaczej 403 (D-026).';

revoke execute on function private.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function private.hook_before_user_created(jsonb) to supabase_auth_admin;
