"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { GENERIC_ERROR } from "@/lib/reservations/errors";
import { createClient } from "@/lib/supabase/server";

// Zaproszenia z rolą i zmiany kont. Granicą jest baza: admin_invite, admin_revoke_invitation, admin_set_role
// i admin_set_active sprawdzają rolę aktywnego admina, zakaz zmiany własnego konta i ostatniego admina (Z-01,
// Z-17, Z-18) i zapisują ślad w dzienniku. Tu tylko walidacja wejścia i komunikat.

export type ActionState = { error: string } | null;

const RoleInput = z.enum(["employee", "accounting", "admin"], { error: "Wybierz rolę." });

const InviteForm = z.object({
  email: z
    .string({ error: "Podaj adres e-mail." })
    .trim()
    .toLowerCase()
    .max(320, { error: "Adres jest za długi." })
    .pipe(z.email({ error: "Nieprawidłowy adres e-mail." })),
  role: RoleInput,
  days: z.coerce.number({ error: "Ważność: od 1 do 30 dni." }).int().min(1, { error: "Ważność: od 1 do 30 dni." }).max(30, { error: "Ważność: od 1 do 30 dni." }),
});

const IdForm = z.object({ id: z.guid({ error: "Nie znaleziono wpisu." }) });
const RoleForm = IdForm.extend({ role: RoleInput });
const ActiveForm = IdForm.extend({ active: z.enum(["true", "false"]).transform((v) => v === "true") });

function message(code: string | undefined, conflict: string): string {
  if (code === "23505") return conflict;
  if (code === "22023") return "Sprawdź wpisane wartości.";
  if (code === "P0002") return "Nie znaleziono wpisu. Odśwież stronę.";
  if (code === "42501") return "Tej zmiany nie można zapisać: własne konto, konto startowe, ostatni aktywny administrator albo brak uprawnień.";
  return GENERIC_ERROR;
}

const NOT_ADMIN = { error: "Konta i zaproszenia zmienia tylko administrator." };

// Id zalogowanego admina albo null (wygoda: komunikat zamiast błędu bazy; uprawnienia sprawdza funkcja w bazie).
async function adminId(): Promise<string | null> {
  const viewer = await getViewer();
  return viewer.role === "admin" ? viewer.id : null;
}

function done(flag: string): never {
  revalidatePath("/uzytkownicy");
  redirect(`/uzytkownicy?${flag}=1`);
}

export async function inviteUser(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await adminId();
  if (!admin) return NOT_ADMIN;
  const form = InviteForm.safeParse({ email: formData.get("email") ?? "", role: formData.get("role"), days: formData.get("days") ?? "7" });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź wpisane wartości." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_invite", { p_email: form.data.email, p_role: form.data.role, p_valid_days: form.data.days });
  if (error) {
    console.warn("admin: admin_invite failed", { code: error.code });
    return { error: message(error.code, "Ten adres ma już konto (zmień jego rolę niżej) albo ważne zaproszenie.") };
  }
  done("zaproszono");
}

export async function revokeInvitation(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await adminId();
  if (!admin) return NOT_ADMIN;
  const form = IdForm.safeParse({ id: formData.get("id") });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Nie znaleziono wpisu." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_revoke_invitation", { p_invitation_id: form.data.id });
  if (error) {
    console.warn("admin: admin_revoke_invitation failed", { code: error.code });
    return { error: error.code === "P0002" ? "To zaproszenie jest już wykorzystane, unieważnione albo nie istnieje." : message(error.code, GENERIC_ERROR) };
  }
  done("uniewazniono");
}

export async function setRole(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await adminId();
  if (!admin) return NOT_ADMIN;
  const form = RoleForm.safeParse({ id: formData.get("id"), role: formData.get("role") });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź wpisane wartości." };
  if (form.data.id === admin) return { error: "Nie można zmienić własnej roli." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_role", { p_user_id: form.data.id, p_role: form.data.role });
  if (error) {
    console.warn("admin: admin_set_role failed", { code: error.code });
    return { error: message(error.code, GENERIC_ERROR) };
  }
  done("rola");
}

export async function setActive(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await adminId();
  if (!admin) return NOT_ADMIN;
  const form = ActiveForm.safeParse({ id: formData.get("id"), active: formData.get("active") });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź wpisane wartości." };
  if (form.data.id === admin) return { error: "Nie można wyłączyć własnego konta." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_active", { p_user_id: form.data.id, p_active: form.data.active });
  if (error) {
    console.warn("admin: admin_set_active failed", { code: error.code });
    return { error: message(error.code, GENERIC_ERROR) };
  }
  done(form.data.active ? "wlaczono" : "wylaczono");
}
