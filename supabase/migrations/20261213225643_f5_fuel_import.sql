-- F5: import transakcji paliwowych z CSV (wymaganie 5; Z-13, Z-14; analiza §6; D-013, D-032).
--
-- 1. Historia importów (fuel_imports) i odrzucone wiersze z numerem linii (fuel_import_errors). Odczyt: admin
--    i księgowość. Zapis wyłącznie funkcją public.import_fuel_transactions() (aktywny admin), więc nikt nie dopisze
--    transakcji ani importu z pominięciem walidacji, przypisania do rezerwacji i dziennika zmian.
-- 2. Deduplikacja na dwóch poziomach:
--    - plik: skrót SHA-256 zapisany przy każdym imporcie; drugie wgranie tego samego pliku jest dozwolone (np. po
--      dopisaniu brakującego auta wchodzą tylko wcześniej odrzucone wiersze), a raport mówi, że plik już był;
--    - wiersz: klucz naturalny (auto, karta, chwila, litry, kwota). Bez stacji i podpisu: ten sam paragon bywa
--      zapisany różnie („Shell, Kraków” i „SHELL KRAKÓW”). Ten sam wiersz w innym pliku = duplikat.
-- 3. Odrzucamy tylko wiersze błędne formalnie (D-013): nieznany numer rejestracyjny, data bez strefy albo
--    z przyszłości, liczby poza formatem. Podejrzane (52 l przy baku 50 l, karta innego auta) wchodzą: to sygnały
--    dla reguł (R-01, R-08). Aplikacja parsuje plik (lib/csv/parse-fuel.ts), ale funkcja sprawdza wszystko ponownie:
--    granicą jest baza, a admin może ją wołać przez API z pominięciem aplikacji.
-- 4. Przypisanie do rezerwacji (od tego zależy, czyje to „swoje” dane w RLS): private.covering_reservation(),
--    ta sama zasada co lib/rules/coverage.ts (D-032): ±30 min od okresu i period_set_at WCZEŚNIEJ niż zdarzenie;
--    anulowana i dopisana po fakcie nie pokrywają. Użyje jej też synchronizacja Tessie (F7).
-- 5. Dziennik zmian: fuel_imports i fuel_transactions (autor importu); TRUNCATE zablokowany jak w D8 (D-030).
--
-- Nowy kod błędu: FG030 wiersz importu odrzucony (komunikat z nazwą pola trafia do raportu, nie do wyjątku).

-- =====================================================================================================================
-- Tabele
-- =====================================================================================================================

create table public.fuel_imports (
  id             uuid primary key default gen_random_uuid(),
  file_name      text not null check (char_length(file_name) between 1 and 200 and file_name !~ '[[:cntrl:]]'),
  file_sha256    text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  imported_by    uuid not null references public.profiles (id),
  imported_at    timestamptz not null default now(),
  rows_total     integer not null check (rows_total between 1 and 5000),
  rows_inserted  integer not null default 0 check (rows_inserted >= 0),
  rows_duplicate integer not null default 0 check (rows_duplicate >= 0),
  rows_rejected  integer not null default 0 check (rows_rejected >= 0)
);

create index fuel_imports_sha_idx on public.fuel_imports (file_sha256);

comment on table public.fuel_imports is
  'Historia importów CSV (F5). Zapis tylko public.import_fuel_transactions(); ten sam plik można wgrać ponownie '
  '(raport mówi, że już był), a duplikaty wierszy odrzuca klucz naturalny fuel_transactions.';

-- Odrzucony wiersz: numer linii i opis. Bez treści wiersza: admin ma plik, a w bazie nie przechowujemy niczego
-- ponad potrzebę (treść mogłaby zawierać formułę albo dane osobowe).
create table public.fuel_import_errors (
  import_id uuid not null references public.fuel_imports (id),
  line_no   integer not null check (line_no >= 2),
  message   text not null check (char_length(message) between 1 and 500),
  primary key (import_id, line_no)
);

alter table public.fuel_transactions
  add column import_id   uuid references public.fuel_imports (id),
  add column import_line integer check (import_line >= 2),
  add constraint fuel_transactions_import_pair_check check ((import_id is null) = (import_line is null)),
  add constraint fuel_transactions_natural_key unique (vehicle_id, card_last4, occurred_at, liters, amount_pln);

create index fuel_transactions_import_idx on public.fuel_transactions (import_id);

