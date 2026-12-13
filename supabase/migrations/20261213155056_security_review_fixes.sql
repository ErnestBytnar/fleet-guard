-- Poprawki z przeglądu bezpieczeństwa F3 (D-030): W1, W2, D5, D8. D4 to zmiana meta-testu, bez migracji.
--
-- W1 (Z-06): pracownik przesuwał swoją przyszłą rezerwację w przeszłość (WITH CHECK nie ograniczał nowego okresu),
--     a created_at zostawał stary, więc rezerwacja „przykrywała” wcześniejszy przejazd. Teraz:
--     - nowy okres pracownika musi zaczynać się w przyszłości (tolerancja [Z] dojdzie w F4, D-020);
--     - period_set_at = chwila ostatniego ustawienia okresu (trigger, klient go nie ustawi). Reguły i przypisanie
--       zdarzeń do rezerwacji (F5–F7) porównują zdarzenie z period_set_at, a nie z created_at; to zamyka tę drogę
--       także dla korekt admina.
-- W2: przyjęcie konta (profil i rola) ufało każdemu wstawieniu do auth.users. Konto utworzone z pominięciem hooka
--     (hook wyłączony w panelu, Auth Admin API z kluczem secret) przejmowało zaproszenie z rolą. Trigger woła teraz
--     tę samą funkcję co hook (jedno źródło prawdy) na danych wstawianego konta.
-- D5: rezerwacja wyłączonego auta była możliwa (i niewidoczna w zajętości).
-- D8: TRUNCATE nie uruchamia triggerów wierszowych, więc omijał dziennik; blokada na tabelach audytowanych.

-- =====================================================================================================================
-- W1
-- =====================================================================================================================

alter table public.reservations add column period_set_at timestamptz;
update public.reservations set period_set_at = created_at;
alter table public.reservations alter column period_set_at set not null;

comment on column public.reservations.period_set_at is
  'Chwila ostatniego ustawienia okresu (trigger). Rezerwacja pokrywa zdarzenie tylko, gdy period_set_at <= zdarzenie '
  '(+ tolerancja); created_at nie wystarcza, bo okres można zmienić (Z-06, przegląd F3 W1).';

create function private.reservations_period_set_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.period_set_at := new.created_at;
  elsif new.period is distinct from old.period then
    new.period_set_at := now();
  end if;
  return new;
end;
$$;

create trigger reservations_period_set_at
  before insert or update on public.reservations
  for each row execute function private.reservations_period_set_at();

drop policy "employee updates own future reservations" on public.reservations;
create policy "employee updates own future reservations" on public.reservations for update to authenticated
  using ((select private.is_active_member()) and (select private.has_role('employee'))
         and user_id = (select auth.uid()) and status = 'booked' and lower(period) > now())
  with check ((select private.is_active_member()) and (select private.has_role('employee'))
              and user_id = (select auth.uid()) and status in ('booked', 'cancelled') and lower(period) > now());

-- =====================================================================================================================
-- D5
-- =====================================================================================================================

drop policy "employee books for self" on public.reservations;
create policy "employee books for self" on public.reservations for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('employee'))
              and user_id = (select auth.uid())
              and exists (select 1 from public.vehicles v where v.id = vehicle_id and v.is_active));

drop policy "admin books for active member" on public.reservations;
create policy "admin books for active member" on public.reservations for insert to authenticated
  with check ((select private.is_active_member()) and (select private.has_role('admin'))
              and exists (select 1 from public.profiles p where p.id = user_id and p.is_active)
              and exists (select 1 from public.vehicles v where v.id = vehicle_id and v.is_active));

-- =====================================================================================================================
-- W2
-- =====================================================================================================================

-- Konto, które hook by odrzucił, nie dostaje profilu ani roli. Kopia danych z kont sprzed F3 (backfill
-- w 20261213151003) celowo nie przechodzi tej kontroli: tamte konta przepuścił hook w chwili rejestracji,
-- a zaproszenie startowe mogło już wygasnąć.
create or replace function private.on_auth_user_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.hook_before_user_created(jsonb_build_object('user', jsonb_build_object(
       'email', new.email,
       'app_metadata', new.raw_app_meta_data,
       'user_metadata', new.raw_user_meta_data
     ))) ? 'error' then
    return null;
  end if;
  perform private.provision_member(new.id, new.email, new.raw_user_meta_data ->> 'full_name', now());
  return null;
end;
$$;

-- =====================================================================================================================
-- D8
-- =====================================================================================================================

create trigger allowed_domains_reject_truncate before truncate on public.allowed_domains
  for each statement execute function private.audit_reject_change();
create trigger invitations_reject_truncate before truncate on public.invitations
  for each statement execute function private.audit_reject_change();
create trigger profiles_reject_truncate before truncate on public.profiles
  for each statement execute function private.audit_reject_change();
create trigger user_roles_reject_truncate before truncate on public.user_roles
  for each statement execute function private.audit_reject_change();
create trigger vehicles_reject_truncate before truncate on public.vehicles
  for each statement execute function private.audit_reject_change();
create trigger fuel_cards_reject_truncate before truncate on public.fuel_cards
  for each statement execute function private.audit_reject_change();
create trigger reservations_reject_truncate before truncate on public.reservations
  for each statement execute function private.audit_reject_change();
create trigger vehicle_usages_reject_truncate before truncate on public.vehicle_usages
  for each statement execute function private.audit_reject_change();
create trigger odometer_readings_reject_truncate before truncate on public.odometer_readings
  for each statement execute function private.audit_reject_change();
create trigger alerts_reject_truncate before truncate on public.alerts
  for each statement execute function private.audit_reject_change();
create trigger alert_people_reject_truncate before truncate on public.alert_people
  for each statement execute function private.audit_reject_change();
