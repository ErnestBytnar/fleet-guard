import { createHash } from "node:crypto";
import type { AlertExplanation } from "@/lib/alerts/explanations";
import type { AlertRow, AlertSources } from "@/lib/alerts/queries";
import { PdfWriter, type PdfFonts } from "@/lib/pdf/writer";
import { formatParam, type ParamSpec } from "@/lib/rules/params";
import type { TimelineEvent } from "@/lib/timeline/build";
import { formatDateTime } from "@/lib/time";

// Treść teczki sprawy w PDF (D-055). Czysta funkcja: dane (zebrane sesją admina, RLS) → bajty PDF i liczba stron.
// Bez danych spoza sprawy; teksty neutralne („Alert nie wskazuje winnego”).

export const CASE_PDF_MAX_BYTES = 3_500_000; // = limit weryfikacji; większego pliku nie wydajemy
export const CASE_MAX_ALERTS = 50;
const TIMELINE_MAX_EVENTS = 150;

export type CaseInfo = {
  id: string;
  title: string;
  description: string | null;
  status: "open" | "closed";
  createdAt: Date;
  createdBy: string;
  closedAt: Date | null;
  closedBy: string | null;
};
export type CaseNote = { id: string; body: string; author: string; createdAt: Date };
export type DossierAlert = {
  alert: AlertRow;
  title: string;
  params: readonly ParamSpec[];
  sources: AlertSources;
  explanations: AlertExplanation[];
  timeline: TimelineEvent[];
  timelineTruncated: boolean;
};
export type Dossier = {
  case: CaseInfo;
  export: { no: number; generatedAt: Date; generatedBy: string };
  notes: CaseNote[];
  alerts: DossierAlert[];
};

