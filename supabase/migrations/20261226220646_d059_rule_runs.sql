-- D-059: rejestr uruchomień reguł (etap 2, funkcja 10 polecenia) do panelu „Zdrowie danych”.
--
-- public.rule_runs: wyzwalacz (import | return | button | tessie | cron), początek i koniec, liczba ocenionych
-- i nowych alertów, stan ok/failed, krótki kod błędu (bez treści, bez danych osobowych). Zapis tylko przez
-- public.record_rule_run() z EXECUTE dla service_role (silnik reguł działa kluczem secret, jak record_alerts).
-- Czyta admin. Bez edycji i usuwania; to dziennik techniczny, więc bez wpisów w audit_log (nie zmienia danych).

create table public.rule_runs (
  id          uuid primary key default gen_random_uuid(),
  trigger     text not null check (trigger in ('import', 'return', 'button', 'tessie', 'cron')),
  started_at  timestamptz not null,
  finished_at timestamptz not null default now(),
  evaluated   integer not null default 0 check (evaluated >= 0),
  inserted    integer not null default 0 check (inserted >= 0),
  status      text not null check (status in ('ok', 'failed')),
  error_code  text check (error_code is null or error_code ~ '^[A-Za-z0-9_:-]{1,40}$'),
  check (started_at <= finished_at)
);
create index rule_runs_finished_idx on public.rule_runs (finished_at desc);
comment on table public.rule_runs is 'Uruchomienia silnika reguł (D-059). Zapis: public.record_rule_run() (service_role). Czyta admin.';

alter table public.rule_runs enable row level security;
revoke all on public.rule_runs from anon, authenticated, service_role;
grant select on public.rule_runs to authenticated;
create policy "admin reads rule runs" on public.rule_runs for select to authenticated
  using ((select private.is_active_member()) and (select private.has_role('admin')));
create trigger rule_runs_reject_truncate before truncate on public.rule_runs
  for each statement execute function private.audit_reject_change();

create function public.record_rule_run(
  p_trigger text, p_started_at timestamptz, p_evaluated integer, p_inserted integer, p_status text, p_error_code text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_trigger is null or p_trigger not in ('import', 'return', 'button', 'tessie', 'cron') then
    raise exception 'Nieznany wyzwalacz.' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('ok', 'failed') then
    raise exception 'Stan: ok albo failed.' using errcode = '22023';
  end if;
  if coalesce(p_evaluated, -1) < 0 or coalesce(p_inserted, -1) < 0 then
    raise exception 'Liczby nieujemne.' using errcode = '22023';
  end if;
  if p_error_code is not null and p_error_code !~ '^[A-Za-z0-9_:-]{1,40}$' then
    raise exception 'Kod błędu: najwyżej 40 znaków (litery, cyfry, _ - :).' using errcode = '22023';
  end if;
  insert into public.rule_runs (trigger, started_at, finished_at, evaluated, inserted, status, error_code)
  values (p_trigger, least(coalesce(p_started_at, now()), now()), now(), p_evaluated, p_inserted, p_status, p_error_code);
end;
$$;
revoke execute on function public.record_rule_run(text, timestamptz, integer, integer, text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_rule_run(text, timestamptz, integer, integer, text, text) to service_role;
