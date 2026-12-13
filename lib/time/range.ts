// Zakresy tstzrange między aplikacją a PostgREST. Zawsze [) z obiema granicami (CHECK reservations_period_check).

export type Range = { start: Date; end: Date };

// Wyjście Postgresa: ["2026-11-02 07:00:00+00","2026-11-02 11:30:00+00"); granice mogą mieć ułamki sekund
// i przesunięcie z minutami. Znacznik bez strefy odrzucamy (nie zgadujemy strefy).
const BOUND_RE = /^"?(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?([+-]\d{2})(?::?(\d{2}))?"?$/;

function parseBound(raw: string): Date {
  const match = BOUND_RE.exec(raw.trim());
  if (!match) throw new Error("Niepoprawna granica zakresu czasu.");
  const fraction = match[3] ? match[3].slice(0, 4).padEnd(4, "0") : ".000";
  const iso = `${match[1]}T${match[2]}${fraction}${match[4]}:${match[5] ?? "00"}`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error("Niepoprawna granica zakresu czasu.");
  return date;
}

export function parseTstzRange(raw: string): Range {
  const value = raw.trim();
  if (!value.startsWith("[") || !value.endsWith(")")) throw new Error("Oczekiwano zakresu [).");
  const inner = value.slice(1, -1);
  const comma = inner.indexOf(",");
  if (comma < 0) throw new Error("Oczekiwano zakresu z dwiema granicami.");
  const start = parseBound(inner.slice(0, comma));
  const end = parseBound(inner.slice(comma + 1));
  return { start, end };
}

export function toTstzRange(start: Date, end: Date): string {
  return `[${start.toISOString()},${end.toISOString()})`;
}
