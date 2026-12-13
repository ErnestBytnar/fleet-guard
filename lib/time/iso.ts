// Chwila z tekstu ISO 8601 z jawnym przesunięciem strefy („2026-11-07T10:15:00+01:00”, „…Z”), np. z pliku operatora
// kart (F5). Tekst bez strefy odrzucamy zamiast zgadywać (.claude/rules/app.md: zakaz `new Date('YYYY-MM-DD HH:mm')`).
// Dowolne przesunięcie jest poprawne: wskazuje jednoznaczną chwilę, niezależnie od strefy Europe/Warsaw.

export type OffsetDateTime =
  | { ok: true; instant: Date }
  // no_offset: data i godzina bez strefy; invalid: zły format albo nieistniejąca data lub godzina.
  | { ok: false; reason: "no_offset" | "invalid" };

const WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:(Z)|([+-])(\d{2}):(\d{2}))$/;
const WITHOUT_OFFSET = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?$/;

export function parseOffsetDateTime(text: string): OffsetDateTime {
  const match = WITH_OFFSET.exec(text);
  if (!match) return { ok: false, reason: WITHOUT_OFFSET.test(text) ? "no_offset" : "invalid" };

  const [y, mo, d, h, mi] = [1, 2, 3, 4, 5].map((i) => Number(match[i]));
  const s = Number(match[6] ?? "0");
  if ([y, mo, d, h, mi, s].some((n) => n === undefined || Number.isNaN(n))) return { ok: false, reason: "invalid" };
  if (h! > 23 || mi! > 59 || s > 59) return { ok: false, reason: "invalid" };

  const wall = Date.UTC(y!, mo! - 1, d!, h!, mi!, s);
  const check = new Date(wall);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo! - 1 || check.getUTCDate() !== d) {
    return { ok: false, reason: "invalid" };
  }

  let offset = 0;
  if (!match[7]) {
    const oh = Number(match[9]);
    const om = Number(match[10]);
    if (oh > 14 || om > 59) return { ok: false, reason: "invalid" };
    offset = (match[8] === "-" ? -1 : 1) * (oh * 60 + om);
  }
  return { ok: true, instant: new Date(wall - offset * 60_000) };
}
