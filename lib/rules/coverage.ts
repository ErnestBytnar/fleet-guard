// Pokrycie zdarzenia rezerwacją (D-032, Z-06): wspólne dla R-02, R-06, R-07, R-08 i przypisania zdarzeń w F5–F7
// (ta sama zasada w SQL: private.covering_reservation). Rezerwacja pokrywa zdarzenie (tankowanie, przejazd,
// ładowanie), gdy:
// - dotyczy tego auta i nie jest anulowana;
// - zdarzenie mieści się w okresie poszerzonym o tolerancję ±30 min (tankowanie przed wyjazdem, po powrocie) ALBO
//   w rzeczywistym przedziale użycia wydanie–zwrot (spóźniony zwrot nie wydłuża okresu; auto niezwrócone: bez
//   końca; SECURITY.md I3);
// - okres ustawiono (period_set_at) WCZEŚNIEJ niż zdarzenie, bez tolerancji: rezerwacja dopisana albo przesunięta
//   po zdarzeniu go nie „przykrywa”, nawet gdy pracownik zmieści się w tolerancji rezerwacji wstecz (15 min).

export const COVERAGE_TOLERANCE_MS = 30 * 60_000;

export type CoverageReservation = {
  id: string;
  vehicleId: string;
  start: Date;
  end: Date; // koniec okresu [start, end), po wcześniejszym zwrocie skrócony
  periodSetAt: Date;
  status: "booked" | "in_use" | "returned" | "cancelled";
  // Rzeczywisty przedział użycia (wydanie, zwrot; null: auto niezwrócone). Brak pola: rezerwacja bez wydania.
  usage?: { start: Date; end: Date | null };
};

function inUsage(reservation: CoverageReservation, t: number): boolean {
  const u = reservation.usage;
  return Boolean(u && t >= u.start.getTime() && (u.end === null || t < u.end.getTime()));
}

export function coversEvent(reservation: CoverageReservation, vehicleId: string, eventAt: Date): boolean {
  const t = eventAt.getTime();
  return (
    reservation.vehicleId === vehicleId &&
    reservation.status !== "cancelled" &&
    reservation.periodSetAt.getTime() < t &&
    ((t >= reservation.start.getTime() - COVERAGE_TOLERANCE_MS && t < reservation.end.getTime() + COVERAGE_TOLERANCE_MS) ||
      inUsage(reservation, t))
  );
}

// Przedział użycia z rejestru wydań i zwrotów dopisany do rezerwacji (evaluate() robi to przed regułami).
export function attachUsage<R extends CoverageReservation>(
  reservations: R[],
  usages: readonly { reservationId: string; checkedOutAt: Date; checkedInAt: Date | null }[],
): R[] {
  const byReservation = new Map(usages.map((u) => [u.reservationId, u]));
  return reservations.map((r) => {
    const u = byReservation.get(r.id);
    return u ? { ...r, usage: { start: u.checkedOutAt, end: u.checkedInAt } } : r;
  });
}

export function coveringReservations<R extends CoverageReservation>(reservations: R[], vehicleId: string, eventAt: Date): R[] {
  return reservations.filter((r) => coversEvent(r, vehicleId, eventAt));
}

// Zdarzenie trwające (przejazd): pokrywa je jedna rezerwacja od początku do końca, z tą samą tolerancją.
export function coversInterval(reservation: CoverageReservation, vehicleId: string, start: Date, end: Date): boolean {
  return coversEvent(reservation, vehicleId, start) && coversEvent(reservation, vehicleId, end);
}
