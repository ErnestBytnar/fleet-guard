-- D-056: „Moje dane” (etap 2, funkcja 6). Kopia danych osoby (RODO art. 15) w formacie do przeniesienia (art. 20).
--
-- public.export_my_data(format): dane auth.uid() (bez parametru osoby, więc nie da się poprosić o cudze):
--   profil, rola, rezerwacje, wydania i zwroty, odczyty licznika przy moich wydaniach albo wpisane przeze mnie,
--   transakcje kartą, przejazdy i ładowania przypisane do moich rezerwacji, cele dodane przeze mnie, alerty,
--   w których jestem osobą powiązaną (reguła, auto, okres, stan, podstawa; bez opisu i dowodów, bo zawierają dane
--   innych osób), moje wyjaśnienia i historia moich eksportów. Inne osoby jako „ja” / „inna osoba”, bez
--   identyfikatorów i nazw.
--   Limit: 3 eksporty na godzinę na osobę (FG034), blokada doradcza na osobę (równoległe wywołania czekają).
-- public.data_exports: rejestr eksportów (kto, kiedy, format); dziennik zmian. Osoba widzi swoje, admin wszystkie.
-- public.my_data_summary(): liczby do ekranu, bez zapisu i bez limitu.

create table public.data_exports (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id),
  format     text not null check (format in ('json', 'csv')),
  created_at timestamptz not null default now()
);
create index data_exports_user_idx on public.data_exports (user_id, created_at desc);
comment on table public.data_exports is 'Eksporty „Moje dane” (D-056): kto, kiedy, format. Wpisuje tylko public.export_my_data().';

alter table public.data_exports enable row level security;
revoke all on public.data_exports from anon, authenticated, service_role;
grant select on public.data_exports to authenticated;
create policy "own exports and admin read" on public.data_exports for select to authenticated
  using ((select private.is_active_member()) and (user_id = (select auth.uid()) or (select private.has_role('admin'))));

create trigger data_exports_audit after insert or update or delete on public.data_exports
  for each row execute function private.audit_row_change('id');
create trigger data_exports_reject_truncate before truncate on public.data_exports
  for each statement execute function private.audit_reject_change();

-- „ja” albo „inna osoba”; null zostaje null.
create function private.who(p_user uuid, p_me uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_user is null then null when p_user = p_me then 'ja' else 'inna osoba' end
$$;
revoke execute on function private.who(uuid, uuid) from public, anon, authenticated, service_role;

create function private.my_data(p_me uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with my_res as (select r.* from public.reservations r where r.user_id = p_me),
       my_use as (select u.* from public.vehicle_usages u where u.reservation_id in (select id from my_res))
  select jsonb_build_object(
    'generated_at', now(),
    'profile', (select jsonb_build_object('id', p.id, 'email', p.email, 'display_name', p.display_name, 'is_active', p.is_active, 'created_at', p.created_at)
                  from public.profiles p where p.id = p_me),
    'role', (select ur.role::text from public.user_roles ur where ur.user_id = p_me),
    'role_granted_at', (select ur.granted_at from public.user_roles ur where ur.user_id = p_me),
    'reservations', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'vehicle', v.name || ' ' || v.plate, 'start', lower(r.period), 'end', upper(r.period), 'purpose', r.purpose,
        'status', r.status::text, 'created_at', r.created_at, 'created_by', private.who(r.created_by, p_me),
        'released_at', r.released_at, 'correction_reason', r.correction_reason, 'corrected_at', r.corrected_at,
        'corrected_by', private.who(r.corrected_by, p_me)) order by lower(r.period))
      from my_res r join public.vehicles v on v.id = r.vehicle_id), '[]'),
    'usages', coalesce((select jsonb_agg(jsonb_build_object(
        'id', u.id, 'reservation_id', u.reservation_id, 'checked_out_at', u.checked_out_at, 'checked_out_by', private.who(u.checked_out_by, p_me),
        'checked_in_at', u.checked_in_at, 'checked_in_by', private.who(u.checked_in_by, p_me), 'admin_check_in_reason', u.admin_check_in_reason)
        order by u.checked_out_at) from my_use u), '[]'),
    'odometer_readings', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'vehicle', v.name || ' ' || v.plate,
        'usage_id', case when o.usage_id in (select id from my_use) then o.usage_id end, 'read_at', o.read_at, 'km', o.km, 'source', o.source::text,
        'recorded_by', private.who(o.recorded_by, p_me), 'voided_at', o.voided_at, 'voided_reason', o.voided_reason,
        'voided_by', private.who(o.voided_by, p_me)) order by o.read_at)
      from public.odometer_readings o join public.vehicles v on v.id = o.vehicle_id
      where o.usage_id in (select id from my_use) or o.recorded_by = p_me), '[]'),
    'fuel_transactions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'reservation_id', t.reservation_id, 'vehicle', v.name || ' ' || v.plate, 'occurred_at', t.occurred_at, 'station', t.station,
        'liters', t.liters, 'amount_pln', t.amount_pln, 'card_last4', t.card_last4) order by t.occurred_at)
      from public.fuel_transactions t join public.vehicles v on v.id = t.vehicle_id where t.reservation_id in (select id from my_res)), '[]'),
    'tesla_drives', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'reservation_id', d.reservation_id, 'started_at', d.started_at, 'ended_at', d.ended_at, 'distance_km', d.distance_km,
        'odometer_start_km', d.odometer_start_km, 'odometer_end_km', d.odometer_end_km) order by d.started_at)
      from public.tesla_drives d where d.reservation_id in (select id from my_res)), '[]'),
    'tesla_charges', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'reservation_id', c.reservation_id, 'started_at', c.started_at, 'ended_at', c.ended_at, 'energy_kwh', c.energy_kwh,
        'cost_pln', c.cost_pln, 'charger_type', c.charger_type::text) order by c.started_at)
      from public.tesla_charges c where c.reservation_id in (select id from my_res)), '[]'),
    'purposes_added', coalesce((select jsonb_agg(jsonb_build_object('name', rp.name, 'created_at', rp.created_at, 'hidden', rp.hidden_at is not null)
        order by rp.created_at) from public.reservation_purposes rp where rp.created_by = p_me), '[]'),
    'alerts', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'rule_code', a.rule_code, 'vehicle', v.name || ' ' || v.plate, 'start', lower(a.period), 'end', upper(a.period),
        'status', a.status::text, 'created_at', a.created_at, 'basis', ap.basis) order by a.created_at)
      from public.alert_people ap join public.alerts a on a.id = ap.alert_id join public.vehicles v on v.id = a.vehicle_id
      where ap.user_id = p_me), '[]'),
    'alert_explanations', coalesce((select jsonb_agg(jsonb_build_object(
        'alert_id', e.alert_id, 'body', e.body, 'created_at', e.created_at, 'updated_at', e.updated_at, 'seen', e.seen_at is not null)
        order by e.created_at) from public.alert_explanations e where e.user_id = p_me), '[]'),
    'data_exports', coalesce((select jsonb_agg(jsonb_build_object('format', x.format, 'created_at', x.created_at) order by x.created_at)
      from public.data_exports x where x.user_id = p_me), '[]')
  )
