-- R-09 „zwrot po czasie” (D-034): silnik reguł (klucz secret) czyta, kto wpisał zwrot auta. Zwrot wpisany przez
-- inną osobę niż ta z rezerwacji (admin_check_in) zawsze daje alert, a ta osoba jest w nim powiązana, więc nie
-- zamknie go we własnej sprawie (close_alert, Z-07). Tylko odczyt identyfikatora; powód zwrotu przez admina
-- (wolny tekst) zostaje poza uprawnieniami. Meta-test (meta_security) pilnuje pełnej listy kolumn.

grant select (checked_in_by) on public.vehicle_usages to service_role;
