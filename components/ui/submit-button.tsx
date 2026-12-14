"use client";

import { useFormStatus } from "react-dom";
import { buttonClass } from "./styles";

// Przycisk formularza blokowany na czas wysyłki: drugie dotknięcie nie wyśle formularza ponownie.
export function SubmitButton({
  children,
  pendingLabel,
  variant = "primary",
  size = "lg",
  disabled = false,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  variant?: "primary" | "secondary" | "danger" | "quietDanger" | "inverse";
  size?: "md" | "lg";
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending || disabled} aria-disabled={pending || disabled} className={buttonClass({ variant, size, block: true })}>
      {pending ? (
        <>
          <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </button>
  );
}
