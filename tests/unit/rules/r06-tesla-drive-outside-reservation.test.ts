import { describe, expect, it } from "vitest";
import { teslaDriveOutsideReservation } from "@/lib/rules/r06-tesla-drive-outside-reservation";
import { at, RESERVATIONS, TASK_INPUT, TESLA, TESLA_DRIVES } from "../../golden/task-data";

const run = (patch = {}) => teslaDriveOutsideReservation.run({ ...TASK_INPUT, ...patch });

describe("R-06 przejazd Tesli bez rezerwacji", () => {
  it("pozytywny: 17.11 20:30 i 18.11 07:20, alert na każdy przejazd", () => {
    expect(run().map((a) => a.dedupeKey)).toEqual([`R-06:${TESLA_DRIVES[4]!.id}`, `R-06:${TESLA_DRIVES[5]!.id}`]);
  });

  it("negatywny: przejazdy w trakcie rezerwacji (16.11, 17.11 w dzień, 19.11)", () => {
    expect(run({ teslaDrives: TESLA_DRIVES.filter((_, i) => i !== 4 && i !== 5) })).toEqual([]);
  });

  it("przejazd wychodzący poza rezerwację o więcej niż 30 min ma alert", () => {
    const long = { ...TESLA_DRIVES[3]!, endedAt: at("2026-11-17", "17:45") };
    expect(run({ teslaDrives: [long] })).toHaveLength(1);
    const ok = { ...TESLA_DRIVES[3]!, endedAt: at("2026-11-17", "17:25") };
    expect(run({ teslaDrives: [ok] })).toEqual([]);
  });

  it("rezerwacja ustawiona w trakcie przejazdu go nie pokrywa (D-032)", () => {
    const late = RESERVATIONS.map((r) => (r.vehicleId === TESLA ? { ...r, periodSetAt: at("2026-11-17", "09:30") } : r));
    expect(run({ teslaDrives: [TESLA_DRIVES[2]!], reservations: late })).toHaveLength(1);
  });
});
