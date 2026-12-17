"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { showHandoverQr } from "../actions";

// Kod QR do wydania auta przez administratora (D-043): dodatkowa droga obok „Odbieram auto”. Kod powstaje dopiero
// po dotknięciu przycisku, a nie przy każdym odświeżeniu strony, żeby nie unieważnił się w trakcie skanowania.
export function HandoverQr({ reservationId }: { reservationId: string }) {
  const [state, formAction] = useActionState(showHandoverQr, null);
  const qr = state && "qr" in state ? state.qr : null;

  return (
    <form action={formAction} className="flex flex-col items-center gap-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      {qr && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- SVG z serwera jako data URL, bez optymalizacji obrazu */}
          <img src={qr} alt="Kod QR do wydania auta" className="aspect-square w-full max-w-64 rounded-xl bg-white p-2" />
          <p className="text-center text-xs text-muted">
            Pokaż kod administratorowi. Działa raz i tylko w czasie odbioru; nowy kod unieważnia poprzedni.
          </p>
        </>
      )}
      {state && "error" in state && <Notice tone="error" title={state.error} />}
      <SubmitButton pendingLabel="Tworzenie kodu…" variant="secondary">
        {qr ? "Nowy kod" : "Pokaż kod do wydania (QR)"}
      </SubmitButton>
    </form>
  );
}
