import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";
import { CASE_PDF_MAX_BYTES, renderCasePdf, sha256Hex } from "./dossier";
import { getCase, loadDossier } from "./queries";

// Eksport teczki do PDF (D-055) sesją admina: 1) wiersz case_exports (numer i czas nadaje baza, autor z sesji),
// 2) PDF z danych widocznych dla admina, 3) skrót SHA-256 i liczba stron zapisane w tym wierszu (dziennik zmian)
// przez serwer, 4) dopiero potem plik do przeglądarki. Pliku nie przechowujemy. Błąd po kroku 1 zostawia eksport „nieukończony”.

type Supabase = Awaited<ReturnType<typeof createClient>>;

let fonts: Promise<{ regular: Uint8Array; bold: Uint8Array }> | null = null;
function loadFonts() {
  // Pliki dołączone do funkcji serwera przez outputFileTracingIncludes w next.config.ts.
  const dir = join(process.cwd(), "lib/pdf/fonts");
  fonts ??= Promise.all([readFile(join(dir, "NotoSans-Regular.ttf")), readFile(join(dir, "NotoSans-Bold.ttf"))]).then(([regular, bold]) => ({ regular, bold }));
  return fonts;
}

export type CaseExportResult =
  | { ok: true; bytes: Uint8Array; fileName: string; no: number; sha256: string }
  | { ok: false; status: number; message: string };

export async function exportCasePdf(supabase: Supabase, caseId: string, generatedBy: string, generatedById: string): Promise<CaseExportResult> {
  const detail = await getCase(supabase, caseId);
  if (!detail) return { ok: false, status: 404, message: "Nie ma takiej sprawy." };
  if (detail.alertLinks.length === 0) return { ok: false, status: 400, message: "Sprawa nie ma alertów: dodaj alert przed eksportem." };

  const started = await supabase.from("case_exports").insert({ case_id: caseId }).select("id, export_no, generated_at").single();
  if (started.error || !started.data) {
    console.warn("cases: export start failed", { code: started.error?.code });
    return { ok: false, status: 403, message: "Nie udało się rozpocząć eksportu." };
  }
  const row = started.data as { id: string; export_no: number; generated_at: string };
  const dossier = await loadDossier(supabase, detail, { no: row.export_no, generatedAt: new Date(row.generated_at), generatedBy });
  const { bytes, pages } = await renderCasePdf(await loadFonts(), dossier);
  if (bytes.length > CASE_PDF_MAX_BYTES) {
    return { ok: false, status: 413, message: "Teczka jest za duża do jednego pliku (limit 3,5 MB). Podziel sprawę." };
  }
  const sha256 = sha256Hex(bytes);
  // Klucz secret (D-061, S-1): skrót zapisuje tylko serwer, który sam policzył go z wygenerowanego pliku. Sesją admina
  // dałoby się przez REST zapisać skrót podrobionego pliku i weryfikacja potwierdziłaby fałszywkę. Funkcja bazy
  // sprawdza, że eksport jest nieukończony i należy do tego admina (wiersz utworzony wyżej jego sesją).
  const admin = createAdminClient();
  const done = admin
    ? await admin.rpc("complete_case_export", { p_export_id: row.id, p_generated_by: generatedById, p_sha256: sha256, p_pages: pages })
    : { error: { code: "not_configured" } };
  if (done.error) {
    console.warn("cases: export hash failed", { code: done.error.code });
    return { ok: false, status: 500, message: "Nie udało się zapisać skrótu eksportu; plik nie został wydany." };
  }
  return { ok: true, bytes, fileName: `teczka-${caseId.slice(0, 8)}-eksport-${row.export_no}.pdf`, no: row.export_no, sha256 };
}