const nf = (digits: number) => new Intl.NumberFormat("pl-PL", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const km = (v: number | null) => (v === null ? "—" : `${nf(0).format(v)} km`);
const STATUS = { open: "otwarta", closed: "zamknięta" } as const;
const ALERT_STATUS = { open: "otwarty", closed: "zamknięty" } as const;
const SOURCE_LABELS: Record<TimelineEvent["source"], string> = {
  reservation: "rezerwacja",
  usage: "wydanie",
  fuel: "karta",
  tesla: "Tesla",
  alert: "alert",
  audit: "dziennik",
};

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export const NOT_GUILT =
  "Alert dotyczy auta i okresu: wskazuje rozbieżność w danych, nie winnego. Osoba powiązana to osoba, której rezerwacja albo wpis występuje w danych alertu.";

function alertSection(w: PdfWriter, item: DossierAlert, index: number, total: number) {
  const a = item.alert;
  w.rule();
  w.heading(`Alert ${index} z ${total}: ${a.ruleCode} · ${item.title}`, 2);
  w.field("Auto", `${a.vehicle.name} ${a.vehicle.plate}`);
  w.field("Okres", `${formatDateTime(a.start)} – ${formatDateTime(a.end)}`);
  w.field("Reguła", `${a.ruleCode}, wersja ${a.ruleVersion}`);
  if (item.params.length > 0) {
    w.field("Progi", item.params.map((p) => `${p.label}: ${formatParam(p, a.ruleParams[p.key] ?? p.default)}`).join("; "));
  }
  w.field("Stan", a.status === "closed" && a.closedAt ? `zamknięty ${formatDateTime(a.closedAt)}${a.closedBy ? `, ${a.closedBy}` : ""}` : ALERT_STATUS[a.status]);
  w.field("Utworzony", formatDateTime(a.createdAt));
  w.text("Wyjaśnienie reguły", { bold: true, size: 10, gapAfter: 1 });
  w.text(a.explanation);
  if (a.closeComment) {
    w.text("Komentarz zamknięcia", { bold: true, size: 10, gapAfter: 1 });
    w.text(a.closeComment);
  }

  const s = item.sources;
  const sourceLines = [
    ...s.transactions.map(
      (t) => `Transakcja ${t.id}: ${formatDateTime(t.occurred_at)}, ${t.station}, karta …${t.card_last4}, ${nf(2).format(t.liters)} l, ${nf(2).format(t.amount_pln)} zł`,
    ),
    ...s.readings.map(
      (r) => `Odczyt ${r.id}: ${formatDateTime(r.read_at)}, ${km(r.km)}, ${r.source === "manual" ? "wpis" : "Tesla API"}${r.recordedBy ? `, ${r.recordedBy}` : ""}${r.voided_at ? " (unieważniony)" : ""}`,
    ),
    ...s.usages.map(
      (u) =>
        `Wydanie ${u.id}: ${formatDateTime(u.checkedOutAt)} – ${u.checkedInAt ? formatDateTime(u.checkedInAt) : "nie zwrócono"}, koniec rezerwacji ${formatDateTime(u.reservationEnd)}${u.returnedBy ? `, zwrot wpisał(a) ${u.returnedBy}` : ""}${u.adminReason ? `, powód: ${u.adminReason}` : ""}`,
    ),
    ...s.drives.map((d) => `Przejazd ${d.external_id}: ${formatDateTime(d.started_at)} – ${formatDateTime(d.ended_at)}, ${km(d.distance_km)}`),
    ...s.charges.map(
      (c) => `Ładowanie ${c.external_id}: ${formatDateTime(c.started_at)}, ${nf(1).format(c.energy_kwh)} kWh, ${c.charger_type === "company" ? "firmowa" : c.charger_type}`,
    ),
  ];
  w.text("Dane źródłowe", { bold: true, size: 10, gapAfter: 1 });
  if (sourceLines.length === 0) w.text("Brak wskazanych wierszy.", { color: "muted" });
  for (const line of sourceLines) w.text(`• ${line}`, { size: 9, indent: 8, gapAfter: 1 });

  w.text("Osoby powiązane", { bold: true, size: 10, gapAfter: 1 });
  if (a.people.length === 0) w.text("Brak.", { color: "muted" });
  for (const p of a.people) w.text(`• ${p.name ?? "konto usunięte"}: ${p.basis}`, { size: 9, indent: 8, gapAfter: 1 });

  w.text("Wyjaśnienia osób powiązanych", { bold: true, size: 10, gapAfter: 1 });
  if (item.explanations.length === 0) w.text("Brak.", { color: "muted" });
  for (const e of item.explanations) {
    w.text(`${e.author}, ${formatDateTime(e.updatedAt)}${e.seen ? "" : " (nieprzeczytane)"}`, { size: 9, color: "muted", indent: 8, gapAfter: 0 });
    w.text(e.body, { size: 9, indent: 8 });
  }

  w.text("Oś czasu auta (okres alertu ±1 dzień)", { bold: true, size: 10, gapAfter: 1 });
  const events = item.timeline.slice(0, TIMELINE_MAX_EVENTS);
  if (events.length === 0) w.text("Brak zdarzeń.", { color: "muted" });
  for (const e of events) {
    const flags = [e.outside ? "POZA REZERWACJĄ" : null, e.gap ? "LUKA LICZNIKA" : null].filter(Boolean).join(", ");
    const tail = [e.detail, e.person].filter(Boolean).join(" · ");
    w.text(`${formatDateTime(e.at)} [${SOURCE_LABELS[e.source]}] ${e.title}${tail ? ` — ${tail}` : ""}${flags ? ` — ${flags}` : ""}`, {
      size: 8.5,
      indent: 8,
      gapAfter: 1,
    });
  }
  if (item.timeline.length > TIMELINE_MAX_EVENTS || item.timelineTruncated) {
    w.text(`Pokazano ${events.length} zdarzeń; pełna oś czasu w aplikacji.`, { size: 8.5, color: "muted", indent: 8 });
  }
}

export async function renderCasePdf(fonts: PdfFonts, d: Dossier): Promise<{ bytes: Uint8Array; pages: number }> {
  const w = await PdfWriter.create(fonts, {
    title: `Teczka sprawy: ${d.case.title} (eksport nr ${d.export.no})`,
    author: d.export.generatedBy,
    created: d.export.generatedAt,
  });
  w.text("Fleet Guard · teczka sprawy", { size: 9, color: "muted", gapAfter: 2 });
  w.heading(d.case.title, 1);
  w.field("Numer eksportu", String(d.export.no));
  w.field("Wygenerowano", `${formatDateTime(d.export.generatedAt)}, ${d.export.generatedBy}`);
  w.field("Sprawa", `${STATUS[d.case.status]}; założona ${formatDateTime(d.case.createdAt)}, ${d.case.createdBy}${d.case.closedAt ? `; zamknięta ${formatDateTime(d.case.closedAt)}${d.case.closedBy ? `, ${d.case.closedBy}` : ""}` : ""}`);
  w.field("Identyfikator", d.case.id);
  w.field("Alerty", String(d.alerts.length));
  if (d.case.description) {
    w.text("Opis", { bold: true, size: 10, gapAfter: 1 });
    w.text(d.case.description);
  }
  w.box(NOT_GUILT);

  w.heading("Notatki", 2);
  if (d.notes.length === 0) w.text("Brak notatek.", { color: "muted" });
  for (const n of d.notes) {
    w.text(`${formatDateTime(n.createdAt)}, ${n.author}`, { size: 9, color: "muted", gapAfter: 0 });
    w.text(n.body);
  }

  d.alerts.forEach((item, i) => alertSection(w, item, i + 1, d.alerts.length));

  w.rule();
  w.text(
    "Weryfikacja: skrót SHA-256 tego pliku zapisano w dzienniku zmian przy eksporcie. Zgodność pliku sprawdzisz w Fleet Guard: Sprawy → Weryfikacja PDF. Każda zmiana pliku (także ponowny zapis w innym programie) daje inny skrót.",
    { size: 8.5, color: "muted" },
  );
  return w.finish((page, pages) => `Fleet Guard · teczka ${d.case.id.slice(0, 8)} · eksport nr ${d.export.no} · ${formatDateTime(d.export.generatedAt)} · strona ${page} z ${pages}`);
}
