"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { dbErrorMessage } from "@/lib/reservations/errors";
import { createClient } from "@/lib/supabase/server";
import { warsawDate } from "@/lib/time";
import { PHOTO_MAX_BYTES, PriceEntryForm, sniffPhoto, vehicleColumns, VehicleForm } from "@/lib/vehicles/input";
import { CardLast4, ParkingForm } from "@/lib/vehicles/parking";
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

// ---------------------------------------------------------------------------------------------------------------------
// Karty paliwowe i miejsce postoju (ulepszenie 4, F-3). RLS: zapis kart i aut tylko admin; unikalność (auto, karta).
// ---------------------------------------------------------------------------------------------------------------------

export type CardState = { error: string } | { ok: string } | null;

export async function addFuelCard(_prev: CardState, formData: FormData): Promise<CardState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const id = VehicleId.safeParse(formData.get("vehicleId"));
  const last4 = CardLast4.safeParse(formData.get("last4") ?? "");
  if (!id.success) return { error: "Nie znaleziono auta." };
  if (!last4.success) return { error: last4.error.issues[0]?.message ?? "Karta: 4 ostatnie cyfry." };

  const supabase = await createClient();
  const { error } = await supabase.from("fuel_cards").insert({ vehicle_id: id.data, last4: last4.data });
  if (error) {
    console.warn("vehicles: card insert failed", { code: error.code });
    return { error: error.code === "23505" ? "Ta karta jest już przypisana do tego auta (włącz ją niżej)." : dbErrorMessage(error.code) };
  }
  revalidatePath("/auta");
  revalidatePath(`/auta/${id.data}`);
  return { ok: `Karta …${last4.data} dodana. Kolejne tankowania nią nie dadzą alertu „karta spoza systemu”.` };
}

export async function setFuelCardActive(_prev: CardState, formData: FormData): Promise<CardState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const vehicleId = VehicleId.safeParse(formData.get("vehicleId"));
  const cardId = z.guid().safeParse(formData.get("cardId"));
  const active = z.enum(["0", "1"]).safeParse(formData.get("active"));
  if (!vehicleId.success || !cardId.success || !active.success) return { error: "Nie znaleziono karty." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fuel_cards")
    .update({ is_active: active.data === "1" })
    .eq("id", cardId.data)
    .eq("vehicle_id", vehicleId.data)
    .select("id");
  if (error || !data?.length) {
    console.warn("vehicles: card update failed", { code: error?.code ?? "no_rows" });
    return { error: dbErrorMessage(error?.code) };
  }
  revalidatePath("/auta");
  revalidatePath(`/auta/${vehicleId.data}`);
  return { ok: active.data === "1" ? "Karta włączona." : "Karta wyłączona: tankowanie nią da alert do sprawdzenia." };
}

export async function saveParking(_prev: CardState, formData: FormData): Promise<CardState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const id = VehicleId.safeParse(formData.get("vehicleId"));
  if (!id.success) return { error: "Nie znaleziono auta." };
  const clear = formData.get("clear") === "1";
  const form = clear ? null : ParkingForm.safeParse({ label: formData.get("label") ?? "", location: formData.get("location") ?? "" });
  if (form && !form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź miejsce postoju." };

  const supabase = await createClient();
  const values = form?.success
    ? { parking_label: form.data.label, parking_lat: form.data.location.lat, parking_lng: form.data.location.lng }
    : { parking_label: null, parking_lat: null, parking_lng: null };
  const { data, error } = await supabase.from("vehicles").update(values).eq("id", id.data).select("id");
  if (error || !data?.length) {
    console.warn("vehicles: parking update failed", { code: error?.code ?? "no_rows" });
    return { error: dbErrorMessage(error?.code) };
  }
  revalidatePath("/auta");
  revalidatePath(`/auta/${id.data}`);
  revalidatePath("/rezerwuj");
  return { ok: clear ? "Miejsce postoju usunięte." : "Miejsce postoju zapisane: formularz rezerwacji pokaże mapę." };
}

// ---------------------------------------------------------------------------------------------------------------------
// Historia cen (D-049): cena od dnia. Baza ustawia cenę bieżącą auta, gdy wpis obowiązuje dziś.
// ---------------------------------------------------------------------------------------------------------------------

function revalidatePrices(vehicleId: string) {
  revalidatePath("/auta");
  revalidatePath(`/auta/${vehicleId}`);
  revalidatePath("/raporty");
}

export async function addVehiclePrice(_prev: CardState, formData: FormData): Promise<CardState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const id = VehicleId.safeParse(formData.get("vehicleId"));
  if (!id.success) return { error: "Nie znaleziono auta." };
  const form = PriceEntryForm(warsawDate(new Date())).safeParse({ price: formData.get("price") ?? "", validFrom: formData.get("validFrom") ?? "" });
  if (!form.success) return { error: form.error.issues[0]?.message ?? "Sprawdź cenę i datę." };

  const supabase = await createClient();
  const { error } = await supabase.from("vehicle_prices").insert({ vehicle_id: id.data, price_pln: form.data.price, valid_from: form.data.validFrom });
  if (error?.code === "23505") {
    // Na ten dzień jest już cena: poprawka zamiast drugiego wpisu.
    const { data, error: updateError } = await supabase
      .from("vehicle_prices")
      .update({ price_pln: form.data.price })
      .eq("vehicle_id", id.data)
      .eq("valid_from", form.data.validFrom)
      .select("id");
    if (updateError || !data?.length) {
      console.warn("vehicles: price update failed", { code: updateError?.code ?? "no_rows" });
      return { error: dbErrorMessage(updateError?.code) };
    }
  } else if (error) {
    console.warn("vehicles: price insert failed", { code: error.code });
    return { error: dbErrorMessage(error.code) };
  }
  revalidatePrices(id.data);
  return { ok: "Cena zapisana. Raport kosztów liczy użycia od tego dnia po nowej cenie." };
}

export async function deleteVehiclePrice(_prev: CardState, formData: FormData): Promise<CardState> {
  const denied = await requireAdmin();
  if (denied) return denied;
  const vehicleId = VehicleId.safeParse(formData.get("vehicleId"));
  const priceId = z.guid().safeParse(formData.get("priceId"));
  if (!vehicleId.success || !priceId.success) return { error: "Nie znaleziono wpisu." };

  const supabase = await createClient();
  const { count } = await supabase.from("vehicle_prices").select("id", { count: "exact", head: true }).eq("vehicle_id", vehicleId.data);
  if ((count ?? 0) <= 1) return { error: "To jedyna cena auta: zmień ją zamiast usuwać." };
  const { data, error } = await supabase.from("vehicle_prices").delete().eq("id", priceId.data).eq("vehicle_id", vehicleId.data).select("id");
  if (error || !data?.length) {
    console.warn("vehicles: price delete failed", { code: error?.code ?? "no_rows" });
    return { error: dbErrorMessage(error?.code) };
  }
  revalidatePrices(vehicleId.data);
  return { ok: "Wpis usunięty." };
}
