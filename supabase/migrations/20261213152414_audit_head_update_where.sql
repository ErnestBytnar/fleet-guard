-- Trigger audytu bez UPDATE bez WHERE (poprawka do 20261213151003_roles_invitations_audit).
--
-- PostgREST ładuje rozszerzenie safeupdate, które odrzuca UPDATE i DELETE bez WHERE ("UPDATE requires a WHERE
-- clause", 21000). Trigger działa w sesji PostgREST, więc każda audytowana zmiana przez API kończyła się błędem.
-- Wykrył to test API (tests/api/permissions.test.ts); pgTAP nie ładował safeupdate, teraz ładuje
-- (audit_log.test.sql, sekcja 7). Głowa łańcucha ma jeden wiersz (id = true), więc warunek nic nie zmienia
-- w logice. Uprawnienia funkcji bez zmian (CREATE OR REPLACE ich nie zmienia).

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
  if tg_op = 'UPDATE' and v_old = v_new then
    return null;
  end if;
  v_row_id := coalesce(v_new, v_old) ->> coalesce(tg_argv[0], 'id');

  select h.last_hash into v_prev from private.audit_chain_head h for update;
  v_hash := private.audit_hash(v_prev, v_at, v_actor, v_role, tg_table_name, tg_op, v_row_id, v_old, v_new);

  insert into public.audit_log (occurred_at, actor_id, actor_role, table_name, operation, row_id, old_data, new_data, prev_hash, hash)
  values (v_at, v_actor, v_role, tg_table_name, tg_op, v_row_id, v_old, v_new, v_prev, v_hash)
  returning id into v_id;

  update private.audit_chain_head set last_id = v_id, last_hash = v_hash where id;
  return null;
end;
$$;
