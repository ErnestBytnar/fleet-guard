import Link from "next/link";
import { buttonClass } from "./styles";

// Wspólny widok „nie znaleziono”: także cudza rezerwacja albo alert poza uprawnieniami (RLS nie zwraca wiersza),
// więc treść nie rozróżnia „nie istnieje” od „brak dostępu”.
export function NotFoundView() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center">
      <p className="font-mono text-sm text-faint">404</p>
      <h1 className="text-xl font-semibold">Nie ma tu takiej strony</h1>
      <p className="text-muted">Adres jest błędny albo ten wpis nie jest dla Ciebie dostępny.</p>
      <Link href="/" className={`${buttonClass({ variant: "secondary" })} mt-2`}>
        Strona główna
      </Link>
    </div>
  );
}
