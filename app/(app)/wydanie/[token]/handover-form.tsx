"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { checkOutByToken } from "./actions";

export function HandoverForm({ token, requireKm }: { token: string; requireKm: boolean }) {
  const [state, formAction] = useActionState(checkOutByToken, null);
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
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
          {requireKm ? "Przepisz stan z licznika w aucie." : "Licznik Tesli pobieramy z auta; wpis pomaga wykryć rozbieżności."}
        </span>
      </label>
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton pendingLabel="Wydawanie…">Wydaj auto</SubmitButton>
    </form>
  );
}
