"use client";

import { buttonClass } from "@/components/ui/styles";

// Błąd ekranu (np. baza niedostępna). Bez szczegółów technicznych; kod błędu jest w logach serwera.
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
      <h1 className="text-xl font-semibold">Nie udało się wczytać strony</h1>
      <p className="text-muted">Spróbuj ponownie za chwilę. Jeśli błąd się powtarza, skontaktuj się z administratorem floty.</p>
      <button type="button" onClick={reset} className={`${buttonClass({ variant: "secondary" })} mt-2`}>
        Spróbuj ponownie
      </button>
    </div>
  );
}
