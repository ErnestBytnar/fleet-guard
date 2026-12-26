"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { addAlertToCase, addCaseNote, createCase, removeAlertFromCase, setCaseStatus, verifyCasePdf } from "./actions";

export function NewCaseForm({ alertId }: { alertId?: string }) {
  const [state, action] = useActionState(createCase, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      {alertId && <input type="hidden" name="alertId" value={alertId} />}
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Tytuł sprawy</span>
        <input name="title" required minLength={3} maxLength={200} className={inputClass} placeholder="Np. „Tankowania Octavii poza rezerwacją, listopad”" />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Opis (opcjonalnie)</span>
        <textarea name="description" maxLength={4000} rows={3} className={`${inputClass} min-h-24 py-3 text-sm`} />
      </label>
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton size="md" pendingLabel="Zakładam…">
        Załóż sprawę
      </SubmitButton>
    </form>
  );
}

export function AddAlertForm({ caseId, alerts }: { caseId: string; alerts: { id: string; label: string }[] }) {
  const [state, action] = useActionState(addAlertToCase, null);
  return (
    <form action={action} className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <input type="hidden" name="caseId" value={caseId} />
      <input type="hidden" name="back" value="sprawa" />
      <label className="flex flex-1 flex-col gap-1.5">
        <span className="text-sm font-medium">Dodaj alert</span>
        <select name="alertId" required className={inputClass} defaultValue="">
          <option value="" disabled>
            Wybierz alert…
          </option>
          {alerts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <SubmitButton variant="secondary" size="md" pendingLabel="Dodaję…">
        Dodaj
      </SubmitButton>
      {state?.error && <Notice tone="error" title={state.error} />}
    </form>
  );
}

// Z alertu: wybór otwartej sprawy.
export function AlertToCaseForm({ alertId, cases }: { alertId: string; cases: { id: string; title: string }[] }) {
  const [state, action] = useActionState(addAlertToCase, null);
  return (
    <form action={action} className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <input type="hidden" name="alertId" value={alertId} />
      <input type="hidden" name="back" value="alert" />
      <label className="flex flex-1 flex-col gap-1.5">
        <span className="text-sm font-medium">Dodaj do otwartej sprawy</span>
        <select name="caseId" required className={inputClass} defaultValue="">
          <option value="" disabled>
            Wybierz sprawę…
          </option>
          {cases.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </label>
      <SubmitButton variant="secondary" size="md" pendingLabel="Dodaję…">
        Dodaj
      </SubmitButton>
      {state?.error && <Notice tone="error" title={state.error} />}
    </form>
  );
}

export function RemoveAlertForm({ caseId, linkId }: { caseId: string; linkId: string }) {
  const [state, action] = useActionState(removeAlertFromCase, null);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="caseId" value={caseId} />
      <input type="hidden" name="linkId" value={linkId} />
      <SubmitButton variant="secondary" size="md" pendingLabel="Usuwam…">
        Usuń ze sprawy
      </SubmitButton>
      {state?.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

export function NoteForm({ caseId }: { caseId: string }) {
  const [state, action] = useActionState(addCaseNote, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="caseId" value={caseId} />
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Nowa notatka</span>
        <textarea name="body" required maxLength={4000} rows={3} className={`${inputClass} min-h-24 py-3 text-sm`} />
        <span className="text-xs text-muted">Notatek nie da się edytować ani usunąć: poprawka to nowa notatka.</span>
      </label>
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton variant="secondary" size="md" pendingLabel="Zapisuję…">
        Dodaj notatkę
      </SubmitButton>
    </form>
  );
}

export function CaseStatusForm({ caseId, status }: { caseId: string; status: "open" | "closed" }) {
  const [state, action] = useActionState(setCaseStatus, null);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="caseId" value={caseId} />
      <input type="hidden" name="status" value={status === "open" ? "closed" : "open"} />
      <SubmitButton variant="secondary" size="md" pendingLabel="Zapisuję…">
        {status === "open" ? "Zamknij sprawę" : "Otwórz ponownie"}
      </SubmitButton>
      {state?.error && <Notice tone="error" title={state.error} />}
    </form>
  );
}

export function VerifyForm() {
  const [state, action] = useActionState(verifyCasePdf, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Plik PDF teczki</span>
        <input type="file" name="file" required accept="application/pdf,.pdf" className={`${inputClass} py-2.5 text-sm`} />
        <span className="text-xs text-muted">Do 3,5 MB. Plik nie jest zapisywany: liczymy tylko jego skrót SHA-256.</span>
      </label>
      {state && (state.ok ? <Notice tone="success" title="Plik zgodny">{state.match}</Notice> : <Notice tone="error" title="Brak zgodności">{state.message}</Notice>)}
      <SubmitButton size="md" pendingLabel="Sprawdzam…">
        Sprawdź plik
      </SubmitButton>
    </form>
  );
}
