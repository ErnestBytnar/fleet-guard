-- D-046: wzmocnienie wydania auta przez kod QR (przegląd bezpieczeństwa D-042–D-045).
--
-- 1. S-3: kod ważny 15 minut od pokazania (issued_at), a nie do końca rezerwacji (do 14 dni). Link z kodem zostaje
--    w historii telefonu admina i w logach serwera; „Nowy kod” w „Moje” już istnieje. Nowy kod FG028.
-- 2. S-2: wydanie po kodzie tylko osobie, która nadal może jeździć: aktywne konto i rola pracownik albo admin.
--    Zwykłe check_out sprawdza to przez require_driver wołającego; przy kodzie wołającym jest admin. Podgląd
--    pokazuje stan „blocked”. Nowy kod FG029.
-- 3. S-8: pokazanie i użycie kodu w dzienniku zmian, bez skrótu tokenu. audit_row_change dostaje opcjonalny drugi
--    argument: nazwę kolumny pomijanej w dzienniku (dotychczasowe triggery mają jeden argument, bez zmian).

-- =====================================================================================================================
-- 1. Dziennik: opcjonalnie pomijana kolumna (treść z migracji audit_head_update_where poza dwiema liniami)
-- =====================================================================================================================

create or replace function private.audit_row_change()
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
  v_row_id := coalesce(v_new, v_old) ->> coalesce(tg_argv[0], 'id');
  -- D-046: kolumna, której nie zapisujemy w dzienniku (np. skrót tokenu QR).
  if tg_nargs > 1 then
    v_old := v_old - tg_argv[1];
    v_new := v_new - tg_argv[1];
  end if;
  if tg_op = 'UPDATE' and v_old = v_new then
    return null;
  end if;

  select h.last_hash into v_prev from private.audit_chain_head h for update;
  v_hash := private.audit_hash(v_prev, v_at, v_actor, v_role, tg_table_name, tg_op, v_row_id, v_old, v_new);

  insert into public.audit_log (occurred_at, actor_id, actor_role, table_name, operation, row_id, old_data, new_data, prev_hash, hash)
  values (v_at, v_actor, v_role, tg_table_name, tg_op, v_row_id, v_old, v_new, v_prev, v_hash)
  returning id into v_id;

  update private.audit_chain_head set last_id = v_id, last_hash = v_hash where id;
  return null;
end;
$$;

create trigger handover_tokens_audit after insert or update or delete on private.handover_tokens
  for each row execute function private.audit_row_change('reservation_id', 'token_hash');

-- =====================================================================================================================
-- 2. Właściciel rezerwacji nadal może jeździć
-- =====================================================================================================================

create function private.can_drive(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p join public.user_roles ur on ur.user_id = p.id
     where p.id = p_user_id and p.is_active and ur.role in ('employee', 'admin'))
$$;
revoke execute on function private.can_drive(uuid) from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- 3. Podgląd i wydanie po kodzie
-- =====================================================================================================================

create or replace function public.handover_preview(p_token text)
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
      or now() < lower(v_res.period) - interval '15 minutes' or now() >= upper(v_res.period)
      or v_tok.issued_at < now() - interval '15 minutes' then 'expired'
    when not private.can_drive(v_res.user_id) then 'blocked'
    else 'ready'
  end;

  return query
  select v_status, v_res.id, coalesce(nullif(btrim(p.display_name), ''), p.email), v.name, v.plate, v.kind, v_res.period
    from public.vehicles v, public.profiles p
   where v.id = v_res.vehicle_id and p.id = v_res.user_id;
end;
$$;

create or replace function public.check_out_by_token(p_token text, p_odometer_km numeric default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reservation uuid;
  v_res         public.reservations%rowtype;
  v_used_at     timestamptz;
  v_issued_at   timestamptz;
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
  select t.used_at, t.issued_at into v_used_at, v_issued_at from private.handover_tokens t
   where t.reservation_id = v_reservation and t.token_hash = private.handover_token_hash(p_token)
   for update;
  if not found then
    raise exception 'Kod jest nieważny.' using errcode = 'FG027';  -- w międzyczasie zastąpiony nowym
  end if;
  if v_used_at is not null or v_res.status in ('in_use', 'returned') then
    raise exception 'Kod już użyty.' using errcode = 'FG026';
  end if;
  if v_issued_at < now() - interval '15 minutes' then
    raise exception 'Kod wygasł.' using errcode = 'FG028';
  end if;
  if not private.can_drive(v_res.user_id) then
    raise exception 'Osoba z rezerwacji nie może odebrać auta.' using errcode = 'FG029';
  end if;

  return private.check_out_core(v_res, p_odometer_km);
end;
$$;
