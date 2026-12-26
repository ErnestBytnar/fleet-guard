"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { PURPOSE_MAX, PURPOSE_MIN } from "@/lib/reservations/input";
import { renamePurpose, setPurposeHidden } from "./actions";

// Wiersz listy celów (D-047): poprawa nazwy i ukrycie albo przywrócenie.
export function PurposeRow({ id, name, hidden, uses }: { id: string; name: string; hidden: boolean; uses: number }) {
  const [renameState, renameAction] = useActionState(renamePurpose, null);
  const [hideState, hideAction] = useActionState(setPurposeHidden, null);
  const state = hideState ?? renameState;

  return (
    <li className={`flex flex-col gap-2 p-3.5 ${hidden ? "opacity-70" : ""}`}>
      <div className="flex items-end gap-2">
        <form action={renameAction} className="flex min-w-0 flex-1 items-end gap-2">
          <input type="hidden" name="purposeId" value={id} />
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">
            <span>
              {hidden ? "Ukryty · " : ""}
              <span className="tabular">{uses}</span> {uses === 1 ? "rezerwacja" : "rezerwacji"}
            </span>
            <input name="name" defaultValue={name} required minLength={PURPOSE_MIN} maxLength={PURPOSE_MAX} autoComplete="off" className={inputClass} />
          </label>
          <SubmitButton size="md" variant="secondary" pendingLabel="…">
            Zapisz
          </SubmitButton>
        </form>
        <form action={hideAction}>
          <input type="hidden" name="purposeId" value={id} />
          <input type="hidden" name="hidden" value={hidden ? "0" : "1"} />
          <button type="submit" className={buttonClass({ variant: "secondary" })}>
            {hidden ? "Przywróć" : "Ukryj"}
          </button>
        </form>
      </div>
      {state && "error" in state && <Notice tone="error" title={state.error} />}
      {state && "ok" in state && <Notice tone="success" title={state.ok} />}
    </li>
  );
}
