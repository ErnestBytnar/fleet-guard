"use client";

import { useActionState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { addFuelCard, addVehiclePrice, deleteVehiclePrice, saveParking, setFuelCardActive, type CardState } from "./actions";

function Feedback({ state }: { state: CardState }) {
  if (!state) return null;
  return "error" in state ? <Notice tone="error" title={state.error} /> : <Notice tone="success" title={state.ok} />;
}

// Karty paliwowe auta (F-3): import CSV łączy tankowanie z autem po 4 ostatnich cyfrach; karta spoza listy albo
// wyłączona daje alert R-08 do sprawdzenia.
export function FuelCards({ vehicleId, cards }: { vehicleId: string; cards: { id: string; last4: string; active: boolean }[] }) {
  const [addState, addAction] = useActionState(addFuelCard, null);
  return (
    <div className="flex flex-col gap-3">
      {cards.length === 0 ? (
        <p className="text-sm text-muted">Brak kart: każde tankowanie tego auta z importu da alert „karta spoza systemu”.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {cards.map((c) => (
            <CardRow key={c.id} vehicleId={vehicleId} card={c} />
          ))}
        </ul>
      )}
      <form action={addAction} className="flex flex-col gap-2">
        <input type="hidden" name="vehicleId" value={vehicleId} />
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Nowa karta: 4 ostatnie cyfry</span>
          <div className="flex gap-2">
            <input
              name="last4"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              required
              autoComplete="off"
              placeholder="np. 4417"
              className={`${inputClass} tabular w-32`}
            />
            <div className="shrink-0">
              <SubmitButton size="md" variant="secondary" pendingLabel="Dodawanie…">
                Dodaj kartę
              </SubmitButton>
            </div>
          </div>
        </label>
        <Feedback state={addState} />
      </form>
    </div>
  );
}

function CardRow({ vehicleId, card }: { vehicleId: string; card: { id: string; last4: string; active: boolean } }) {
  const [state, action] = useActionState(setFuelCardActive, null);
  return (
    <li className="flex flex-col gap-2 py-2">
      <form action={action} className="flex min-h-11 items-center justify-between gap-3">
        <input type="hidden" name="vehicleId" value={vehicleId} />
        <input type="hidden" name="cardId" value={card.id} />
        <input type="hidden" name="active" value={card.active ? "0" : "1"} />
        <span className={card.active ? "" : "text-muted line-through"}>
          karta <span className="tabular font-mono">…{card.last4}</span>
          {!card.active && <span className="ml-2 text-xs no-underline">wyłączona</span>}
        </span>
        <div className="w-28 shrink-0">
          <SubmitButton size="md" variant={card.active ? "quietDanger" : "secondary"} pendingLabel="…">
            {card.active ? "Wyłącz" : "Włącz"}
          </SubmitButton>
        </div>
      </form>
      {state && "error" in state && <Notice tone="error" title={state.error} />}
    </li>
  );
}

// Miejsce postoju (ulepszenie 4): współrzędne albo link z OpenStreetMap lub Google Maps; mapa w formularzu rezerwacji.
export function ParkingPlace({ vehicleId, parking }: { vehicleId: string; parking: { lat: number; lng: number; label: string } | null }) {
  const [state, action] = useActionState(saveParking, null);
  return (
    <div className="flex flex-col gap-3">
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="vehicleId" value={vehicleId} />
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Nazwa miejsca</span>
        <input name="label" maxLength={120} defaultValue={parking?.label ?? ""} placeholder="np. Parking za biurem, miejsce 4" className={inputClass} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Współrzędne albo link z mapy</span>
        <input
          name="location"
          maxLength={2000}
          defaultValue={parking ? `${parking.lat}, ${parking.lng}` : ""}
          placeholder="50.0412, 21.9991 albo https://www.openstreetmap.org/…"
          className={`${inputClass} tabular`}
        />
        <span className="text-xs text-muted">Na mapie kliknij miejsce prawym przyciskiem i skopiuj współrzędne albo link.</span>
      </label>
      <SubmitButton size="md" pendingLabel="Zapisywanie…">
        Zapisz miejsce
      </SubmitButton>
    </form>
    {parking && (
      <form action={action}>
        <input type="hidden" name="vehicleId" value={vehicleId} />
        <input type="hidden" name="clear" value="1" />
        <SubmitButton size="md" variant="quietDanger" pendingLabel="Usuwanie…">
          Usuń miejsce postoju
        </SubmitButton>
      </form>
    )}
    <Feedback state={state} />
    </div>
  );
}

// Historia cen (D-049): cena od dnia; raport kosztów liczy użycie po cenie z dnia wydania.
export function PriceHistory({
  vehicleId,
  unit,
  today,
  entries,
}: {
  vehicleId: string;
  unit: string;
  today: string;
  entries: { id: string; validFrom: string; price: number }[];
}) {
  const [state, action] = useActionState(addVehiclePrice, null);
  const nf = new Intl.NumberFormat("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const current = entries.find((e) => e.validFrom <= today);
  return (
    <div className="flex flex-col gap-3">
      {entries.length === 0 ? (
        <p className="text-sm text-muted">Brak cen: raport kosztów pominie to auto.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {entries.map((e) => (
            <PriceRow key={e.id} vehicleId={vehicleId} entry={e} label={`${nf.format(e.price)} zł/${unit}`} current={e.id === current?.id} future={e.validFrom > today} removable={entries.length > 1} />
          ))}
        </ul>
      )}
      <form action={action} className="flex flex-col gap-2">
        <input type="hidden" name="vehicleId" value={vehicleId} />
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-xs text-muted">
            Nowa cena zł/{unit}
            <input name="price" required inputMode="decimal" autoComplete="off" placeholder="np. 6,39" className={`${inputClass} tabular`} />
          </label>
          <label className="flex flex-col gap-1.5 text-xs text-muted">
            Obowiązuje od
            <input type="date" name="validFrom" required defaultValue={today} className={`${inputClass} tabular`} />
          </label>
        </div>
        <p className="text-xs text-muted">Data wstecz przeliczy koszty użyć od tego dnia (zmiana trafia do dziennika).</p>
        <SubmitButton size="md" variant="secondary" pendingLabel="Zapisywanie…">
          Zapisz cenę
        </SubmitButton>
        <Feedback state={state} />
      </form>
    </div>
  );
}

function PriceRow({
  vehicleId,
  entry,
  label,
  current,
  future,
  removable,
}: {
  vehicleId: string;
  entry: { id: string; validFrom: string };
  label: string;
  current: boolean;
  future: boolean;
  removable: boolean;
}) {
  const [state, action] = useActionState(deleteVehiclePrice, null);
  return (
    <li className="flex flex-col gap-2 py-2">
      <form action={action} className="flex min-h-11 items-center justify-between gap-3">
        <input type="hidden" name="vehicleId" value={vehicleId} />
        <input type="hidden" name="priceId" value={entry.id} />
        <span>
          <span className="tabular">od {entry.validFrom}</span> · <span className="tabular font-medium">{label}</span>
          {current && <span className="ml-2 text-xs text-accent">obowiązuje</span>}
          {future && <span className="ml-2 text-xs text-muted">od przyszłej daty</span>}
        </span>
        {removable && (
          <div className="w-28 shrink-0">
            <SubmitButton size="md" variant="quietDanger" pendingLabel="…">
              Usuń
            </SubmitButton>
          </div>
        )}
      </form>
      {state && "error" in state && <Notice tone="error" title={state.error} />}
    </li>
  );
}