comment on constraint fuel_transactions_natural_key on public.fuel_transactions is
  'Klucz naturalny transakcji z pliku operatora (F5): auto, karta, chwila, litry, kwota. Ponowny import tego samego '
  'wiersza (ten sam plik albo inny) nie tworzy duplikatu.';

-- =====================================================================================================================
-- RLS i uprawnienia
-- =====================================================================================================================

alter table public.fuel_imports enable row level security;
alter table public.fuel_import_errors enable row level security;

revoke all on table public.fuel_imports, public.fuel_import_errors from public, anon, authenticated, service_role;
grant select on table public.fuel_imports, public.fuel_import_errors to authenticated;

create policy "admin and accounting read fuel imports" on public.fuel_imports for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));
create policy "admin and accounting read fuel import errors" on public.fuel_import_errors for select to authenticated
  using ((select private.is_active_member())
         and ((select private.has_role('admin')) or (select private.has_role('accounting'))));

-- =====================================================================================================================
-- Dziennik zmian i TRUNCATE
-- =====================================================================================================================

create trigger fuel_imports_audit after insert or update or delete on public.fuel_imports
  for each row execute function private.audit_row_change('id');
create trigger fuel_transactions_audit after insert or update or delete on public.fuel_transactions
  for each row execute function private.audit_row_change('id');

create trigger fuel_imports_reject_truncate before truncate on public.fuel_imports
  for each statement execute function private.audit_reject_change();
create trigger fuel_import_errors_reject_truncate before truncate on public.fuel_import_errors
  for each statement execute function private.audit_reject_change();
create trigger fuel_transactions_reject_truncate before truncate on public.fuel_transactions
  for each statement execute function private.audit_reject_change();

-- =====================================================================================================================
-- Pokrycie zdarzenia rezerwacją (D-032)
-- =====================================================================================================================

-- Rezerwacja auta, która pokrywa zdarzenie w chwili p_at: nieanulowana, p_at w [początek − 30 min, koniec + 30 min)
-- i okres ustawiony (period_set_at) ściśle przed p_at. Przy kilku (styk dwóch rezerwacji w tolerancji): najpierw ta,
-- której okres zawiera p_at, potem najbliższa krawędź. Ta sama zasada co lib/rules/coverage.ts.
create function private.covering_reservation(p_vehicle_id uuid, p_at timestamptz)
returns uuid
language sql
stable
set search_path = ''
as $$
  select r.id
    from public.reservations r
   where r.vehicle_id = p_vehicle_id
     and r.status <> 'cancelled'
     and r.period_set_at < p_at
     and p_at >= lower(r.period) - interval '30 minutes'
     and p_at < upper(r.period) + interval '30 minutes'
   order by (r.period @> p_at) desc,
            least(abs(extract(epoch from p_at - lower(r.period))), abs(extract(epoch from p_at - upper(r.period)))),
            r.id
   limit 1
$$;

revoke execute on function private.covering_reservation(uuid, timestamptz) from public, anon, authenticated, service_role;

-- =====================================================================================================================
-- Import
-- =====================================================================================================================

-- Numer linii z JSON: liczba całkowita >= 2 (1 to nagłówek). Inaczej odrzucamy całe wywołanie.
create function private.import_line_no(p_item jsonb)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
begin
  if jsonb_typeof(p_item -> 'line') <> 'number' or (p_item ->> 'line') !~ '^[0-9]{1,7}$' or (p_item ->> 'line')::int < 2 then
    raise exception 'Numer linii: liczba całkowita od 2.' using errcode = '22023';
  end if;
  return (p_item ->> 'line')::int;
end;
$$;

revoke execute on function private.import_line_no(jsonb) from public, anon, authenticated, service_role;

-- p_rows: wiersze po parsowaniu [{line, occurred_at, plate, card_last4, station, liters, amount_pln, signature}];
-- p_errors: wiersze odrzucone przez parser [{line, message}]. Zwraca raport: import_id, inserted, duplicates,
-- duplicate_lines, rejected, errors [{line, message}], previous_imports (ile razy wgrano już ten plik) i
-- previous_imported_at. Całość w jednej transakcji: błąd wywołania nie zostawia połowy importu.
create function public.import_fuel_transactions(p_file_name text, p_file_sha256 text, p_rows jsonb, p_errors jsonb default '[]')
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

      v_liters := (v_item ->> 'liters')::numeric;
      if v_liters <= 0 or v_liters <> round(v_liters, 2) then
        raise exception 'litry: liczba większa od zera, najwyżej 2 miejsca po przecinku.' using errcode = 'FG030';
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
