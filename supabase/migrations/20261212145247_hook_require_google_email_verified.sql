-- Hook rejestracji: Google tylko z adresem potwierdzonym przez Google (D-028, zamyka D-026 B).
--
-- Payload sprawdzony na prawdziwym logowaniu (D-027): dla Google user.user_metadata.email_verified = true (boolean),
-- a user.email_confirmed_at w chwili działania hooka jest jeszcze puste, więc na nim nie można się oprzeć.
-- Bez tego warunku konto Google z niepotwierdzonym adresem w dozwolonej domenie albo pasującym do zaproszenia
-- dostałoby dostęp. Wymagamy dokładnie jsonb true: tekst "true", 1, null i brak pola dają odmowę.
-- Ścieżka e-mailowa (tylko przy fladze allow_email_signup, lokalnie) bez zmian: jej payload nie ma tego pola.
--
-- Uprawnienia funkcji zostają (CREATE OR REPLACE ich nie zmienia): EXECUTE tylko dla supabase_auth_admin.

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
  'Supabase Auth hook before_user_created: provider google z user_metadata.email_verified = true (e-mail tylko przy '
  'fladze), domena z allowed_domains albo ważne zaproszenie, inaczej 403 (D-026, D-028).';
