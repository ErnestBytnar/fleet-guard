-- Przegląd bezpieczeństwa F5–F6, Ś-1: 'NaN' w litrach albo kwocie przechodził import przez API i CHECK-i tabeli
-- (w Postgresie NaN jest większe od każdej liczby, a numeric(6,2) go przyjmuje). Skutek: bilans R-01 i sumy
-- w raportach jako NaN, czyli zgubiona nadwyżka. Poprawka:
-- - import_fuel_transactions(): litry i kwota sprawdzane jako tekst (cyfry, najwyżej 2 miejsca po kropce) przed
--   rzutowaniem; reszta funkcji bez zmian (kopia z migracji F5);
-- - CHECK w tabeli: litry i kwota różne od NaN (także dla właściciela bazy i przyszłych ścieżek zapisu).

alter table public.fuel_transactions
  add constraint fuel_transactions_liters_not_nan check (liters <> 'NaN'::numeric),
  add constraint fuel_transactions_amount_not_nan check (amount_pln <> 'NaN'::numeric);

create or replace function public.import_fuel_transactions(p_file_name text, p_file_sha256 text, p_rows jsonb, p_errors jsonb default '[]')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_import    uuid;
  v_item      jsonb;
  v_line      integer;
  v_at_text   text;
  v_at        timestamptz;
  v_vehicle   uuid;
  v_liters    numeric;
  v_amount    numeric;
  v_id        uuid;
  v_inserted  integer := 0;
  v_dup_lines integer[] := '{}';
  v_rejected  integer;
  v_previous  integer;
  v_prev_at   timestamptz;
  v_total     integer;
