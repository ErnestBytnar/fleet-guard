-- Uszczelnienie hooka rejestracji po przeglądzie bezpieczeństwa (D-026, uwagi W1 i D1).
--
-- W1: hook przepuszcza tylko provider google. Rejestracja e-mailem i hasłem (testy API) wyłącznie przy fladze
--     private.auth_settings.allow_email_signup, domyślnie wyłączonej; włącza ją tylko lokalny seed.
--     Bez tego każdy, kto zna adres zaproszonej osoby, założyłby na niego konto e-mailem i przejął zaproszenie.
-- D1: jedna funkcja normalizacji e-maila (tylko ASCII bez białych znaków, małe litery) w hooku i w CHECK zaproszeń.

-- Normalizacja: adres spoza ASCII albo z białymi znakami daje null (hook odrzuca). lower() przy kolacji UTF-8
-- zamienia m.in. znak Kelvina (U+212A) na 'k', więc dopasowanie mogłoby dotyczyć innego tekstu niż zapisany.
create function private.normalize_email(p_email text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select case when p_email ~ '^[\x21-\x7e]+$' then lower(p_email collate "C") end
$$;

comment on function private.normalize_email(text) is
  'E-mail w postaci kanonicznej (małe litery ASCII) albo null dla adresu spoza ASCII lub z białymi znakami (D-026).';

revoke execute on function private.normalize_email(text) from public, anon, authenticated;
grant execute on function private.normalize_email(text) to supabase_auth_admin;

-- Zaproszenia tylko w postaci kanonicznej: hook i Faza 3 dopasowują dokładnie ten sam tekst.
-- `is not distinct from`, a nie `=`: dla adresu spoza ASCII normalize_email daje null, `email = null` daje null,
-- a CHECK przepuszcza null (wykrył to test).
alter table public.invitations drop constraint invitations_email_check;
alter table public.invitations add constraint invitations_email_check
  check (email is not distinct from private.normalize_email(email) and email ~ '^[^@]+@[^@]+$');

-- Flaga rejestracji e-mailem. Jeden wiersz; brak wiersza = wyłączone. Schemat private nie jest wystawiony przez API,
-- a zmieniać flagę może tylko właściciel bazy (seed lokalnie, SQL). Supabase Auth tylko ją czyta.
create table private.auth_settings (
  id                 boolean primary key default true check (id),
  allow_email_signup boolean not null default false
);

comment on table private.auth_settings is
  'Ustawienia hooka rejestracji. allow_email_signup = true tylko lokalnie (supabase/seed.sql), nigdy w produkcji.';

insert into private.auth_settings default values;

alter table private.auth_settings enable row level security;
revoke all on table private.auth_settings from public, anon, authenticated, service_role;
grant select on table private.auth_settings to supabase_auth_admin;

create policy "auth hook reads settings"
  on private.auth_settings for select
  to supabase_auth_admin
  using (true);

-- Hook: provider, potem domena albo zaproszenie. Jedyna droga do zgody ('{}'); wszystko inne daje 403.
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
       v_provider = 'google'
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
  'Supabase Auth hook before_user_created: provider google (e-mail tylko przy fladze), domena z allowed_domains '
  'albo ważne zaproszenie, inaczej 403 (D-026).';
