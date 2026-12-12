-- Dane wyłącznie dla lokalnej bazy: wykonuje je `pnpm supabase db reset`.
-- `supabase db push` seeda nie wykonuje; nigdy nie używaj `db push --include-seed` na produkcji.

-- Rejestracja e-mailem i hasłem dla lokalnych testów API (D-026). W produkcji flaga zostaje wyłączona,
-- więc hook przepuszcza tylko Google.
update private.auth_settings set allow_email_signup = true;