begin
  perform private.require_admin();

  if p_file_name is null or char_length(btrim(p_file_name)) not between 1 and 200 or p_file_name ~ '[[:cntrl:]]' then
    raise exception 'Nazwa pliku: od 1 do 200 znaków, bez znaków sterujących.' using errcode = '22023';
  end if;
  if p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Skrót pliku: SHA-256 zapisany szesnastkowo.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_typeof(p_errors) is distinct from 'array' then
    raise exception 'Wiersze i błędy: tablice JSON.' using errcode = '22023';
  end if;
  v_total := jsonb_array_length(p_rows) + jsonb_array_length(p_errors);
  if v_total not between 1 and 5000 then
    raise exception 'Import: od 1 do 5000 wierszy.' using errcode = '22023';
  end if;

  select count(*), max(i.imported_at) into v_previous, v_prev_at
    from public.fuel_imports i where i.file_sha256 = p_file_sha256;

  insert into public.fuel_imports (file_name, file_sha256, imported_by, rows_total)
  values (btrim(p_file_name), p_file_sha256, (select auth.uid()), v_total)
  returning id into v_import;

  -- Błędy z parsera aplikacji (jej opis, z numerem linii).
  for v_item in select value from jsonb_array_elements(p_errors) loop
    v_line := private.import_line_no(v_item);
    if jsonb_typeof(v_item -> 'message') <> 'string' or char_length(v_item ->> 'message') not between 1 and 500 then
      raise exception 'Opis błędu: od 1 do 500 znaków.' using errcode = '22023';
    end if;
    insert into public.fuel_import_errors (import_id, line_no, message) values (v_import, v_line, v_item ->> 'message');
  end loop;

  -- Wiersze: ponowna kontrola formalna, potem zapis z kluczem naturalnym.
  for v_item in select value from jsonb_array_elements(p_rows) loop
    v_line := private.import_line_no(v_item);
    begin
      v_at_text := v_item ->> 'occurred_at';
      if v_at_text is null or v_at_text !~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$' then
        raise exception 'data_czas: brak strefy czasowej (oczekiwano np. 2026-11-07T10:15:00+01:00).' using errcode = 'FG030';
      end if;
      v_at := v_at_text::timestamptz;
      if v_at > now() + interval '5 minutes' then
        raise exception 'data_czas: transakcja z przyszłości.' using errcode = 'FG030';
      end if;

      select v.id into v_vehicle from public.vehicles v where v.plate = (v_item ->> 'plate');
      if not found then
        raise exception 'nr_rejestracyjny: nie ma auta o tym numerze.' using errcode = 'FG030';
      end if;

      -- Tekst sprawdzany przed rzutowaniem: 'NaN', 'Infinity' i zapis wykładniczy rzutują się na numeric,
      -- a NaN przechodzi porównania (przegląd F5–F6, Ś-1). Ten sam format co parser (lib/csv/parse-fuel.ts).
      if coalesce(v_item ->> 'liters', '') !~ '^[0-9]{1,4}(\.[0-9]{1,2})?$' then
        raise exception 'litry: liczba większa od zera, najwyżej 2 miejsca po przecinku.' using errcode = 'FG030';
      end if;
      v_liters := (v_item ->> 'liters')::numeric;
      if v_liters <= 0 or v_liters <> round(v_liters, 2) then
        raise exception 'litry: liczba większa od zera, najwyżej 2 miejsca po przecinku.' using errcode = 'FG030';
      end if;
      if coalesce(v_item ->> 'amount_pln', '') !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' then
        raise exception 'kwota_pln: liczba nieujemna, najwyżej 2 miejsca po przecinku.' using errcode = 'FG030';
      end if;
      v_amount := (v_item ->> 'amount_pln')::numeric;
      if v_amount < 0 or v_amount <> round(v_amount, 2) then
        raise exception 'kwota_pln: liczba nieujemna, najwyżej 2 miejsca po przecinku.' using errcode = 'FG030';
      end if;

      v_id := null;
      insert into public.fuel_transactions (vehicle_id, card_last4, occurred_at, station, liters, amount_pln,
                                            receipt_signature, reservation_id, import_id, import_line)
      values (v_vehicle, v_item ->> 'card_last4', v_at, v_item ->> 'station', v_liters, v_amount,
              nullif(v_item ->> 'signature', ''), private.covering_reservation(v_vehicle, v_at), v_import, v_line)
      on conflict on constraint fuel_transactions_natural_key do nothing
      returning id into v_id;

      if v_id is null then
        v_dup_lines := v_dup_lines || v_line;
      else
        v_inserted := v_inserted + 1;
      end if;
    exception
      when sqlstate 'FG030' then
        insert into public.fuel_import_errors (import_id, line_no, message) values (v_import, v_line, sqlerrm);
      when invalid_text_representation or invalid_datetime_format or datetime_field_overflow
           or numeric_value_out_of_range or check_violation or not_null_violation or string_data_right_truncation then
        insert into public.fuel_import_errors (import_id, line_no, message)
        values (v_import, v_line, 'Wiersz nie spełnia ograniczeń bazy (format albo zakres pól).');
    end;
  end loop;

  select count(*) into v_rejected from public.fuel_import_errors e where e.import_id = v_import;
  update public.fuel_imports
     set rows_inserted = v_inserted, rows_duplicate = cardinality(v_dup_lines), rows_rejected = v_rejected
   where id = v_import;

  return jsonb_build_object(
    'import_id', v_import,
    'inserted', v_inserted,
    'duplicates', cardinality(v_dup_lines),
    'duplicate_lines', to_jsonb(v_dup_lines),
    'rejected', v_rejected,
    'errors', coalesce((select jsonb_agg(jsonb_build_object('line', e.line_no, 'message', e.message) order by e.line_no)
                          from public.fuel_import_errors e where e.import_id = v_import), '[]'::jsonb),
    'previous_imports', v_previous,
    'previous_imported_at', v_prev_at
  );
end;
$$;

revoke execute on function public.import_fuel_transactions(text, text, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.import_fuel_transactions(text, text, jsonb, jsonb) to authenticated;
