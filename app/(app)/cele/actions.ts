"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { validatePurposeName } from "@/lib/reservations/input";
import { createClient } from "@/lib/supabase/server";

export type PurposeState = { error: string } | { ok: string } | null;

// Moderacja listy celów (D-047) sesją admina. Granicą są RLS (zmiana tylko admin), ograniczenia nazwy i trigger
// (autor i chwila ukrycia); tu walidacja i czytelny komunikat. Ukrycie zamiast usuwania: rezerwacje zachowują tekst.
const Id = z.guid();

async function requireAdmin(): Promise<PurposeState> {
  const viewer = await getViewer();
  return viewer.role === "admin" ? null : { error: "Listą celów zarządza administrator." };
}

function done(message: string): PurposeState {
  revalidatePath("/cele");
  revalidatePath("/rezerwuj");
  return { ok: message };
}

export async function renamePurpose(_prev: PurposeState, formData: FormData): Promise<PurposeState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const id = Id.safeParse(formData.get("purposeId"));
  if (!id.success) return { error: "Nie znaleziono celu." };
  const name = validatePurposeName(String(formData.get("name") ?? ""));
  if (!name.ok) return { error: name.message };

  const supabase = await createClient();
  const { data, error } = await supabase.from("reservation_purposes").update({ name: name.name }).eq("id", id.data).select("id");
  if (error || !data?.length) {
    console.warn("purposes: rename failed", { code: error?.code ?? "no_rows" });
    return { error: error?.code === "23505" ? "Taki cel już jest na liście. Ukryj ten wpis zamiast zmieniać nazwę." : dbErrorMessage(error?.code) };
  }
  return done("Nazwa zapisana.");
}

export async function setPurposeHidden(_prev: PurposeState, formData: FormData): Promise<PurposeState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const id = Id.safeParse(formData.get("purposeId"));
  const hidden = z.enum(["0", "1"]).safeParse(formData.get("hidden"));
  if (!id.success || !hidden.success) return { error: "Nie znaleziono celu." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reservation_purposes")
    .update({ hidden_at: hidden.data === "1" ? new Date().toISOString() : null })
    .eq("id", id.data)
    .select("id");
  if (error || !data?.length) {
    console.warn("purposes: hide failed", { code: error?.code ?? "no_rows" });
    return { error: dbErrorMessage(error?.code) };
  }
  return done(hidden.data === "1" ? "Cel ukryty." : "Cel znowu na liście.");
}
