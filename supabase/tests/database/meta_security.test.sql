-- Meta-testy konfiguracji bezpieczeństwa (Z-19, D-017, D-026 D3 wariant C).
-- Nie testują konkretnej tabeli, tylko niezmienniki całego schematu. Nowa tabela, funkcja albo widok, który je
-- łamie, wywraca ten plik bez pisania nowego testu:
--   1. każda tabela w public i private ma RLS; każda tabela w public ma co najmniej jedną politykę;
--   2. anon nie ma żadnych uprawnień do tabel, widoków i sekwencji w public i private (aplikacja nie ma dostępu
--      anonimowego); PUBLIC też nie;
--   3. widoki w public mają security_invoker; brak widoków zmaterializowanych w public (omijają RLS);
--   4. funkcje w public i private: PUBLIC i anon nie wykonują żadnej; authenticated i service_role tylko
--      z listy dozwolonych; każda ma SET search_path = '';
--   5. polityki dla authenticated sprawdzają private.is_active_member() i nie czytają user_metadata (Z-01);
--      żadna polityka nie dotyczy roli PUBLIC ani anon;
--   6. brak tabel w publikacji Realtime i publicznych bucketów Storage.
--
-- Uruchamiaj przez `pnpm test:db`.
begin;

create extension if not exists pgtap with schema extensions;

select plan(16);

-- Lista dozwolonych funkcji wołalnych przez zalogowanego użytkownika (D-017). Nowa funkcja w public wołana przez
-- /rpc trafia tutaj razem z testem, że rola bez uprawnień dostaje błąd. Funkcje w private na tej liście nie są
-- wołalne przez API (schemat nie jest wystawiony), ale polityki RLS wywołują je w imieniu użytkownika.
-- Kolumna grantee: która rola może wykonywać funkcję. Klucz secret (service_role) wykonuje WYŁĄCZNIE record_alerts
-- i record_tessie_sync: alerty zapisuje serwer po uruchomieniu reguł, a dane Tesli serwer po synchronizacji z Tessie,
-- nigdy sesja użytkownika (F6, F7, Z-07; przegląd F5–F6, D-4).
create temp table allowed_functions (signature text, grantee text, primary key (signature, grantee));
insert into allowed_functions (signature, grantee)
select s, r from (values
  -- public: /rpc
  ('public.admin_amend_reservation(uuid,tstzrange,boolean,text)'),
  ('public.admin_change_upcoming_reservation(uuid,uuid,tstzrange,boolean,text)'),
  ('public.save_rule_version(text,jsonb,text)'),
  ('public.my_alerts()'),
  ('public.set_retention(boolean,integer,text)'),
  ('public.retention_preview()'),
  ('public.export_my_data(text)'),
  ('public.my_data_summary()'),
  ('public.mark_alert_explanations_seen(uuid)'),
  ('public.close_alert(uuid,text,boolean)'),
  ('public.mark_alert_explanations_seen(uuid,timestamp with time zone)'),
  ('public.close_alert(uuid,text,boolean,timestamp with time zone)'),
  ('public.admin_check_in(uuid,numeric,text)'),
  ('public.admin_invite(text,public.app_role,integer)'),
  ('public.admin_revoke_invitation(uuid)'),
  ('public.admin_set_active(uuid,boolean)'),
  ('public.admin_set_role(uuid,public.app_role)'),
  ('public.cancel_reservation(uuid)'),
  ('public.check_in(uuid,numeric)'),
  ('public.check_out(uuid,numeric)'),
  ('public.check_out_by_token(text,numeric)'),
  ('public.close_alert(uuid,text)'),
  ('public.handover_preview(text)'),
  ('public.import_fuel_transactions(text,text,jsonb,jsonb)'),
  ('public.issue_handover_token(uuid)'),
  ('public.vehicle_availability(timestamp with time zone,timestamp with time zone)'),
  ('public.verify_audit_chain()'),
  ('public.void_odometer_reading(uuid,text)'),
  -- private: wywoływane przez polityki RLS
  ('private.has_role(public.app_role)'),
  ('private.can_explain(uuid)'),
  ('private.case_is_open(uuid)'),
  ('private.is_active_member()')
) v(s) cross join (values ('authenticated')) g(r);
insert into allowed_functions values
  ('public.record_alerts(jsonb)', 'service_role'),
  ('public.record_tessie_sync(jsonb)', 'service_role'),
  ('public.record_rule_run(text,timestamp with time zone,integer,integer,text,text)', 'service_role'),
  ('public.run_retention()', 'service_role'),
  ('public.complete_case_export(uuid,uuid,text,integer)', 'service_role');

