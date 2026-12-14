"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { syncTessieNow } from "./actions";

export function SyncNowForm() {
  const [state, formAction] = useActionState(syncTessieNow, null);
  return (
    <form action={formAction} className="flex flex-col gap-2 sm:w-56">
      <SubmitButton size="md" pendingLabel="Synchronizacja…">
        Synchronizuj teraz
      </SubmitButton>
      {state?.error && <Notice tone="error" title={state.error} />}
    </form>
  );
}
