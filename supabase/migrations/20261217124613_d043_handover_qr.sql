-- D-043: wydanie auta przez kod QR (dodatkowa droga; samodzielny odbiór check_out bez zmian w zachowaniu).
--
-- 1. private.handover_tokens: jeden token na rezerwację, w bazie tylko skrót SHA-256 (wyciek tabeli nie daje
--    działającego kodu). Schemat private, RLS bez polityk i bez uprawnień ról API: dostęp tylko przez funkcje.
-- 2. private.check_out_core: logika wydania wyjęta z check_out bez zmian (okna, FG010–FG019, licznik, użycie,
--    status). Zużywa token rezerwacji, więc kod po samodzielnym odbiorze też jest „użyty”.
-- 3. /rpc:
--    - issue_handover_token(rezerwacja): osoba z rezerwacji (pracownik, admin), tylko w oknie odbioru; nowy token
--      zastępuje poprzedni; zwraca token (64 znaki hex, 256 bitów losowości) tylko w odpowiedzi;
--    - handover_preview(token): admin; stan (ready / used / expired / invalid) i osoba, auto, okres;
--    - check_out_by_token(token, licznik): admin; ta sama logika co check_out, w checked_out_by i w dzienniku admin.
--    Nowe kody: FG026 kod już użyty, FG027 kod nieważny.

-- =====================================================================================================================
-- 1. Tokeny
-- =====================================================================================================================

create table private.handover_tokens (
  reservation_id uuid primary key references public.reservations (id),
  token_hash     bytea not null unique check (octet_length(token_hash) = 32),
  issued_at      timestamptz not null default now(),
  issued_by      uuid not null references public.profiles (id),
  used_at        timestamptz,
  used_by        uuid references public.profiles (id)
);

comment on table private.handover_tokens is
  'Kody QR do wydania auta (D-043): skrót SHA-256 tokenu, jednorazowy. Dostęp tylko przez funkcje.';

alter table private.handover_tokens enable row level security;
revoke all on table private.handover_tokens from public, anon, authenticated, service_role;

create function private.handover_token_hash(p_token text)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select case when p_token ~ '^[0-9a-f]{64}$' then sha256(convert_to(p_token, 'UTF8')) end
$$;
revoke execute on function private.handover_token_hash(text) from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- 2. Wspólna logika wydania (treść z check_out, migracja D-041, bez zmian poza zużyciem tokenu)
-- =====================================================================================================================

-- Wołający sprawdza uprawnienia i blokuje wiersz rezerwacji (FOR UPDATE).
create function private.check_out_core(p_res public.reservations, p_odometer_km numeric)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind  public.vehicle_kind;
  v_usage uuid;