-- Funkcje w schematach aplikacji, bez funkcji należących do rozszerzeń. Sygnatura przy pustym search_path,
-- więc zawsze z nazwami schematów (niezależnie od ustawień sesji testu).
create function pg_temp.signature(p_oid oid) returns text language sql stable set search_path = '' as $$
  select p_oid::pg_catalog.regprocedure::text
$$;

create temp view app_functions as
  select p.oid, n.nspname as schema, p.prosecdef, p.proconfig, pg_temp.signature(p.oid) as signature
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');

-- Tabele, widoki i sekwencje w schematach aplikacji.
create temp view app_relations as
  select c.oid, n.nspname as schema, c.relname, c.relkind, c.relrowsecurity, c.reloptions
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private')
    and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e');

grant select on allowed_functions, app_functions, app_relations to authenticated, anon;

-- 1. RLS.
select is(
  (select array_agg(schema || '.' || relname order by 1) from app_relations
    where relkind in ('r', 'p') and not relrowsecurity),
  null, 'każda tabela w public i private ma włączone RLS'
);
select is(
  (select array_agg(relname order by 1) from app_relations r
    where schema = 'public' and relkind in ('r', 'p')
      and not exists (select 1 from pg_policy p where p.polrelid = r.oid)),
  null, 'każda tabela w public ma co najmniej jedną politykę'
);

