-- Domyślne uprawnienia do funkcji: bez EXECUTE dla PUBLIC (D-026, uwaga D3 z przeglądu, wariant C).
--
-- Wariant per schemat (`... IN SCHEMA private REVOKE ...`) nie działa: per schemat nie da się cofnąć domyślnego
-- nadania globalnego (EXECUTE dla PUBLIC), sprawdzone lokalnie. Dlatego cofamy globalnie dla funkcji tworzonych
-- przez postgres (migracje). Skutki:
-- - private: nowa funkcja nie jest wołalna przez nikogo, dopóki nie dostanie jawnego GRANT;
-- - public: anon, authenticated i service_role dalej dostają EXECUTE z ustawień Supabase dla tego schematu
--   (reguła projektu i tak wymaga tam jawnego REVOKE od anon), PUBLIC już nie;
-- - rozszerzeń to nie dotyczy: w Supabase tworzy je supabase_admin (sprawdzone na btree_gist).
alter default privileges for role postgres revoke execute on functions from public;
