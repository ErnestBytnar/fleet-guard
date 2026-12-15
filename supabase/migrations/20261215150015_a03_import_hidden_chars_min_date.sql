-- Audyt A-03: import przyjmował w stacji i podpisie znaki sterujące C1, zmieniające kierunek tekstu (np. U+202E)
-- i zerowej szerokości, które podrabiają wygląd nazwy w UI i w eksporcie CSV, oraz daty sprzed 2020 roku (np. 1900).
-- Parser aplikacji odrzuca je od teraz (lib/csv/parse-fuel.ts), a funkcja importu sprawdza ponownie (wywołanie
-- przez API z pominięciem parsera): wiersz odrzucony (FG030) z numerem linii i opisem, reszta pliku importowana.
-- Treść funkcji jak w 20261213234210_f6_review_import_numbers.sql, z dodanymi kontrolami; create or replace zachowuje
-- uprawnienia (EXECUTE tylko authenticated, kontrola admina w środku). Bez CHECK na tabeli: zapisuje do niej wyłącznie
-- ta funkcja, a istniejących wierszy nie zmieniamy.

CREATE OR REPLACE FUNCTION public.import_fuel_transactions(p_file_name text, p_file_sha256 text, p_rows jsonb, p_errors jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  c_hidden    constant text := '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e'
                              '\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb'
                              '\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a'
                              '\U000e0001\U000e0020-\U000e007f]';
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
      -- A-03: początek 2020 roku w Polsce, jak MIN_FUEL_OCCURRED_AT w parserze.
      if v_at < timestamptz '2020-01-01 00:00:00+01' then
        raise exception 'data_czas: data sprzed 2020 roku (sprawdź rok w pliku).' using errcode = 'FG030';
      end if;
      -- A-03: znaki sterujące (C0, DEL, C1), niewidoczne znaki formatu (Unicode Cf: kierunek tekstu, zerowa
      -- szerokość, miękki łącznik) i separatory linii; ta sama klasa co CONTROL w lib/csv/parse-fuel.ts.
      if coalesce(v_item ->> 'station', '') ~ c_hidden then
        raise exception 'stacja: niedozwolone znaki sterujące albo niewidoczne (np. zmiana kierunku tekstu).' using errcode = 'FG030';
      end if;
      if coalesce(v_item ->> 'signature', '') ~ c_hidden then
        raise exception 'podpis: niedozwolone znaki sterujące albo niewidoczne (np. zmiana kierunku tekstu).' using errcode = 'FG030';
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
$function$;
