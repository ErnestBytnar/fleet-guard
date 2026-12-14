"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { adminCheckIn } from "./actions";

// Zwrot za inną osobę: licznik (auto spalinowe: obowiązkowy) i powód, zapisany przy użyciu i widoczny w alercie R-09.
export function AdminCheckInForm({ reservationId, requireKm }: { reservationId: string; requireKm: boolean }) {
  const [state, formAction] = useActionState(adminCheckIn, null);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">
          Stan licznika {requireKm ? "" : <span className="font-normal text-muted">(opcjonalnie)</span>}
        </span>
        <input
          name="km"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="np. 45 170"
          required={requireKm}
          maxLength={12}
          className={`${inputClass} tabular`}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Powód zwrotu przez administratora</span>
        <textarea
          name="reason"
          required
          minLength={10}
          maxLength={500}
          rows={2}
          placeholder="np. auto stoi na parkingu od piątku, kluczyki w recepcji"
          className={inputClass}
        />
        <span className="text-xs text-muted">Zwrot wpisany za kogoś zawsze tworzy alert do sprawdzenia przez innego administratora.</span>
      </label>
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton size="md" pendingLabel="Zapisywanie…">
        Wpisz zwrot
      </SubmitButton>
    </form>
  );
}
