"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveRuleVersion } from "../actions";

// Zapis progów z podglądu jako nowej wersji reguły (D-052): osobny przycisk i obowiązkowy komentarz.
export function SaveVersionForm({ code, params, nextVersion }: { code: string; params: Record<string, number>; nextVersion: number }) {
  const [state, action] = useActionState(saveRuleVersion, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="code" value={code} />
      <input type="hidden" name="params" value={JSON.stringify(params)} />
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Dlaczego zmieniasz progi?</span>
        <span className="text-xs text-muted">Trafi do dziennika zmian i do wersji reguły. Od 10 do 500 znaków.</span>
        <textarea name="comment" required minLength={10} maxLength={500} rows={3} className={`${inputClass} py-3`} />
      </label>
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton pendingLabel="Zapisuję…">Zapisz jako wersję {nextVersion}</SubmitButton>
      <p className="text-xs text-faint">Nowe progi działają od następnego uruchomienia reguł. Istniejące alerty się nie zmieniają.</p>
    </form>
  );
}
