"use client";

import { useActionState, useState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveRetention } from "./actions";

export function RetentionForm({ enabled, months }: { enabled: boolean; months: number }) {
  const [state, action] = useActionState(saveRetention, null);
  const [on, setOn] = useState(enabled);
  return (
    <form action={action} className="flex flex-col gap-3">
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" name="enabled" value="1" defaultChecked={enabled} onChange={(e) => setOn(e.target.checked)} className="size-5 accent-[var(--color-accent)]" />
        <span>Retencja włączona (pseudonimizacja w nocnym cronie)</span>
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Okres przechowywania (miesiące, 13–120)</span>
        <input type="number" name="months" min={13} max={120} step={1} required defaultValue={months} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Komentarz do zmiany</span>
        <textarea name="comment" required minLength={10} maxLength={500} rows={2} className={`${inputClass} min-h-20 py-3 text-sm`} placeholder="Np. „Decyzja zarządu z 12.01.2027: 24 miesiące”." />
      </label>
      <label className={`flex min-h-11 items-start gap-3 text-sm ${on ? "" : "opacity-60"}`}>
        <input type="checkbox" name="confirm" value="1" className="mt-0.5 size-5 accent-[var(--color-danger)]" />
        <span>Rozumiem, że pseudonimizacja jest nieodwracalna: stacje, paragony, powiązania z rezerwacjami, godziny przejazdów i autorzy odczytów starszych niż okres zostaną trwale usunięte.</span>
      </label>
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton size="md" pendingLabel="Zapisuję…">
        Zapisz ustawienia
      </SubmitButton>
    </form>
  );
}
