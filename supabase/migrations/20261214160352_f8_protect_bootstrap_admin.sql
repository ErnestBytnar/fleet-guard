-- F8, przegląd bezpieczeństwa (ustalenie 1, Z-18): ochrona konta startowego.
-- Konto, które przyjęło zaproszenie startowe (invitations.bootstrap, used_by = konto), to konto właściciela floty.
-- Dotąd każdy admin mógł mu odebrać rolę albo je wyłączyć (zostawał „inny aktywny admin”), np. z konta admina
-- udostępnionego do testów; przywrócenie wymagało SQL na produkcji. Teraz admin_set_role i admin_set_active
-- odrzucają je jako cel (42501). Zmienić je może tylko właściciel bazy (SQL Editor; trafia do dziennika).
-- Treść obu funkcji jak w 20261213151003_roles_invitations_audit.sql, z dodaną kontrolą; uprawnienia bez zmian
-- (create or replace zachowuje GRANT/REVOKE).

create or replace function public.admin_set_role(p_user_id uuid, p_role public.app_role)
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
  if exists (select 1 from public.invitations i where i.bootstrap and i.used_by = p_user_id) then
    raise exception 'Konto startowe zmienia tylko właściciel bazy.' using errcode = '42501';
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

create or replace function public.admin_set_active(p_user_id uuid, p_active boolean)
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
  if exists (select 1 from public.invitations i where i.bootstrap and i.used_by = p_user_id) then
    raise exception 'Konto startowe zmienia tylko właściciel bazy.' using errcode = '42501';
  end if;
  if not p_active and not exists (
       select 1 from public.user_roles r join public.profiles p on p.id = r.user_id
       where r.role = 'admin' and p.is_active and r.user_id <> p_user_id) then
    raise exception 'Firma musi mieć aktywnego administratora.' using errcode = '42501';
  end if;

  update public.profiles set is_active = p_active where id = p_user_id and is_active is distinct from p_active;
end;
$$;
