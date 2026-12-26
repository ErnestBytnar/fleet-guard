"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { CASE_PDF_MAX_BYTES, sha256Hex } from "@/lib/cases/dossier";
import { findExportBySha } from "@/lib/cases/queries";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";

// Teczki spraw (D-055). Wszystko sesją admina: RLS, granty kolumnowe i triggery w bazie pilnują roli, autora,
// otwartej sprawy i jednej otwartej sprawy na alert; tu walidacja i czytelne komunikaty.

export type CaseState = { error: string } | null;
export type VerifyState = { ok: true; match: string } | { ok: false; message: string } | null;

async function adminClient() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") return null;
  return createClient();
}

function dbMessage(code: string | undefined): string {
  if (code === "23505") return "Alert jest już w innej otwartej sprawie (albo w tej).";
  if (code === "42501") return "Sprawa jest zamknięta albo nie masz uprawnień.";
  if (code === "23514") return "Sprawdź długość pól.";
  return "Nie udało się zapisać. Spróbuj ponownie.";
}

const NewCase = z.object({
  title: z.string().trim().min(3, "Tytuł: co najmniej 3 znaki.").max(200, "Tytuł: najwyżej 200 znaków."),
  description: z.string().trim().max(4000, "Opis: najwyżej 4000 znaków."),
  alertId: z.guid().optional(),
});

export async function createCase(_prev: CaseState, formData: FormData): Promise<CaseState> {
  const supabase = await adminClient();
  if (!supabase) return { error: "Sprawy prowadzi administrator floty." };
  const input = NewCase.safeParse({
    title: formData.get("title") ?? "",
    description: formData.get("description") ?? "",
    alertId: formData.get("alertId") || undefined,
  });
  if (!input.success) return { error: input.error.issues[0]?.message ?? "Sprawdź pola." };
  const id = crypto.randomUUID();
  const { error } = await supabase.from("cases").insert({ id, title: input.data.title, description: input.data.description || null });
  if (error) {
    console.warn("cases: create failed", { code: error.code });
    return { error: dbMessage(error.code) };
  }
  let linked = true;
  if (input.data.alertId) {
    const link = await supabase.from("case_alerts").insert({ case_id: id, alert_id: input.data.alertId });
    if (link.error) console.warn("cases: link on create failed", { code: link.error.code });
    linked = !link.error;
  }
  revalidatePath("/sprawy");
  redirect(`/sprawy/${id}?zapisano=1${linked ? "" : "&alert=0"}`);
}

const Link = z.object({ caseId: z.guid(), alertId: z.guid(), back: z.enum(["sprawa", "alert"]) });

export async function addAlertToCase(_prev: CaseState, formData: FormData): Promise<CaseState> {
  const supabase = await adminClient();
  if (!supabase) return { error: "Sprawy prowadzi administrator floty." };
  const input = Link.safeParse({ caseId: formData.get("caseId"), alertId: formData.get("alertId"), back: formData.get("back") });
  if (!input.success) return { error: "Wybierz sprawę i alert." };
  const { error } = await supabase.from("case_alerts").insert({ case_id: input.data.caseId, alert_id: input.data.alertId });
  if (error) {
    console.warn("cases: add alert failed", { code: error.code });
    return { error: dbMessage(error.code) };
  }
  revalidatePath(`/sprawy/${input.data.caseId}`);
  redirect(input.data.back === "alert" ? `/alerty/${input.data.alertId}?sprawa=1` : `/sprawy/${input.data.caseId}?dodano=1`);
}

const Unlink = z.object({ caseId: z.guid(), linkId: z.guid() });

export async function removeAlertFromCase(_prev: CaseState, formData: FormData): Promise<CaseState> {
  const supabase = await adminClient();
  if (!supabase) return { error: "Sprawy prowadzi administrator floty." };
  const input = Unlink.safeParse({ caseId: formData.get("caseId"), linkId: formData.get("linkId") });
  if (!input.success) return { error: "Nieprawidłowy alert." };
  const { data, error } = await supabase.from("case_alerts").delete().eq("id", input.data.linkId).eq("case_id", input.data.caseId).select("id");
  if (error || !data?.length) return { error: error ? dbMessage(error.code) : "Sprawa jest zamknięta albo alertu już w niej nie ma." };
  revalidatePath(`/sprawy/${input.data.caseId}`);
  redirect(`/sprawy/${input.data.caseId}`);
}

const Note = z.object({ caseId: z.guid(), body: z.string().trim().min(1, "Napisz notatkę.").max(4000, "Notatka: najwyżej 4000 znaków.") });

export async function addCaseNote(_prev: CaseState, formData: FormData): Promise<CaseState> {
  const supabase = await adminClient();
  if (!supabase) return { error: "Sprawy prowadzi administrator floty." };
  const input = Note.safeParse({ caseId: formData.get("caseId"), body: formData.get("body") ?? "" });
  if (!input.success) return { error: input.error.issues[0]?.message ?? "Sprawdź notatkę." };
  const { error } = await supabase.from("case_notes").insert({ case_id: input.data.caseId, body: input.data.body });
  if (error) {
    console.warn("cases: note failed", { code: error.code });
    return { error: dbMessage(error.code) };
  }
  revalidatePath(`/sprawy/${input.data.caseId}`);
  redirect(`/sprawy/${input.data.caseId}?notatka=1`);
}

const Status = z.object({ caseId: z.guid(), status: z.enum(["open", "closed"]) });

export async function setCaseStatus(_prev: CaseState, formData: FormData): Promise<CaseState> {
  const supabase = await adminClient();
  if (!supabase) return { error: "Sprawy prowadzi administrator floty." };
  const input = Status.safeParse({ caseId: formData.get("caseId"), status: formData.get("status") });
  if (!input.success) return { error: "Nieprawidłowy stan." };
  const { data, error } = await supabase.from("cases").update({ status: input.data.status }).eq("id", input.data.caseId).select("id");
  if (error || !data?.length) {
    if (error) console.warn("cases: status failed", { code: error.code });
    return { error: error?.code === "23505" ? "Alert z tej sprawy jest w innej otwartej sprawie: najpierw go stamtąd usuń." : dbMessage(error?.code) };
  }
  revalidatePath("/sprawy");
  redirect(`/sprawy/${input.data.caseId}`);
}

// Weryfikacja PDF: skrót SHA-256 pliku porównany ze skrótami eksportów. Pliku nie zapisujemy ani nie logujemy.
export async function verifyCasePdf(_prev: VerifyState, formData: FormData): Promise<VerifyState> {
  const supabase = await adminClient();
  if (!supabase) return { ok: false, message: "Weryfikację wykonuje administrator floty." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Wybierz plik PDF." };
  if (file.size > CASE_PDF_MAX_BYTES) return { ok: false, message: "Plik ma ponad 3,5 MB: to nie jest eksport teczki z Fleet Guard." };
  const sha = sha256Hex(new Uint8Array(await file.arrayBuffer()));
  const match = await findExportBySha(supabase, sha);
  if (!match) return { ok: false, message: `Brak zgodności: plik nie jest żadnym eksportem teczki albo został zmieniony. Skrót pliku: ${sha}.` };
  return {
    ok: true,
    match: `Zgodny z eksportem nr ${match.no} z dnia ${formatDateTime(match.generatedAt)} (${match.generatedBy}), sprawa „${match.caseTitle}”. Skrót: ${sha}.`,
  };
}
