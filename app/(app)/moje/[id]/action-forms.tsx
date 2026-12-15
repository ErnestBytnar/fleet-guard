"use client";

import { useActionState, useState } from "react";
import { Notice } from "@/components/ui/notice";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { cancelReservation, checkIn, checkOut } from "../actions";

// Wydanie albo zwrot z licznikiem. Auto spalinowe: licznik obowiązkowy. Tesla: licznik pochodzi z auta (Tessie),
// wpis jest opcjonalny i służy do porównania (R-05).
export function OdometerForm({
  reservationId,
  mode,
  requireKm,
  note,
}: {
  reservationId: string;
  mode: "check_out" | "check_in";
  requireKm: boolean;
  note?: string;
}) {
  const [state, formAction] = useActionState(mode === "check_out" ? checkOut : checkIn, null);
  const label = mode === "check_out" ? "Odbieram auto" : "Zwracam auto";

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="reservationId" value={reservationId} />
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">
          Stan licznika {requireKm ? "" : <span className="font-normal text-muted">(opcjonalnie)</span>}
        </span>
        <div className="relative">
          <input
            name="km"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            enterKeyHint="done"
            placeholder="np. 45 170"
            required={requireKm}
            maxLength={12}
            className={`${inputClass} tabular pr-12 text-lg`}
          />
          <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-sm text-faint">km</span>
        </div>
        <span className="text-xs text-muted">
          {requireKm
            ? "Przepisz stan z licznika w aucie."
            : "Licznik Tesli pobieramy z auta. Wpis z deski rozdzielczej pomaga wykryć rozbieżności."}
        </span>
      </label>
      {note && <Notice tone="info" title={note} />}
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton pendingLabel="Zapisywanie…">{label}</SubmitButton>
    </form>
  );
}

// Anulowanie w dwóch krokach: przypadkowe dotknięcie nie anuluje rezerwacji. Rozpoczętej rezerwacji baza nie
// anuluje, tylko skraca ją do teraz (D-039): miniony czas zostaje w danych, auto jest wolne od razu.
export function CancelForm({ reservationId, started }: { reservationId: string; started: boolean }) {
  const [state, formAction] = useActionState(cancelReservation, null);
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={buttonClass({ variant: "ghost", block: true })}>
        {started ? "Zakończ rezerwację" : "Anuluj rezerwację"}
      </button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-card border border-danger/30 bg-danger-soft/40 p-4">
      <input type="hidden" name="reservationId" value={reservationId} />
      <p className="text-sm">
        {started
          ? "Rezerwacja trwa albo zaczyna się za mniej niż 30 minut. Zakończyć ją teraz? Auto od razu będzie wolne dla innych, a rezerwacja zostanie w historii jako zwolniona."
          : "Anulować tę rezerwację? Auto od razu będzie wolne dla innych."}
      </p>
      {state?.error && <Notice tone="error" title={state.error} />}
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={() => setConfirming(false)} className={buttonClass({ variant: "secondary" })}>
          Nie
        </button>
        <SubmitButton variant="danger" size="md" pendingLabel={started ? "Kończenie…" : "Anulowanie…"}>
          {started ? "Tak, zakończ" : "Tak, anuluj"}
        </SubmitButton>
      </div>
    </form>
  );
}
