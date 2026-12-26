"use client";

import { useActionState, useState } from "react";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { BODY_LABELS, BODY_TYPES } from "@/lib/vehicles/input";
import type { AdminVehicle } from "@/lib/vehicles/queries";
import { createVehicle, setVehicleActive, updateVehicle } from "./actions";

const pl = (value: number | null | undefined) => (value == null ? "" : String(value).replace(".", ","));

// Dodawanie i edycja auta (D-044). Rodzaj napędu wybiera się tylko przy dodawaniu. Spalanie auta spalinowego to
// norma, z której liczą też reguły R-01 i R-03 (ostrzeżenie pod polem).
export function VehicleFormView({ vehicle }: { vehicle?: AdminVehicle }) {
  const [state, formAction] = useActionState(vehicle ? updateVehicle : createVehicle, null);
  const [kind, setKind] = useState<"ice" | "ev">(vehicle?.kind ?? "ice");
  const unit = kind === "ice" ? "l" : "kWh";

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {vehicle && <input type="hidden" name="vehicleId" value={vehicle.id} />}

      <Field label="Numer rejestracyjny" hint="np. RZ 1234A">
        <input name="plate" defaultValue={vehicle?.plate} required maxLength={12} autoCapitalize="characters" autoComplete="off" className={`${inputClass} font-mono`} />
      </Field>
      <Field label="Marka i model">
        <input name="name" defaultValue={vehicle?.name} required maxLength={60} autoComplete="off" placeholder="np. Skoda Octavia" className={inputClass} />
      </Field>
      <Field label="Typ nadwozia">
        <select name="bodyType" defaultValue={vehicle?.bodyType ?? ""} required className={inputClass}>
          <option value="" disabled>
            Wybierz
          </option>
          {BODY_TYPES.map((b) => (
            <option key={b} value={b}>
              {BODY_LABELS[b]}
            </option>
          ))}
        </select>
      </Field>

      {vehicle ? (
        <p className="text-sm text-muted">Napęd: {vehicle.kind === "ev" ? "elektryczny" : "spalinowy"} (bez zmiany po dodaniu auta)</p>
      ) : (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">Rodzaj</legend>
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface p-1">
            {(
              [
                ["ice", "Spalinowe"],
                ["ev", "Elektryczne"],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className={`flex min-h-11 cursor-pointer items-center justify-center rounded-lg text-sm font-medium ${
                  kind === value ? "bg-raised text-fg shadow-sm ring-1 ring-line-strong" : "text-muted"
                }`}
              >
                <input type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {kind === "ice" && (
        <Field label="Pojemność baku (l)">
          <input name="tank" defaultValue={pl(vehicle?.tankL)} required inputMode="decimal" autoComplete="off" placeholder="np. 50" className={`${inputClass} tabular`} />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label={`Spalanie (${unit}/100 km)`}>
          <input name="consumption" defaultValue={pl(vehicle?.consumption)} required inputMode="decimal" autoComplete="off" placeholder={kind === "ice" ? "np. 6,5" : "np. 15"} className={`${inputClass} tabular`} />
        </Field>
        <Field label={`Cena (zł/${unit})`}>
          <input name="price" defaultValue={pl(vehicle?.price)} required inputMode="decimal" autoComplete="off" placeholder={kind === "ice" ? "np. 6,10" : "np. 0,80"} className={`${inputClass} tabular`} />
        </Field>
      </div>
      <p className="-mt-2 text-xs text-muted">
        {kind === "ice" ? "Spalanie to norma auta: liczą z niej także alerty paliwowe (R-01, R-03). " : ""}
        {vehicle ? "Zmiana ceny obowiązuje od dziś; cenę od innej daty wpiszesz w „Historia cen”." : "Cena obowiązuje od dziś."}
      </p>

      <Field label={vehicle?.photoPath ? "Nowe zdjęcie (zastąpi obecne)" : "Zdjęcie (opcjonalnie)"} hint="JPG, PNG albo WebP, do 3 MB">
        <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" className="block w-full text-sm text-muted file:mr-3 file:min-h-11 file:rounded-xl file:border-0 file:bg-raised file:px-4 file:text-fg" />
      </Field>

      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton pendingLabel="Zapisywanie…">{vehicle ? "Zapisz zmiany" : "Dodaj auto"}</SubmitButton>
    </form>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function ActiveForm({ vehicleId, active }: { vehicleId: string; active: boolean }) {
  const [state, formAction] = useActionState(setVehicleActive, null);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="vehicleId" value={vehicleId} />
      <input type="hidden" name="active" value={active ? "0" : "1"} />
      <p className="text-sm text-muted">
        {active
          ? "Wyłączone auto znika z rezerwowania; historia, raporty i alerty zostają."
          : "Auto jest wyłączone. Po włączeniu wróci do rezerwowania."}
      </p>
      {state?.error && <Notice tone="error" title={state.error} />}
      <SubmitButton pendingLabel="Zapisywanie…" variant={active ? "quietDanger" : "secondary"}>
        {active ? "Wyłącz auto" : "Włącz auto"}
      </SubmitButton>
    </form>
  );
}
