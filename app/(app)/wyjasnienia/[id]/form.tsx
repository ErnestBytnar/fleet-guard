"use client";

import { useActionState, useState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveExplanation } from "../actions";

// Wyjaśnienie z licznikiem znaków (bez JS: zwykłe pole z maxLength; walidacja i tak w akcji i w bazie).
export function ExplanationForm({ alertId, body, max }: { alertId: string; body: string | null; max: number }) {
  const [state, action] = useActionState(saveExplanation, null);
  const [length, setLength] = useState(body?.length ?? 0);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="alertId" value={alertId} />
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">{body ? "Twoje wyjaśnienie" : "Napisz wyjaśnienie"}</span>
        <textarea
          name="body"
          required
          maxLength={max}
          rows={5}
          defaultValue={body ?? ""}
          onChange={(e) => setLength(e.target.value.length)}
          placeholder="Np. „Tankowałem kanister do agregatu na budowie na prośbę kierownika, paragon oddałem w biurze.”"
          className={`${inputClass} min-h-32 py-3 text-sm`}
        />
        <span className="flex justify-between text-xs text-muted">
          <span>Widzi je tylko administrator floty. Trafia do dziennika zmian.</span>
          <span className="tabular">
            {length}/{max}
          </span>
        </span>
      </label>
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton size="md" pendingLabel="Zapisuję…">
        {body ? "Zapisz poprawkę" : "Wyślij wyjaśnienie"}
      </SubmitButton>
    </form>
  );
}
