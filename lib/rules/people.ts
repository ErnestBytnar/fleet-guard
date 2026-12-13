import type { RelatedPerson, ReservationFacts } from "./types";

// Osoby powiązane z alertem (alert_people): ich rezerwacja jest w danych źródłowych. To nie wskazanie sprawcy
// (analiza §3–§4), tylko ślad, z czyich danych wynika alert; zakazuje też zamykania alertu we własnej sprawie (Z-07).

const active = (r: ReservationFacts, vehicleId: string) => r.vehicleId === vehicleId && r.status !== "cancelled";

// Zdarzenie bez rezerwacji: ostatnia rezerwacja auta przed nim i pierwsza po nim (kto oddał auto, kto je odebrał).
export function peopleAround(reservations: ReservationFacts[], vehicleId: string, instant: Date): RelatedPerson[] {
  const t = instant.getTime();
  let before: ReservationFacts | undefined;
  let after: ReservationFacts | undefined;
  for (const r of reservations) {
    if (!active(r, vehicleId)) continue;
    const start = r.start.getTime();
    if (start <= t && (!before || start > before.start.getTime())) before = r;
    if (start > t && (!after || start < after.start.getTime())) after = r;
  }
  return merge([
    ...(before ? [{ userId: before.userId, basis: "ostatnia rezerwacja auta przed zdarzeniem" }] : []),
    ...(after ? [{ userId: after.userId, basis: "następna rezerwacja auta po zdarzeniu" }] : []),
  ]);
}

// Okres (np. bilans baku): każda rezerwacja auta nachodząca na okres.
export function peopleDuring(reservations: ReservationFacts[], vehicleId: string, start: Date, end: Date): RelatedPerson[] {
  return merge(
    reservations
      .filter((r) => active(r, vehicleId) && r.start.getTime() <= end.getTime() && r.end.getTime() >= start.getTime())
      .map((r) => ({ userId: r.userId, basis: "rezerwacja auta w okresie alertu" })),
  );
}

// Jedna osoba raz; podstawy łączone (najwyżej 200 znaków, jak w bazie).
export function merge(people: RelatedPerson[]): RelatedPerson[] {
  const byUser = new Map<string, string[]>();
  for (const p of people) {
    const bases = byUser.get(p.userId) ?? [];
    if (!bases.includes(p.basis)) bases.push(p.basis);
    byUser.set(p.userId, bases);
  }
  return [...byUser].map(([userId, bases]) => ({ userId, basis: bases.join("; ").slice(0, 200) }));
}
