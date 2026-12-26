"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { closeAlert, markExplanationsSeen, runRulesNow } from "./actions";

export function RunRulesForm() {
  const [state, formAction] = useActionState(runRulesNow, null);
  return (
    <form action={formAction} className="flex flex-col gap-2 sm:w-48">
      <SubmitButton variant="secondary" size="md" pendingLabel="Sprawdzanie…">
        Uruchom reguły
      </SubmitButton>
      {state?.error && <Notice tone="error" title={state.error} />}
    </form>
  );
}

export function CloseAlertForm({ alertId, unseenExplanations = 0, seenThrough = null }: { alertId: string; unseenExplanations?: number; seenThrough?: string | null }) {
  const [state, formAction] = useActionState(closeAlert, null);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="alertId" value={alertId} />
      {seenThrough && <input type="hidden" name="seenThrough" value={seenThrough} />}
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Komentarz do zamknięcia</span>
        <textarea
          name="comment"
          required
          minLength={10}
          maxLength={2000}
          rows={4}
          placeholder="Co sprawdzono i z jakim wynikiem, np. „Rozmowa z kierowcą 15.11: tankowanie kanistra do agregatu, faktura nr …”."
          className={`${inputClass} min-h-28 py-3 text-sm`}
        />
        <span className="text-xs text-muted">Od 10 do 2000 znaków. Komentarz i autor trafiają do dziennika zmian.</span>
      </label>
      {unseenExplanations > 0 && (
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="checkbox" name="ack" value="1" required className="mt-0.5 size-5 accent-[var(--color-accent)]" />
          <span>Przeczytałem wyjaśnienia osób powiązanych ({unseenExplanations}) i uwzględniłem je w komentarzu.</span>
        </label>
      )}
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton size="md" pendingLabel="Zamykanie…">
        Zamknij alert
      </SubmitButton>
    </form>
  );
}

export function MarkExplanationsSeenForm({ alertId, seenThrough }: { alertId: string; seenThrough: string | null }) {
  const [state, formAction] = useActionState(markExplanationsSeen, null);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="alertId" value={alertId} />
      {seenThrough && <input type="hidden" name="seenThrough" value={seenThrough} />}
      <SubmitButton variant="secondary" size="md" pendingLabel="Zapisywanie…">
        Oznacz jako przeczytane
      </SubmitButton>
      {state?.error && <Notice tone="error" title={state.error} />}
    </form>
  );
}
