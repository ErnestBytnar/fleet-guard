"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { BoltIcon, FuelIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { inputClass } from "@/components/ui/styles";
import { SubmitButton } from "@/components/ui/submit-button";
import { conflicts } from "@/lib/reservations/availability";
import { costHints, KM_MAX, parseKm } from "@/lib/reservations/cost-hint";
import { buildPeriod, DURATIONS, PURPOSE_MAX, type DurationKey } from "@/lib/reservations/input";
import { BODY_LABELS } from "@/lib/vehicles/input";
import type { BookableVehicle } from "@/lib/reservations/queries";
import { formatRange, warsawWallTime, type LocalDate, type LocalTime } from "@/lib/time";
import { createReservation } from "./actions";
import { ParkingMap } from "./parking-map";
import { Nums } from "@/components/ui/nums";

export type VehicleOption = BookableVehicle & { photoUrl?: string; status: { tone: "ok" | "warn" | "busy"; label: string } };
type BusyIso = { vehicleId: string; start: string; end: string };
type Duration = DurationKey | "custom";

const STATUS_DOT = { ok: "bg-ok", warn: "bg-warn", busy: "bg-danger" } as const;
const TOP_PURPOSES = 8;

// Ścieżka ≤ 30 s (wymaganie z zadania): domyślnie „Teraz” i 2 h, więc wystarczy auto, cel i „Zarezerwuj”.
// Cel (D-042): wielokrotny wybór z listy wspólnej dla wszystkich i „Inne” z polem tekstowym.
// Podgląd i ostrzeżenie o kolizji to tylko podpowiedź; rozstrzyga baza (EXCLUDE), a akcja pokazuje jej wynik.
export function ReservationForm({
  vehicles,
  busy,
  purposes,
  nowIso,
  today,
  defaultStart,
  initialVehicleId,
  initialDate,
  initialKm,
  again,
}: {
  vehicles: VehicleOption[];
  busy: BusyIso[];
  purposes: string[];
  nowIso: string;
  today: LocalDate;
  defaultStart: { date: LocalDate; time: LocalTime };
  initialVehicleId?: string;
  initialDate?: LocalDate;
  initialKm?: number;
  again?: { vehicleId?: string; vehicleName?: string; purposes: string[] };
}) {
  const [state, formAction] = useActionState(createReservation, null);
  const [vehicleId, setVehicleId] = useState(initialVehicleId ?? "");
  const [start, setStart] = useState<"now" | "later">(initialDate ? "later" : "now");
  const [startDate, setStartDate] = useState(initialDate ?? defaultStart.date);
  // Dzień z zajętości: od 08:00, a dziś od najbliższego kwadransa (08:00 mogło już minąć).
  const [startTime, setStartTime] = useState(initialDate && initialDate !== defaultStart.date ? "08:00" : defaultStart.time);
  const [duration, setDuration] = useState<Duration>("2h");
  const [endDate, setEndDate] = useState(initialDate ?? defaultStart.date);
  const [endTime, setEndTime] = useState("17:00");
  const [chosen, setChosen] = useState<string[]>([]);
  const [otherOn, setOtherOn] = useState(false);
  const [other, setOther] = useState("");
  const [now, setNow] = useState(() => new Date(nowIso));
  const [kmText, setKmText] = useState(initialKm ? String(initialKm) : "");

  // „Teraz” przesuwa się z zegarem; serwer i tak liczy początek w chwili zapisu.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const busyDates = useMemo(
    () => busy.map((b) => ({ vehicleId: b.vehicleId, start: new Date(b.start), end: new Date(b.end) })),
    [busy],
  );

  const period = buildPeriod({ vehicleId, start, startDate, startTime, duration, endDate, endTime }, now);
  const clash = period.ok && vehicleId ? conflicts(busyDates, vehicleId, period.start, period.end) : [];
  const selected = vehicles.find((v) => v.id === vehicleId);
  const upcoming = vehicleId
    ? busyDates.filter((b) => b.vehicleId === vehicleId && b.end > now).sort((a, b) => a.start.getTime() - b.start.getTime()).slice(0, 4)
    : [];

  function purposeToggle(p: string) {
    return (
      <Toggle
        key={p}
        name="purpose"
        value={p}
        checked={chosen.includes(p)}
        onChange={(on) => setChosen((list) => (on ? [...list, p] : list.filter((x) => x !== p)))}
      >
        {p}
      </Toggle>
    );
  }

  function chooseCustomEnd() {
    // Koniec „Do…” zaczyna od bieżącego podglądu (początek + 2 h), żeby nie zaczynać od pustych pól.
    if (period.ok) {
      const end = warsawWallTime(period.end);
      setEndDate(end.date);
      setEndTime(end.time);
    }
    setDuration("custom");
  }

  // „Jak ostatnio” (ulepszenie 5): auto i cele z poprzedniej rezerwacji jednym dotknięciem; termin zostaje domyślny.
  function applyAgain() {
    if (!again) return;
    if (again.vehicleId) setVehicleId(again.vehicleId);
    setChosen(again.purposes);
    setOtherOn(false);
  }
  const againLabel = again ? [again.vehicleName, ...again.purposes].filter(Boolean).join(" · ") : "";

  // D-058: szacunek kosztu dla wpisanych km; auta zajęte w wybranym terminie pomijamy.
  const km = parseKm(kmText);
  const busyIds = new Set(period.ok ? vehicles.filter((v) => conflicts(busyDates, v.id, period.start, period.end).length > 0).map((v) => v.id) : []);
  const hints = km ? costHints(vehicles, km, busyIds) : [];
  const money = (v: number) => v.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <>
      <details open={initialKm !== undefined} className="rounded-card border border-line bg-surface px-4 text-sm [&[open]]:pb-4">
        <summary className="flex min-h-11 cursor-pointer items-center text-muted">Porównaj koszt przejazdu (opcjonalnie)</summary>
        {/* Bez JS: GET z km i serwer liczy dla domyślnego terminu; z JS liczy na żywo dla terminu z formularza. */}
        <form method="get" action="/rezerwuj" className="flex items-end gap-2" onSubmit={(e) => e.preventDefault()}>
          {initialVehicleId && <input type="hidden" name="auto" value={initialVehicleId} />}
          {initialDate && <input type="hidden" name="data" value={initialDate} />}
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="text-xs text-muted">Szacowane km (tam i z powrotem)</span>
            <input
              name="km"
              inputMode="numeric"
              pattern="[0-9]*"
              min={1}
              max={KM_MAX}
              value={kmText}
              onChange={(e) => setKmText(e.target.value.replace(/\D/g, "").slice(0, 4))}
              className={inputClass}
              placeholder="np. 120"
            />
          </label>
          <button type="submit" className="min-h-11 rounded-lg border border-line px-3 text-sm text-muted hover:border-line-strong">
            Porównaj
          </button>
        </form>
        {kmText && !km && <p className="mt-2 text-xs text-danger">Podaj liczbę km od 1 do {KM_MAX}.</p>}
        {km && (
          <ul className="mt-3 flex flex-col divide-y divide-line" aria-live="polite">
            {hints.map((h) => (
              <li key={h.id} className="flex min-h-11 items-center gap-2 py-1.5">
                <span className="flex-1">
                  {h.name}
                  {h.cheapest && <span className="ml-2 rounded-full bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok">najtańsze</span>}
                </span>
                <span className="tabular">{h.cost === null ? "brak ceny" : `${money(h.cost)} zł`}</span>
                <button type="button" onClick={() => setVehicleId(h.id)} className="min-h-11 px-2 text-xs text-accent hover:underline">
                  {h.id === vehicleId ? "wybrane" : "wybierz"}
                </button>
              </li>
            ))}
            {hints.length === 0 && <li className="py-2 text-muted">Wszystkie auta są zajęte w tym terminie.</li>}
          </ul>
        )}
        {km && (
          <p className="mt-2 text-xs text-faint">
            Szacunek: km × spalanie auta na 100 km × bieżąca cena. Auta zajęte w wybranym terminie pominięte
            {busyIds.size > 0 ? ` (${busyIds.size})` : ""}.
          </p>
        )}
      </details>
      <form action={formAction} className="flex flex-col gap-6">
        {again && (
          <button
            type="button"
            onClick={applyAgain}
            className="flex min-h-11 items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-2.5 text-left text-sm hover:border-line-strong"
          >
            <span>
              <span className="block font-medium">Jak ostatnio</span>
              <span className="block text-muted">{againLabel}</span>
            </span>
            <span className="text-accent">Wybierz</span>
          </button>
        )}
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 text-sm font-medium text-muted">1. Auto</legend>
          <div className="grid grid-cols-2 gap-3">
            {vehicles.map((v) => {
              const active = v.id === vehicleId;
              return (
                <label
                  key={v.id}
                  className={`relative flex cursor-pointer flex-col gap-2 rounded-card border p-3.5 transition-colors ${
                    active ? "border-accent bg-accent-soft ring-1 ring-accent" : "border-line bg-surface hover:border-line-strong"
                  }`}
                >
                  <input
                    type="radio"
                    name="vehicleId"
                    value={v.id}
                    checked={active}
                    onChange={() => setVehicleId(v.id)}
                    className="sr-only"
                    required
                  />
                  {v.photoUrl && (
                    // eslint-disable-next-line @next/next/no-img-element -- podpisany adres z prywatnego bucketu (D-044)
                    <img src={v.photoUrl} alt="" loading="lazy" className="-mx-1 -mt-1 aspect-[16/9] w-[calc(100%+0.5rem)] rounded-lg bg-raised object-cover" />
                  )}
                  <span className="flex items-center justify-between">
                    <span className={`grid size-8 place-items-center rounded-lg ${active ? "bg-accent text-on-accent" : "bg-raised text-muted"}`}>
                      {v.kind === "ev" ? <BoltIcon className="size-4.5" /> : <FuelIcon className="size-4.5" />}
                    </span>
                    <span className="font-mono text-xs text-faint">{v.plate}</span>
                  </span>
                  <span className="font-medium leading-tight">{v.name}</span>
                  {v.bodyType && <span className="-mt-1.5 text-xs text-faint">{BODY_LABELS[v.bodyType]}</span>}
                  <span className="flex items-center gap-1.5 text-xs text-muted">
                    <span className={`size-1.5 rounded-full ${STATUS_DOT[v.status.tone]}`} aria-hidden />
                    <span>
                      <Nums>{v.status.label}</Nums>
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {selected && upcoming.length > 0 && (
            <p className="text-xs text-muted">
              {selected.name} zajęta: <Nums>{upcoming.map((b) => formatRange(b.start, b.end, now)).join(" · ")}</Nums>
            </p>
          )}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 text-sm font-medium text-muted">2. Od kiedy</legend>
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface p-1">
            {(
              [
                ["now", "Teraz"],
                ["later", "Inny termin"],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className={`flex min-h-11 cursor-pointer items-center justify-center rounded-lg text-sm font-medium transition-colors ${
                  start === value ? "bg-raised text-fg shadow-sm ring-1 ring-line-strong" : "text-muted hover:text-fg"
                }`}
              >
                <input type="radio" name="start" value={value} checked={start === value} onChange={() => setStart(value)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
          {start === "later" && (
            <div className="grid grid-cols-[1.4fr_1fr] gap-3">
              <label className="flex flex-col gap-1.5 text-xs text-muted">
                Data
                <input type="date" name="startDate" value={startDate} min={today} onChange={(e) => setStartDate(e.target.value)} className={`${inputClass} tabular`} required />
              </label>
              <label className="flex flex-col gap-1.5 text-xs text-muted">
                Godzina
                <input type="time" name="startTime" value={startTime} step={900} onChange={(e) => setStartTime(e.target.value)} className={`${inputClass} tabular`} required />
              </label>
            </div>
          )}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 text-sm font-medium text-muted">3. Na ile</legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(DURATIONS) as DurationKey[]).map((key) => (
              <Chip key={key} name="duration" value={key} checked={duration === key} onChange={() => setDuration(key)}>
                <span className="tabular">{DURATIONS[key]}</span> h
              </Chip>
            ))}
            <Chip name="duration" value="custom" checked={duration === "custom"} onChange={chooseCustomEnd}>
              Do…
            </Chip>
          </div>
          {duration === "custom" && (
            <div className="grid grid-cols-[1.4fr_1fr] gap-3">
              <label className="flex flex-col gap-1.5 text-xs text-muted">
                Data końca
                <input type="date" name="endDate" value={endDate} min={today} onChange={(e) => setEndDate(e.target.value)} className={`${inputClass} tabular`} required />
              </label>
              <label className="flex flex-col gap-1.5 text-xs text-muted">
                Godzina
                <input type="time" name="endTime" value={endTime} step={900} onChange={(e) => setEndTime(e.target.value)} className={`${inputClass} tabular`} required />
              </label>
            </div>
          )}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 text-sm font-medium text-muted">4. Cel (można wybrać kilka)</legend>
          <div className="flex flex-wrap gap-2">
            {purposes.slice(0, TOP_PURPOSES).map(purposeToggle)}
            <Toggle name="purposeOther" value="1" checked={otherOn} onChange={setOtherOn}>
              Inne…
            </Toggle>
          </div>
          {purposes.length > TOP_PURPOSES && (
            // D-047: najczęstsze cele na wierzchu, reszta po rozwinięciu (działa też bez JS).
            <details className="group" open={purposes.slice(TOP_PURPOSES).some((p) => chosen.includes(p)) || undefined}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center text-sm text-accent">
                <span className="group-open:hidden">Więcej celów ({purposes.length - TOP_PURPOSES})</span>
                <span className="hidden group-open:inline">Mniej celów</span>
              </summary>
              <div className="mt-1 flex flex-wrap gap-2">{purposes.slice(TOP_PURPOSES).map(purposeToggle)}</div>
            </details>
          )}
          {otherOn && (
            <label className="flex flex-col gap-1.5 text-xs text-muted">
              Inny cel
              <input
                type="text"
                name="purposeOtherText"
                value={other}
                onChange={(e) => setOther(e.target.value)}
                minLength={3}
                maxLength={PURPOSE_MAX}
                placeholder="np. szkolenie w Krakowie"
                autoComplete="off"
                enterKeyHint="done"
                className={inputClass}
                required
                autoFocus
              />
              <span>Nowy cel trafi na listę widoczną dla wszystkich. Nie wpisuj nazwisk ani spraw prywatnych.</span>
            </label>
          )}
        </fieldset>

        {selected?.parking && <ParkingMap key={selected.id} parking={selected.parking} vehicleName={selected.name} />}

        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 -mx-4 flex flex-col gap-3 border-t border-line bg-canvas/95 px-4 pt-3 pb-3 backdrop-blur-lg md:bottom-0">
          {!period.ok ? (
            <Notice tone="warning" title={period.message} />
          ) : clash.length > 0 ? (
            <Notice tone="warning" title="Auto jest zajęte w tym czasie">
              <Nums>{clash.map((b) => formatRange(b.start, b.end, now)).join(" · ")}</Nums>
            </Notice>
          ) : null}
          {state?.error && (
            <Notice tone="error" title={state.error}>
              {state.conflicts && state.conflicts.length > 0 && <span>
                  Zajęte: <Nums>{state.conflicts.join(" · ")}</Nums>
                </span>}
            </Notice>
          )}
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="truncate font-medium">{selected ? selected.name : "Wybierz auto"}</span>
            <span className="shrink-0 text-muted">{period.ok ? <Nums>{formatRange(period.start, period.end, now)}</Nums> : "—"}</span>
          </div>
          <SubmitButton pendingLabel="Zapisywanie…">Zarezerwuj</SubmitButton>
        </div>
      </form>
    </>
  );
}

function Chip({
  name,
  value,
  checked,
  onChange,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  children: React.ReactNode;
}) {
  return (
    <label
      className={`flex min-h-11 min-w-14 cursor-pointer items-center justify-center rounded-full border px-4 text-sm font-medium transition-colors ${
        checked ? "border-accent bg-accent-soft text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"
      }`}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="sr-only" />
      <span>{children}</span>
    </label>
  );
}

function Toggle({
  name,
  value,
  checked,
  onChange,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
        checked ? "border-accent bg-accent-soft font-medium text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"
      }`}
    >
      <input type="checkbox" name={name} value={value} checked={checked} onChange={(e) => onChange(e.target.checked)} className="sr-only" />
      {checked && <span aria-hidden className="mr-1.5">✓</span>}
      <span>{children}</span>
    </label>
  );
}