$$;
revoke execute on function private.my_data(uuid) from public, anon, authenticated, service_role;

create function public.export_my_data(p_format text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null or not private.is_active_member() then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
  if p_format is null or p_format not in ('json', 'csv') then
    raise exception 'Format: json albo csv.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('data-export:' || v_me::text, 0));
  if (select count(*) from public.data_exports x where x.user_id = v_me and x.created_at > now() - interval '1 hour') >= 3 then
    raise exception 'Limit eksportów: 3 na godzinę.' using errcode = 'FG034';
  end if;
  insert into public.data_exports (user_id, format) values (v_me, p_format);
  return private.my_data(v_me);
end;
$$;
revoke execute on function public.export_my_data(text) from public, anon, authenticated, service_role;
grant execute on function public.export_my_data(text) to authenticated;

create function public.my_data_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_data jsonb;
begin
  if v_me is null or not private.is_active_member() then
    raise exception 'Brak uprawnień.' using errcode = '42501';
  end if;
  v_data := private.my_data(v_me);
  return jsonb_build_object(
    'reservations', jsonb_array_length(v_data -> 'reservations'),
    'usages', jsonb_array_length(v_data -> 'usages'),
    'odometer_readings', jsonb_array_length(v_data -> 'odometer_readings'),
    'fuel_transactions', jsonb_array_length(v_data -> 'fuel_transactions'),
    'tesla_drives', jsonb_array_length(v_data -> 'tesla_drives'),
    'tesla_charges', jsonb_array_length(v_data -> 'tesla_charges'),
    'purposes_added', jsonb_array_length(v_data -> 'purposes_added'),
    'alerts', jsonb_array_length(v_data -> 'alerts'),
    'alert_explanations', jsonb_array_length(v_data -> 'alert_explanations'),
    'exports_last_hour', (select count(*) from public.data_exports x where x.user_id = v_me and x.created_at > now() - interval '1 hour'),
    'last_export_at', (select max(x.created_at) from public.data_exports x where x.user_id = v_me)
  );
end;
$$;
revoke execute on function public.my_data_summary() from public, anon, authenticated, service_role;
grant execute on function public.my_data_summary() to authenticated;
