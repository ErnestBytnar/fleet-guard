import { phaseActions, reservationPhase } from "@/lib/reservations/status";

// Naklejka QR na aucie (ulepszenie 8): dokąd prowadzi zeskanowany link /auto/<id>. Te same okna co odbiór i zwrot
// (reservationPhase): własna rezerwacja tego auta do odebrania albo wydana → jej strona; inaczej formularz
// rezerwacji z tym autem (zajętość i kolizję i tak sprawdza baza).
type Candidate = {
  id: string;
  vehicleId: string;
  status: "booked" | "in_use" | "returned" | "cancelled";
  releasedAt: Date | null;
  start: Date;
  end: Date;
};

export function stickerTarget(reservations: readonly Candidate[], vehicleId: string, now: Date): string {
  const current = reservations
    .filter((r) => r.vehicleId === vehicleId)
    .find((r) => {
      const actions = phaseActions(reservationPhase(r.status, r.start, r.end, now, r.releasedAt));
      return actions.includes("check_out") || actions.includes("check_in");
    });
  return current ? `/moje/${current.id}` : `/rezerwuj?auto=${vehicleId}`;
}