begin
  if p_res.status <> 'booked' then
    raise exception 'Ta rezerwacja nie czeka na wydanie.' using errcode = 'FG010';
  end if;
  -- D-041: rezerwacja zwolniona przez cancel_reservation (anulowana w oknie 30 min albo zakończona przed odbiorem).
  if p_res.released_at is not null then
    raise exception 'Ta rezerwacja została zwolniona; auta nie można z niej odebrać.' using errcode = 'FG019';
  end if;
  if now() < lower(p_res.period) - interval '15 minutes' then
    raise exception 'Auto można odebrać najwcześniej 15 minut przed początkiem rezerwacji.' using errcode = 'FG011';
  end if;
  if now() >= upper(p_res.period) then
    raise exception 'Ta rezerwacja już się skończyła.' using errcode = 'FG012';
  end if;

  select v.kind into v_kind from public.vehicles v where v.id = p_res.vehicle_id and v.is_active;
  if not found then
    raise exception 'Auto jest wyłączone z użytku.' using errcode = 'FG017';
  end if;
  if v_kind = 'ice' and p_odometer_km is null then
    raise exception 'Podaj stan licznika.' using errcode = 'FG013';
  end if;
  -- Komunikat bez osoby. Wyścig dwóch wydań rozstrzyga indeks reservations_one_in_use_per_vehicle.
  if exists (select 1 from public.reservations r where r.vehicle_id = p_res.vehicle_id and r.status = 'in_use') then
    raise exception 'Auto nie zostało jeszcze zwrócone po poprzedniej rezerwacji.' using errcode = 'FG014';
  end if;
  -- W2: przed początkiem własnego okresu auto może mieć jeszcze cudzą, nieodebraną rezerwację (booked). Wydana
  -- to FG014; zwrócona nie blokuje (auto wróciło, okres skrócony do zwrotu, najwyżej do minuty od początku).
  -- Zagnieżdżone IF: plpgsql nie gwarantuje skróconego AND, a zakres po początku byłby pusty-odwrócony (błąd).
  if now() < lower(p_res.period) then
    if exists (
         select 1 from public.reservations r
          where r.vehicle_id = p_res.vehicle_id and r.id <> p_res.id and r.status = 'booked'
            and r.period && tstzrange(now(), lower(p_res.period), '[)')) then
      raise exception 'Auto jest jeszcze zarezerwowane przed początkiem tej rezerwacji.' using errcode = 'FG018';
    end if;
  end if;

  insert into public.vehicle_usages (reservation_id, checked_out_at, checked_out_by)
  values (p_res.id, now(), (select auth.uid()))
  returning id into v_usage;

  if p_odometer_km is not null then
    insert into public.odometer_readings (vehicle_id, usage_id, read_at, km, source, recorded_by)
    values (p_res.vehicle_id, v_usage, now(), p_odometer_km, 'manual', (select auth.uid()));
  end if;

  update public.reservations set status = 'in_use' where id = p_res.id;

  -- D-043: wydanie (każdą drogą) zużywa kod QR tej rezerwacji.
  update private.handover_tokens set used_at = now(), used_by = (select auth.uid())
   where reservation_id = p_res.id and used_at is null;
  return v_usage;
end;
$$;
revoke execute on function private.check_out_core(public.reservations, numeric) from public, anon, authenticated, service_role;

