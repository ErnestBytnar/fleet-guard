"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { createClient } from "@/lib/supabase/server";
import { PHOTO_MAX_BYTES, sniffPhoto, vehicleColumns, VehicleForm } from "@/lib/vehicles/input";
import { PHOTO_BUCKET } from "@/lib/vehicles/queries";
import { stripPhotoMetadata } from "@/lib/vehicles/strip-metadata";

export type VehicleState = { error: string } | null;

// Zarządzanie autami (D-044) sesją admina. Granicą są RLS (zapis aut tylko admin), CHECK-i, unikalny numer, trigger
// dezaktywacji (FG031) i polityki Storage (zapis zdjęć tylko admin); tu walidacja i czytelny komunikat.

const VehicleId = z.guid();
const FIELDS = ["plate", "name", "bodyType", "kind", "tank", "consumption", "price"] as const;

async function requireAdmin(): Promise<VehicleState> {
  const viewer = await getViewer();
  return viewer.role === "admin" ? null : { error: "Autami zarządza administrator." };
}

function message(code: string | undefined): string {
  return code === "23505" ? "Auto z tym numerem rejestracyjnym już istnieje." : dbErrorMessage(code);
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

// Zdjęcie: nowy obiekt pod nową nazwą, potem ścieżka w aucie, na końcu usunięcie starego (jedno zdjęcie na auto).
async function savePhoto(supabase: Supabase, vehicleId: string, file: File, oldPath: string | null): Promise<VehicleState> {
  if (file.size > PHOTO_MAX_BYTES) return { error: "Zdjęcie: najwyżej 3 MB." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffPhoto(bytes);
  if (!type) return { error: "Zdjęcie: tylko JPG, PNG albo WebP." };
  // S-1: bez EXIF (GPS, czas, model telefonu), XMP i komentarzy; zdjęcie czyta każdy aktywny członek.
  const clean = stripPhotoMetadata(bytes, type.ext);
  if (!clean) return { error: "Nie udało się odczytać zdjęcia. Zapisz je ponownie jako JPG albo PNG i spróbuj jeszcze raz." };

  const path = `${vehicleId}/${randomUUID()}.${type.ext}`;
  const uploaded = await supabase.storage.from(PHOTO_BUCKET).upload(path, clean, { contentType: type.mime, upsert: false });
  if (uploaded.error) {
    console.warn("vehicles: photo upload failed", { code: uploaded.error.name });
    return { error: "Nie udało się zapisać zdjęcia. Spróbuj ponownie." };
  }
  const { error } = await supabase.from("vehicles").update({ photo_path: path }).eq("id", vehicleId);
  if (error) {
    await supabase.storage.from(PHOTO_BUCKET).remove([path]);
    console.warn("vehicles: photo path update failed", { code: error.code });
    return { error: message(error.code) };
  }
  if (oldPath) {
    const removed = await supabase.storage.from(PHOTO_BUCKET).remove([oldPath]);
    if (removed.error) console.warn("vehicles: old photo remove failed", { code: removed.error.name });
  }
  return null;
}

function photoFrom(formData: FormData): File | null {
  const file = formData.get("photo");
  return file instanceof File && file.size > 0 ? file : null;
}

function done(id: string, flag: string): never {
  revalidatePath("/auta");
  revalidatePath("/rezerwuj");
  revalidatePath("/zajetosc");
  redirect(`/auta/${id}?${flag}=1`);
}

export async function createVehicle(_prev: VehicleState, formData: FormData): Promise<VehicleState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const form = VehicleForm.safeParse(Object.fromEntries(FIELDS.map((k) => [k, formData.get(k) ?? undefined])));
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź formularz." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("vehicles")
    .insert({ ...vehicleColumns(form.data), kind: form.data.kind })
    .select("id")
    .single();
  if (error || !data) {
    console.warn("vehicles: insert failed", { code: error?.code ?? "no_data" });
    return { error: message(error?.code) };
  }
  const photo = photoFrom(formData);
  if (photo) {
    const failed = await savePhoto(supabase, data.id, photo, null);
    if (failed) redirect(`/auta/${data.id}?zapisano=1&zdjecie=blad`);
  }
  done(data.id, "zapisano");
}

export async function updateVehicle(_prev: VehicleState, formData: FormData): Promise<VehicleState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const id = VehicleId.safeParse(formData.get("vehicleId"));
  if (!id.success) return { error: "Nie znaleziono auta." };

  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from("vehicles").select("kind, photo_path").eq("id", id.data).maybeSingle();
  if (readError || !current) return { error: "Nie znaleziono auta." };
  // Rodzaj napędu nie zmienia się po dodaniu auta: bierzemy go z bazy, nie z formularza.
  const form = VehicleForm.safeParse({ ...Object.fromEntries(FIELDS.map((k) => [k, formData.get(k) ?? undefined])), kind: current.kind });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź formularz." };

  const { data: updated, error } = await supabase.from("vehicles").update(vehicleColumns(form.data)).eq("id", id.data).select("id");
  if (error || !updated?.length) {
    console.warn("vehicles: update failed", { code: error?.code ?? "no_rows" });
    return { error: error ? message(error.code) : "Nie masz uprawnień do tej operacji." };
  }
  const photo = photoFrom(formData);
  if (photo) {
    const failed = await savePhoto(supabase, id.data, photo, typeof current.photo_path === "string" ? current.photo_path : null);
    // F-8: dane auta już zapisane; ten sam komunikat co przy dodawaniu („zapisano, zdjęcia nie”).
    if (failed) redirect(`/auta/${id.data}?zapisano=1&zdjecie=blad`);
  }
  done(id.data, "zapisano");
}

export async function setVehicleActive(_prev: VehicleState, formData: FormData): Promise<VehicleState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const id = VehicleId.safeParse(formData.get("vehicleId"));
  const active = z.enum(["0", "1"]).safeParse(formData.get("active"));
  if (!id.success || !active.success) return { error: "Nie znaleziono auta." };

  const supabase = await createClient();
  const { data, error } = await supabase.from("vehicles").update({ is_active: active.data === "1" }).eq("id", id.data).select("id");
  if (error || !data?.length) {
    console.warn("vehicles: set active failed", { code: error?.code ?? "no_rows" });
    return { error: error ? message(error.code) : "Nie masz uprawnień do tej operacji." };
  }
  done(id.data, active.data === "1" ? "aktywowano" : "wylaczono");
}
