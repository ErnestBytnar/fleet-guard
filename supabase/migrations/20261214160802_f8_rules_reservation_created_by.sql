-- F8, przegląd bezpieczeństwa (ustalenie 2), D-036: autor rezerwacji utworzonej dla innej osoby jest osobą powiązaną
-- z alertem (lib/rules/people.ts, reservationPeople). Admin może zarezerwować auto dla innej osoby (polityka
-- „admin books for active member”) i jeździć w jej okresie; jako osoba powiązana nie zamknie alertu sam (close_alert,
-- Z-07). Silnik reguł czyta fakty kluczem secret, więc service_role dostaje SELECT na tę jedną kolumnę
-- (identyfikator osoby, bez danych profilu). Meta-test listy kolumn service_role zaktualizowany w tym samym commicie.
grant select (created_by) on public.reservations to service_role;
