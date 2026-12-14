"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { ROLE_LABELS, type Role } from "@/lib/auth/roles";
import { inviteUser, revokeInvitation, setActive, setRole } from "./actions";

const ROLES = Object.entries(ROLE_LABELS) as [Role, string][];

export function InviteForm() {
  const [state, formAction] = useActionState(inviteUser, null);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Adres e-mail konta Google</span>
        <input name="email" type="email" required maxLength={320} autoComplete="off" inputMode="email" placeholder="np. anna.nowak@gmail.com" className={inputClass} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Rola</span>
          <select name="role" defaultValue="employee" className={inputClass}>
            {ROLES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Ważne (dni)</span>
          <input name="days" type="number" min={1} max={30} defaultValue={7} required inputMode="numeric" className={`${inputClass} tabular`} />
        </label>
      </div>
      <p className="text-xs text-muted">
        Rola zostanie nadana przy pierwszym logowaniu przez Google tym adresem (konto z potwierdzonym e-mailem). Zaproszenie i zmiany trafiają do dziennika.
      </p>
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton size="md" pendingLabel="Zapraszanie…">
        Zaproś
      </SubmitButton>
    </form>
  );
}

export function RevokeInvitationForm({ id }: { id: string }) {
  const [state, formAction] = useActionState(revokeInvitation, null);
  return (
    <form action={formAction} className="flex flex-col gap-2 sm:w-40">
      <input type="hidden" name="id" value={id} />
      <SubmitButton variant="danger" size="md" pendingLabel="Unieważnianie…">
        Unieważnij
      </SubmitButton>
      {state?.error && <Notice tone="error" title={state.error} />}
    </form>
  );
}

export function RoleForm({ id, role }: { id: string; role: Role | null }) {
  const [state, formAction] = useActionState(setRole, null);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={id} />
      <div className="flex gap-2">
        <label className="flex-1">
          <span className="sr-only">Rola</span>
          <select name="role" defaultValue={role ?? "employee"} className={inputClass}>
            {ROLES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="w-32 shrink-0">
          <SubmitButton variant="secondary" size="md" pendingLabel="Zapis…">
            Zmień rolę
          </SubmitButton>
        </div>
      </div>
      {state?.error && <Notice tone="error" title={state.error} />}
    </form>
  );
}

export function ActiveForm({ id, active }: { id: string; active: boolean }) {
  const [state, formAction] = useActionState(setActive, null);
  return (
    <form action={formAction} className="flex shrink-0 flex-col items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="active" value={active ? "false" : "true"} />
      <SubmitButton variant={active ? "quietDanger" : "secondary"} size="md" pendingLabel="Zapis…">
        {active ? "Wyłącz konto" : "Włącz konto"}
      </SubmitButton>
      {state?.error && <Notice tone="error" title={state.error} />}
    </form>
  );
}
