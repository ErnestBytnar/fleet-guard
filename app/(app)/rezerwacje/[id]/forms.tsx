"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { amendStarted, cancelUpcoming, changeUpcoming } from "../actions";

export type VehicleChoice = { id: string; label: string; busy: boolean };

function Reason({ placeholder }: { placeholder: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">Powód (widzi go osoba z rezerwacji i dziennik zmian)</span>
      <textarea name="reason" required minLength={10} maxLength={500} rows={2} placeholder={placeholder} className={inputClass} />
    </label>
  );
}

// Przyszła rezerwacja: inne auto i/lub termin (D-048). Zajęte auta oznaczone; o kolizji decyduje baza.
export function ChangeForm({
  reservationId,
  vehicles,
  currentVehicleId,
  start,
  end,
}: {
  reservationId: string;
  vehicles: VehicleChoice[];
  currentVehicleId: string;
  start: { date: string; time: string };
  end: { date: string; time: string };
}) {
  const [state, action] = useActionState(changeUpcoming, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Auto</span>
        <select name="vehicleId" defaultValue={currentVehicleId} className={inputClass}>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
              {v.id === currentVehicleId ? " (obecne)" : v.busy ? " (zajęte w tym czasie)" : ""}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-[1.4fr_1fr] gap-3">
        <label className="flex flex-col gap-1.5 text-xs text-muted">
          Początek: data
          <input type="date" name="startDate" defaultValue={start.date} required className={`${inputClass} tabular`} />
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-muted">
          Godzina
          <input type="time" name="startTime" defaultValue={start.time} step={900} required className={`${inputClass} tabular`} />
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-muted">
          Koniec: data
          <input type="date" name="endDate" defaultValue={end.date} required className={`${inputClass} tabular`} />
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-muted">
          Godzina
          <input type="time" name="endTime" defaultValue={end.time} step={900} required className={`${inputClass} tabular`} />
        </label>
      </div>
      <Reason placeholder="np. Octavia w serwisie 15–17.01, zamiana na Corollę" />
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton size="md" pendingLabel="Zapisywanie…">
        Zapisz zmianę
      </SubmitButton>
    </form>
  );
}

export function CancelUpcomingForm({ reservationId }: { reservationId: string }) {
  const [state, action] = useActionState(cancelUpcoming, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      <Reason placeholder="np. pracownik na zwolnieniu lekarskim" />
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton size="md" variant="secondary" pendingLabel="Anulowanie…">
        Anuluj rezerwację
      </SubmitButton>
    </form>
  );
}

// Rozpoczęta, nieodebrana (od 30 min przed początkiem): anulowanie albo zakończenie teraz (D-040, D-041).
export function AmendStartedForm({ reservationId, canEndNow }: { reservationId: string; canEndNow: boolean }) {
  const [state, action] = useActionState(amendStarted, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="reservationId" value={reservationId} />
      <fieldset className="flex flex-col gap-2 text-sm">
        <legend className="mb-1 font-medium">Zmiana</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="mode" value="cancel" defaultChecked required /> Anuluj (auto wolne od razu)
        </label>
        {canEndNow && (
          <label className="flex items-center gap-2">
            <input type="radio" name="mode" value="end_now" /> Zakończ teraz (skróć do bieżącej chwili)
          </label>
        )}
      </fieldset>
      <Reason placeholder="np. auto uszkodzone, pracownik dostał inne" />
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton size="md" variant="secondary" pendingLabel="Zapisywanie…">
        Zapisz
      </SubmitButton>
    </form>
  );
}
