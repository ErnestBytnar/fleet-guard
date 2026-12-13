// Pokrycie zdarzenia rezerwacją (D-032, Z-06): wspólne dla R-02, R-06, R-07, R-08 i przypisania zdarzeń w F5–F7
// (ta sama zasada w SQL: private.covering_reservation). Rezerwacja pokrywa zdarzenie (tankowanie, przejazd,
// ładowanie), gdy:
// - dotyczy tego auta i nie jest anulowana;
// - zdarzenie mieści się w okresie poszerzonym o tolerancję ±30 min (tankowanie przed wyjazdem, po powrocie) ALBO
//   w rzeczywistym przedziale użycia wydanie–zwrot (spóźniony zwrot nie wydłuża okresu; SECURITY.md I3), najwyżej
//   do początku następnej nieanulowanej rezerwacji auta (przegląd F5–F6, W-1: auto niezwrócone nie „przykrywa”
//   wszystkiego do zwrotu; sam spóźniony zwrot ocenia R-09);
// - okres (±30 min) nie pokrywa zdarzenia, gdy auto jest wtedy wydane w innej rezerwacji (następna osoba nie mogła
//   go odebrać, FG014): zdarzenie w czasie spóźnionego zwrotu zostaje bez przypisania (alert), D-034;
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
  // Przedział użycia, w którym rezerwacja pokrywa zdarzenia: wydanie, potem wcześniejsze z dwóch: zwrot i początek
  // następnej rezerwacji auta (null: auto niezwrócone i brak następnej). Brak pola: rezerwacja bez wydania.
  usage?: { start: Date; end: Date | null };
  // Rzeczywiste przedziały użycia tego auta w INNYCH rezerwacjach (auto wtedy u kogoś innego). Brak pola: brak.
  vehicleOut?: { start: Date; end: Date | null }[];
};

const contains = (i: { start: Date; end: Date | null }, t: number) => t >= i.start.getTime() && (i.end === null || t < i.end.getTime());

function inUsage(reservation: CoverageReservation, t: number): boolean {
  return Boolean(reservation.usage && contains(reservation.usage, t));
}

function inPeriod(reservation: CoverageReservation, t: number): boolean {
  return (
    t >= reservation.start.getTime() - COVERAGE_TOLERANCE_MS &&
    t < reservation.end.getTime() + COVERAGE_TOLERANCE_MS &&
    !(reservation.vehicleOut ?? []).some((i) => contains(i, t))
  );
}

export function coversEvent(reservation: CoverageReservation, vehicleId: string, eventAt: Date): boolean {
  const t = eventAt.getTime();
  return (
    reservation.vehicleId === vehicleId &&
    reservation.status !== "cancelled" &&
    reservation.periodSetAt.getTime() < t &&
    (inPeriod(reservation, t) || inUsage(reservation, t))
  );
}

// Początek następnej nieanulowanej rezerwacji tego auta (null: brak).
export function nextReservationStart(reservations: readonly CoverageReservation[], reservation: CoverageReservation): Date | null {
  let next: Date | null = null;
  for (const n of reservations) {
    if (n.vehicleId !== reservation.vehicleId || n.id === reservation.id || n.status === "cancelled") continue;
    if (n.start.getTime() > reservation.start.getTime() && (!next || n.start.getTime() < next.getTime())) next = n.start;
  }
  return next;
}

// Przedział użycia z rejestru wydań i zwrotów dopisany do rezerwacji (evaluate() robi to przed regułami), przycięty
// do początku następnej rezerwacji auta, oraz przedziały, w których auto było wydane w innych rezerwacjach (jak
// w private.covering_reservation).
export function attachUsage<R extends CoverageReservation>(
  reservations: R[],
  usages: readonly { reservationId: string; checkedOutAt: Date; checkedInAt: Date | null }[],
): R[] {
  const byReservation = new Map(usages.map((u) => [u.reservationId, u]));
  const vehicleOf = new Map(reservations.map((r) => [r.id, r.vehicleId]));
  return reservations.map((r) => {
    const vehicleOut = usages
      .filter((o) => o.reservationId !== r.id && vehicleOf.get(o.reservationId) === r.vehicleId)
      .map((o) => ({ start: o.checkedOutAt, end: o.checkedInAt }));
    const u = byReservation.get(r.id);
    if (!u) return { ...r, vehicleOut };
    const next = nextReservationStart(reservations, r);
    const end = next && (!u.checkedInAt || next.getTime() < u.checkedInAt.getTime()) ? next : u.checkedInAt;
    return { ...r, usage: { start: u.checkedOutAt, end }, vehicleOut };
  });
}

export function coveringReservations<R extends CoverageReservation>(reservations: R[], vehicleId: string, eventAt: Date): R[] {
  return reservations.filter((r) => coversEvent(r, vehicleId, eventAt));
}

// Zdarzenie trwające (przejazd): pokrywa je jedna rezerwacja od początku do końca, z tą samą tolerancją.
export function coversInterval(reservation: CoverageReservation, vehicleId: string, start: Date, end: Date): boolean {
  return coversEvent(reservation, vehicleId, start) && coversEvent(reservation, vehicleId, end);
}
