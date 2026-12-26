"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { showHandoverQr } from "../actions";

// Kod QR do wydania auta przez administratora (D-043): dodatkowa droga obok „Odbieram auto”. Kod powstaje dopiero
// po dotknięciu przycisku, a nie przy każdym odświeżeniu strony, żeby nie unieważnił się w trakcie skanowania.
// D-046: kod działa 15 minut (baza, FG028); po tym czasie zamiast obrazka prośba o nowy kod. F-9: póki kod jest
// na ekranie, strona odświeża się co 5 s, więc po wydaniu przez admina pracownik od razu widzi „Masz auto”.
const VALID_MS = 15 * 60_000;
const REFRESH_MS = 5_000;

export function HandoverQr({ reservationId }: { reservationId: string }) {
  const [state, formAction] = useActionState(showHandoverQr, null);
  const qr = state && "qr" in state ? state.qr : null;
  const router = useRouter();
  // Kod, który wygasł; nowy kod (inny obrazek) znowu jest ważny.
  const [expiredQr, setExpiredQr] = useState<string | null>(null);
  const expired = qr !== null && expiredQr === qr;

  useEffect(() => {
    if (!qr) return;
    const refresh = setInterval(() => router.refresh(), REFRESH_MS);
    const expire = setTimeout(() => {
      setExpiredQr(qr);
      clearInterval(refresh);
    }, VALID_MS);
    return () => {
      clearInterval(refresh);
      clearTimeout(expire);
    };
  }, [qr, router]);

  return (
    <form action={formAction} className="flex flex-col items-center gap-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      {qr && !expired && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- SVG z serwera jako data URL, bez optymalizacji obrazu */}
          <img src={qr} alt="Kod QR do wydania auta" className="aspect-square w-full max-w-64 rounded-xl bg-white p-2" />
          <p className="text-center text-xs text-muted">
            Pokaż kod administratorowi. Działa raz, przez 15 minut i tylko w czasie odbioru; nowy kod unieważnia poprzedni.
          </p>
        </>
      )}
      {qr && expired && <Notice tone="warning" title="Kod wygasł (działa 15 minut). Pokaż nowy kod." />}
      {state && "error" in state && <Notice tone="error" title={state.error} />}
      <SubmitButton pendingLabel="Tworzenie kodu…" variant="secondary">
        {qr ? "Nowy kod" : "Pokaż kod do wydania (QR)"}
      </SubmitButton>
    </form>
  );
}
