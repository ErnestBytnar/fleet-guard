-- D-052: zapis nowej wersji progów reguły po podglądzie „co jeśli” (etap 2, funkcja 3 polecenia).
--
-- public.save_rule_version(kod, progi, komentarz): tylko aktywny admin; komentarz 10–500 znaków (bez spacji na
-- brzegach); progi z dokładnie tymi kluczami co wersja 1 reguły, liczby nieujemne; inne niż aktywna wersja. Zakresy
-- progów (np. tolerancja do 500 km) sprawdza aplikacja według opisu reguły; silnik i tak odrzuci progi spoza opisu
-- (lib/rules/versions.ts), więc zła wartość zatrzyma uruchomienie reguł, a nie da cichego wyniku.
-- Numer wersji = poprzedni + 1 pod blokadą doradczą reguły; wiersz w dzienniku zmian z autorem (trigger D-051).

create function public.save_rule_version(p_rule_code text, p_params jsonb, p_comment text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base    jsonb;
  v_active  jsonb;
  v_version integer;
  v_comment text := btrim(coalesce(p_comment, ''));
  v_key     text;
begin
  perform private.require_admin();

  if char_length(v_comment) not between 10 and 500 then
    raise exception 'Komentarz do nowej wersji: od 10 do 500 znaków.' using errcode = '22023';
  end if;

  select rv.params into v_base from public.rule_versions rv where rv.rule_code = p_rule_code and rv.version = 1;
  if v_base is null then
    raise exception 'Nie ma takiej reguły.' using errcode = 'P0002';
  end if;

  if p_params is null or jsonb_typeof(p_params) <> 'object'
     or (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(p_params) as k)
        <> (select coalesce(array_agg(k order by k), '{}') from jsonb_object_keys(v_base) as k) then
    raise exception 'Progi nie pasują do reguły.' using errcode = '22023';
  end if;
  for v_key in select k from jsonb_object_keys(p_params) as k loop
    if jsonb_typeof(p_params -> v_key) <> 'number' or (p_params ->> v_key)::numeric < 0 then
      raise exception 'Próg musi być liczbą nieujemną.' using errcode = '22023';
    end if;
  end loop;

  perform pg_advisory_xact_lock(hashtext('fleet_guard.rule_versions.' || p_rule_code));
  select rv.version, rv.params into v_version, v_active
    from public.rule_versions rv
   where rv.rule_code = p_rule_code
   order by rv.version desc
   limit 1;
  if v_active = p_params then
    raise exception 'Progi są takie same jak w aktywnej wersji.' using errcode = '22023';
  end if;

  insert into public.rule_versions (rule_code, version, params, comment)
  values (p_rule_code, v_version + 1, p_params, v_comment);
  return v_version + 1;
end;
$$;
revoke execute on function public.save_rule_version(text, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.save_rule_version(text, jsonb, text) to authenticated;