-- check_out: uprawnienia i właściciel jak dotąd, reszta we wspólnej funkcji. Sygnatura i uprawnienia bez zmian.
create or replace function public.check_out(p_reservation_id uuid, p_odometer_km numeric default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservations%rowtype;
begin
  perform private.require_driver();
  perform private.check_odometer_input(p_odometer_km);

  -- Cudza rezerwacja wygląda jak nieistniejąca (bez potwierdzania, że istnieje).
  select * into v_res from public.reservations r
   where r.id = p_reservation_id and r.user_id = (select auth.uid())
   for update;
  if not found then
    raise exception 'Nie ma takiej rezerwacji.' using errcode = 'P0002';
  end if;
  return private.check_out_core(v_res, p_odometer_km);
end;
$$;

-- =====================================================================================================================
-- 3. Funkcje QR
-- =====================================================================================================================

create function public.issue_handover_token(p_reservation_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res   public.reservations%rowtype;
  v_token text;
begin
  perform private.require_driver();

  select * into v_res from public.reservations r
   where r.id = p_reservation_id and r.user_id = (select auth.uid())
   for update;
  if not found then
    raise exception 'Nie ma takiej rezerwacji.' using errcode = 'P0002';
  end if;
  -- Te same warunki okna co przy wydaniu: kod powstaje tylko wtedy, gdy auto da się wydać.
  if v_res.status <> 'booked' then
    raise exception 'Ta rezerwacja nie czeka na wydanie.' using errcode = 'FG010';
  end if;
  if v_res.released_at is not null then
    raise exception 'Ta rezerwacja została zwolniona; auta nie można z niej odebrać.' using errcode = 'FG019';
  end if;
  if now() < lower(v_res.period) - interval '15 minutes' then
    raise exception 'Auto można odebrać najwcześniej 15 minut przed początkiem rezerwacji.' using errcode = 'FG011';
  end if;
  if now() >= upper(v_res.period) then
    raise exception 'Ta rezerwacja już się skończyła.' using errcode = 'FG012';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into private.handover_tokens (reservation_id, token_hash, issued_at, issued_by)
  values (v_res.id, private.handover_token_hash(v_token), now(), (select auth.uid()))
  on conflict (reservation_id) do update
    set token_hash = excluded.token_hash, issued_at = excluded.issued_at, issued_by = excluded.issued_by,
        used_at = null, used_by = null;
  return v_token;
end;
$$;

-- Stan kodu dla ekranu wydania. invalid: zły, nieznany albo zastąpiony nowym (bez danych); used: auto już wydane
-- (tym kodem albo samodzielnie); expired: rezerwacja poza oknem odbioru, anulowana albo zwolniona.
create function public.handover_preview(p_token text)
returns table (
  status        text,
  reservation_id uuid,
  person        text,
  vehicle_name  text,
  vehicle_plate text,
  vehicle_kind  public.vehicle_kind,
  period        tstzrange
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tok private.handover_tokens%rowtype;
  v_res public.reservations%rowtype;
  v_status text;
begin
  perform private.require_admin();

  select * into v_tok from private.handover_tokens t where t.token_hash = private.handover_token_hash(p_token);
  if not found then
    return query select 'invalid'::text, null::uuid, null::text, null::text, null::text, null::public.vehicle_kind, null::tstzrange;
    return;
  end if;
  select * into v_res from public.reservations r where r.id = v_tok.reservation_id;

  v_status := case
    when v_tok.used_at is not null or v_res.status in ('in_use', 'returned') then 'used'
    when v_res.status <> 'booked' or v_res.released_at is not null
      or now() < lower(v_res.period) - interval '15 minutes' or now() >= upper(v_res.period) then 'expired'
    else 'ready'
  end;

  return query
  select v_status, v_res.id, coalesce(nullif(btrim(p.display_name), ''), p.email), v.name, v.plate, v.kind, v_res.period
    from public.vehicles v, public.profiles p
   where v.id = v_res.vehicle_id and p.id = v_res.user_id;
end;
$$;

create function public.check_out_by_token(p_token text, p_odometer_km numeric default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reservation uuid;
  v_res         public.reservations%rowtype;
  v_used_at     timestamptz;
begin
  perform private.require_admin();
  perform private.check_odometer_input(p_odometer_km);

  select t.reservation_id into v_reservation from private.handover_tokens t
   where t.token_hash = private.handover_token_hash(p_token);
  if not found then
    raise exception 'Kod jest nieważny.' using errcode = 'FG027';
  end if;

  -- Blokady w tej samej kolejności co check_out (rezerwacja, potem token w check_out_core): bez zakleszczeń.
  select * into v_res from public.reservations r where r.id = v_reservation for update;
  select t.used_at into v_used_at from private.handover_tokens t
   where t.reservation_id = v_reservation and t.token_hash = private.handover_token_hash(p_token)
   for update;
  if not found then
    raise exception 'Kod jest nieważny.' using errcode = 'FG027';  -- w międzyczasie zastąpiony nowym
  end if;
  if v_used_at is not null or v_res.status in ('in_use', 'returned') then
    raise exception 'Kod już użyty.' using errcode = 'FG026';
  end if;

  return private.check_out_core(v_res, p_odometer_km);
end;
$$;

revoke execute on function public.issue_handover_token(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.handover_preview(text) from public, anon, authenticated, service_role;
revoke execute on function public.check_out_by_token(text, numeric) from public, anon, authenticated, service_role;
grant execute on function public.issue_handover_token(uuid) to authenticated;
grant execute on function public.handover_preview(text) to authenticated;
grant execute on function public.check_out_by_token(text, numeric) to authenticated;
