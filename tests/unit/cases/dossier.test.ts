import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { renderCasePdf, sha256Hex, type Dossier } from "@/lib/cases/dossier";
import { PdfWriter } from "@/lib/pdf/writer";
import { R04_PARAMS } from "@/lib/rules/r04-odometer-gap";

const fonts = {
  regular: readFileSync(join(process.cwd(), "lib/pdf/fonts/NotoSans-Regular.ttf")),
  bold: readFileSync(join(process.cwd(), "lib/pdf/fonts/NotoSans-Bold.ttf")),
};
const at = (s: string) => new Date(s);

function dossier(alerts = 1): Dossier {
  const alert = {
    id: "a1000000-0000-4000-8000-000000000001",
    ruleCode: "R-04",
    ruleVersion: 1,
    ruleParams: { gap_tolerance_km: 5 },
    start: at("2026-11-06T17:00:00Z"),
    end: at("2026-11-09T07:00:00Z"),
    explanation: "Luka licznika 330 km między zwrotem (odczyt r1) a wydaniem (odczyt r2). Zażółć gęślą jaźń → ≥ test.",
    evidence: {},
    status: "open" as const,
    createdAt: at("2026-11-20T10:00:00Z"),
    closedAt: null,
    closeComment: null,
    closedBy: null,
    vehicle: { id: "b1", name: "Skoda Octavia", plate: "RZ 1234A", kind: "ice" as const },
    people: [{ userId: "u1", basis: "zwrot auta przed luką licznika", name: "Łukasz Żółw" }],
  };
  return {
    case: { id: "5a000000-0000-4000-8000-000000000001", title: "Luka licznika Octavii", description: "Sprawdzić z kierowcą.", status: "open", createdAt: at("2026-11-21T08:00:00Z"), createdBy: "Admin Floty", closedAt: null, closedBy: null },
    export: { no: 7, generatedAt: at("2026-11-22T09:30:00Z"), generatedBy: "Admin Floty" },
    notes: [{ id: "n1", body: "Rozmowa zaplanowana na poniedziałek.", author: "Admin Floty", createdAt: at("2026-11-21T09:00:00Z") }],
    alerts: Array.from({ length: alerts }, () => ({
      alert,
      title: "Luka licznika między zwrotem a wydaniem",
      params: R04_PARAMS,
      sources: { usages: [], transactions: [], readings: [], drives: [], charges: [] },
      explanations: [{ id: "e1", userId: "u1", author: "Łukasz Żółw", body: "Auto stało pod domem.", createdAt: at("2026-11-21T10:00:00Z"), updatedAt: at("2026-11-21T10:00:00Z"), updatedAtRaw: "2026-11-21T10:00:00+00:00", seen: false }],
      timeline: [
        { key: "k1", source: "usage" as const, at: at("2026-11-06T17:00:00Z"), end: null, title: "Zwrot auta", detail: "licznik 45 100 km", person: "Łukasz Żółw", outside: false, gap: false, href: null },
        { key: "k2", source: "usage" as const, at: at("2026-11-09T07:00:00Z"), end: null, title: "Wydanie auta", detail: "licznik 45 430 km", person: null, outside: false, gap: true, href: null },
      ],
      timelineTruncated: false,
    })),
  };
}

describe("teczka sprawy w PDF (D-055)", () => {
  it("PDF z metadanymi, stronami i skrótem; inna treść = inny skrót", async () => {
    const { bytes, pages } = await renderCasePdf(fonts, dossier());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(pages);
    expect(doc.getTitle()).toBe("Teczka sprawy: Luka licznika Octavii (eksport nr 7)");
    expect(bytes.length).toBeLessThan(200_000); // podzbiór czcionek, nie całe pliki
    const again = await renderCasePdf(fonts, dossier());
    expect(sha256Hex(again.bytes)).toBe(sha256Hex(bytes)); // te same dane i data = ten sam plik
    const other = await renderCasePdf(fonts, { ...dossier(), export: { ...dossier().export, no: 8 } });
    expect(sha256Hex(other.bytes)).not.toBe(sha256Hex(bytes));
    expect(sha256Hex(bytes)).toMatch(/^[0-9a-f]{64}$/);
    if (process.env.PDF_PREVIEW) writeFileSync(process.env.PDF_PREVIEW, bytes);
  });

  it("wiele alertów: kolejne strony ze stopką", async () => {
    const { pages } = await renderCasePdf(fonts, dossier(12));
    expect(pages).toBeGreaterThan(2);
  });

  it("znaki spoza czcionki zamienione, długie słowo podzielone", async () => {
    const w = await PdfWriter.create(fonts, { title: "t", author: "a", created: at("2026-01-01T00:00:00Z") });
    expect(w.clean("a → b ≥ c\u0007 ą")).toBe("a -> b >= c ą");
    expect(w.clean("\u{1F600}")).toBe("?");
  });
});