-- 2. Uprawnienia do relacji.
select is(
  (select array_agg(schema || '.' || relname order by 1) from app_relations
    where relkind <> 'S'
      and (has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
           -- uprawnienia do pojedynczych kolumn has_table_privilege pomija (przegląd F3, D4)
           or has_any_column_privilege('anon', oid, 'SELECT, INSERT, UPDATE, REFERENCES'))),
  null, 'anon nie ma uprawnień do żadnej tabeli, widoku ani kolumny'
);
select is(
  (select array_agg(schema || '.' || relname order by 1) from app_relations
    -- CASE: planista może policzyć warunek przed filtrem relkind, a funkcja rzuca błąd dla nie-sekwencji.
    where case when relkind = 'S' then has_sequence_privilege('anon', oid, 'USAGE, SELECT, UPDATE') else false end),
  null, 'anon nie ma uprawnień do żadnej sekwencji'
);
select is(
  (select array_agg(schema || '.' || relname order by 1) from app_relations
    where relkind <> 'S'
      and (has_table_privilege('public', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
           or has_any_column_privilege('public', oid, 'SELECT, INSERT, UPDATE, REFERENCES'))),
  null, 'PUBLIC nie ma uprawnień do żadnej tabeli, widoku ani kolumny'
);

-- 3. Widoki.
select is(
  (select array_agg(relname order by 1) from app_relations
    where schema = 'public' and relkind = 'v'
      and not exists (select 1 from unnest(coalesce(reloptions, '{}')) o
                      where o ~* '^security_invoker=(true|on|yes|1)$')),
  null, 'każdy widok w public ma security_invoker'
);
select is(
  (select array_agg(relname order by 1) from app_relations where schema = 'public' and relkind = 'm'),
  null, 'brak widoków zmaterializowanych w public (nie podlegają RLS)'
);

-- 4. Funkcje.
select is(
  (select array_agg(signature order by 1) from app_functions
    where has_function_privilege('public', oid, 'EXECUTE') or has_function_privilege('anon', oid, 'EXECUTE')),
  null, 'PUBLIC i anon nie wykonują żadnej funkcji w public ani private'
);
select is(
  (select array_agg(signature order by 1) from app_functions
    where has_function_privilege('authenticated', oid, 'EXECUTE')
      and signature not in (select signature from allowed_functions where grantee = 'authenticated')),
  null, 'authenticated wykonuje tylko funkcje z listy dozwolonych'
);
select is(
  (select array_agg(signature order by 1) from app_functions
    where has_function_privilege('service_role', oid, 'EXECUTE')
      and signature not in (select signature from allowed_functions where grantee = 'service_role')),
  null, 'service_role (klucz secret) wykonuje tylko funkcje z listy dozwolonych'
);
select is(
  (select array_agg(signature order by 1) from app_functions
    where not coalesce(proconfig @> array['search_path=""'], false)),
  null, 'każda funkcja w public i private ma SET search_path = '''''
);

-- Klucz secret (F6): czyta tylko kolumny potrzebne regułom (bez celu rezerwacji, podpisu z paragonu, autorów wpisów poza
-- autorem rezerwacji, D-036,
-- i profili), aktywne progi reguł (D-051) i niczego nie zapisuje wprost. Nowy GRANT dla service_role wywraca ten test (przegląd F5–F6, D-4).
select is(
  (select string_agg(r.relname || '.' || a.attname, ',' order by r.relname, a.attname)
     from app_relations r join pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
    where r.relkind in ('r', 'p', 'v') and has_column_privilege('service_role', r.oid, a.attnum, 'SELECT')),
  'alerts.dedupe_key,alerts.status,fuel_cards.is_active,fuel_cards.last4,fuel_cards.vehicle_id,'
  'fuel_transactions.amount_pln,fuel_transactions.card_last4,fuel_transactions.id,fuel_transactions.liters,'
  'fuel_transactions.occurred_at,fuel_transactions.station,fuel_transactions.vehicle_id,'
  'odometer_readings.id,odometer_readings.km,odometer_readings.read_at,odometer_readings.source,'
  'odometer_readings.usage_id,odometer_readings.vehicle_id,odometer_readings.voided_at,'
  'reservations.created_by,reservations.id,reservations.period,reservations.period_set_at,reservations.status,reservations.user_id,'
  'reservations.vehicle_id,rule_versions.params,rule_versions.rule_code,rule_versions.version,'
  'tesla_charges.charger_type,tesla_charges.cost_pln,tesla_charges.ended_at,'
  'tesla_charges.energy_kwh,tesla_charges.id,tesla_charges.started_at,tesla_charges.vehicle_id,'
  'tesla_drives.distance_km,tesla_drives.ended_at,tesla_drives.id,tesla_drives.odometer_end_km,'
  'tesla_drives.odometer_start_km,tesla_drives.started_at,tesla_drives.vehicle_id,'
  'vehicle_usages.checked_in_at,vehicle_usages.checked_in_by,vehicle_usages.checked_out_at,vehicle_usages.id,'
  'vehicle_usages.reservation_id,'
  'vehicles.fuel_norm_l_100km,vehicles.id,vehicles.is_active,vehicles.kind,vehicles.name,vehicles.plate,'
  'vehicles.tank_capacity_l',
  'service_role czyta tylko kolumny potrzebne regułom'
);
select is(
  (select array_agg(schema || '.' || relname order by 1) from app_relations
    where relkind in ('r', 'p', 'v')
      and (has_table_privilege('service_role', oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
           or has_any_column_privilege('service_role', oid, 'INSERT, UPDATE'))),
  null, 'service_role nie zapisuje do żadnej tabeli wprost'
);

-- 5. Polityki.
select is(
  (select array_agg(schemaname || '.' || tablename || ': ' || policyname order by 1) from pg_policies
    where schemaname in ('public', 'private')
      and roles && array['public', 'anon']::name[]),
  null, 'żadna polityka nie dotyczy roli PUBLIC ani anon'
);
select is(
  (select array_agg(schemaname || '.' || tablename || ': ' || policyname order by 1) from pg_policies
    where schemaname in ('public', 'private')
      and 'authenticated' = any (roles)
      and (
        coalesce(qual, '') || coalesce(with_check, '') not like '%private.is_active_member()%'
        or coalesce(qual, '') || coalesce(with_check, '') ~* '(user_metadata|raw_user_meta_data|app_metadata)'
      )),
  null, 'każda polityka dla authenticated sprawdza is_active_member() i nie czyta metadanych użytkownika'
);

-- 6. Realtime i Storage. Kubełki sprawdzamy tylko, gdy schemat Storage istnieje (CI startuje bez usługi Storage).
create function pg_temp.public_buckets() returns bigint language plpgsql as $$
declare n bigint := 0;
begin
  if to_regclass('storage.buckets') is not null then
    execute 'select count(*) from storage.buckets where public' into n;
  end if;
  return n;
end $$;

select is(
  (select count(*) from pg_publication_tables where pubname = 'supabase_realtime') + pg_temp.public_buckets(),
  0::bigint, 'brak tabel w publikacji Realtime i publicznych bucketów Storage'
);

select * from finish();
rollback;
