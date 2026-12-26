import { describe, expect, it } from "vitest";
import {
  buildUsages,
  COST_VIEWS,
  costOf,
  costPeriod,
  costView,
  monthPeriod,
  personLabel,
  roundMoney,
  type CostData,
  type CostVehicle,
  type DriveSource,
  type PriceSource,
  type UsageSource,
} from "@/lib/reports/costs";
import { costViewCsv } from "@/lib/reports/exports";

// Raporty kosztów (D-044, D-045): koszt na użycie zaokrąglony do grosza, każdy widok ma tę samą sumę,
// tabela i CSV z jednego opisu kolumn.

const octavia: CostVehicle = { id: "00000000-0000-4000-8000-0000000000a1", name: "Skoda Octavia", plate: "RZ 1234A", kind: "ice", consumption: 6.5, price: 6.1 };
const fabia: CostVehicle = { id: "00000000-0000-4000-8000-0000000000a2", name: "Skoda Fabia", plate: "RZ 2345B", kind: "ice", consumption: 5.2, price: null };
const tesla: CostVehicle = { id: "00000000-0000-4000-8000-0000000000a3", name: "Tesla Model 3", plate: "RZ 3456C", kind: "ev", consumption: 15, price: 0.8 };
const vehicles = [octavia, fabia, tesla];

const JAN = "10000000-0000-4000-8000-000000000001";
const EWA = "10000000-0000-4000-8000-000000000002";

let seq = 0;
function usage(over: Partial<UsageSource> & Pick<UsageSource, "vehicleId">): UsageSource {
  seq += 1;
  const id = `20000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  return {
    usageId: id,
    reservationId: `30000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    userId: JAN,
    person: "Jan Kowalski",
    checkedOutAt: new Date(`2026-11-${String(seq).padStart(2, "0")}T08:00:00Z`),
    checkedInAt: new Date(`2026-11-${String(seq).padStart(2, "0")}T12:00:00Z`),
    readings: [],
    ...over,
  };
}

describe("zaokrąglenia", () => {
  it("roundMoney: połowa w górę bez błędu binarnego", () => {
    expect(roundMoney(75.335)).toBe(75.34);
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(-1.005)).toBe(-1); // Math.round: połowa w stronę +∞
  });

  it("costOf: km × spalanie / 100 × cena, brak danych = null", () => {
    expect(costOf(100, 6.5, 6.1)).toBe(39.65);
    expect(costOf(null, 6.5, 6.1)).toBeNull();
    expect(costOf(100, null, 6.1)).toBeNull();
    expect(costOf(100, 6.5, null)).toBeNull();
  });
});

describe("buildUsages: km z licznika i przejazdów", () => {
  it("spalinowe: km z odczytów wydania i zwrotu, unieważniony pominięty", () => {
    const [u] = buildUsages(
      [usage({ vehicleId: octavia.id, readings: [{ km: 45_000, voided: false }, { km: 45_090, voided: false }, { km: 45_900, voided: true }] })],
      vehicles,
      [],
    );
    expect(u).toMatchObject({ odoFrom: 45_000, odoTo: 45_090, km: 90, cost: 35.69 });
  });

  it("spalinowe bez zwrotu: bez km i kosztu", () => {
    const [u] = buildUsages([usage({ vehicleId: octavia.id, checkedInAt: null, readings: [{ km: 45_000, voided: false }] })], vehicles, []);
    expect(u).toMatchObject({ odoFrom: 45_000, odoTo: null, km: null, cost: null });
  });

  it("auto bez ceny: km są, kosztu nie ma", () => {
    const [u] = buildUsages([usage({ vehicleId: fabia.id, readings: [{ km: 10_000, voided: false }, { km: 10_050, voided: false }] })], vehicles, []);
    expect(u).toMatchObject({ km: 50, cost: null });
  });

  it("Tesla: km i licznik z przejazdów przypisanych do rezerwacji", () => {
    const src = usage({ vehicleId: tesla.id });
    const drives: DriveSource[] = [
      { reservationId: src.reservationId, distanceKm: 40.2, odometerStartKm: 12_400, odometerEndKm: 12_440.2 },
      { reservationId: src.reservationId, distanceKm: 39.8, odometerStartKm: 12_440.2, odometerEndKm: 12_480 },
    ];
    const [u] = buildUsages([src], vehicles, drives);
    expect(u).toMatchObject({ odoFrom: 12_400, odoTo: 12_480, km: 80, cost: 9.6 });
  });

  // F-1: na produkcji Tessie jest wyłączone (D-035), więc Tesla nie ma przejazdów. Zwrot bez przejazdów to nie 0 km.
  it("Tesla bez przejazdów, z licznikiem przy wydaniu i zwrocie: km z licznika", () => {
    const [u] = buildUsages(
      [usage({ vehicleId: tesla.id, readings: [{ km: 12_400, voided: false }, { km: 12_480, voided: false }] })],
      vehicles,
      [],
    );
    expect(u).toMatchObject({ odoFrom: 12_400, odoTo: 12_480, km: 80, cost: 9.6 });
  });

  it("Tesla zwrócona bez przejazdów i bez licznika: brak km i kosztu (nie 0) i uwaga w raporcie", () => {
    const usages = buildUsages([usage({ vehicleId: tesla.id })], vehicles, []);
    expect(usages[0]).toMatchObject({ km: null, cost: null });
    const notes = costView("osoba", { usages, vehicles, cardPlnByVehicle: new Map() }).notes.join(" ");
    expect(notes).toContain("bez danych o km");
    expect(notes).not.toContain("bez zwrotu");
  });

  it("użycie auta spoza listy pominięte", () => {
    expect(buildUsages([usage({ vehicleId: "00000000-0000-4000-8000-0000000000ff" })], vehicles, [])).toEqual([]);
  });
});

describe("buildUsages: cena z dnia wydania (D-049)", () => {
  // Octavia: 5,90 od 1.11, 6,40 od 15.11 (Europe/Warsaw); bieżąca w danych auta 6,10 nie liczy się, gdy jest historia.
  const prices: PriceSource[] = [
    { vehicleId: octavia.id, validFrom: "2026-11-15", price: 6.4 },
    { vehicleId: octavia.id, validFrom: "2026-11-01", price: 5.9 },
  ];
  const ride = (checkedOutAt: string) =>
    usage({ vehicleId: octavia.id, checkedOutAt: new Date(checkedOutAt), checkedInAt: new Date(new Date(checkedOutAt).getTime() + 3_600_000), readings: [{ km: 0, voided: false }, { km: 100, voided: false }] });

  it("cena obowiązująca w dniu wydania; zmiana ceny nie przelicza wcześniejszych użyć", () => {
    const [before, after] = buildUsages([ride("2026-11-10T08:00:00Z"), ride("2026-11-20T08:00:00Z")], vehicles, [], prices);
    expect(before).toMatchObject({ price: 5.9, cost: 38.35 });
    expect(after).toMatchObject({ price: 6.4, cost: 41.6 });
  });

  it("granica doby lokalnej: 14.11 23:30 w Warszawie to jeszcze stara cena", () => {
    const [u] = buildUsages([ride("2026-11-14T22:30:00Z")], vehicles, [], prices);
    expect(u!.price).toBe(5.9);
    const [v] = buildUsages([ride("2026-11-14T23:30:00Z")], vehicles, [], prices);
    expect(v!.price).toBe(6.4);
  });

  it("użycie sprzed pierwszego wpisu: najstarsza cena; auto bez historii: cena z danych auta", () => {
    const [early] = buildUsages([ride("2026-10-20T08:00:00Z")], vehicles, [], prices);
    expect(early!.price).toBe(5.9);
    const [t] = buildUsages([{ ...ride("2026-11-20T08:00:00Z"), vehicleId: tesla.id }], vehicles, [], prices);
    expect(t!.price).toBe(0.8);
  });

  it("osoba i auto: cena w wierszu tylko gdy jedna w okresie, inaczej uwaga", () => {
    const usages = buildUsages([ride("2026-11-10T08:00:00Z"), ride("2026-11-20T08:00:00Z")], vehicles, [], prices);
    const view = costView("osoba-auto", { usages, vehicles, cardPlnByVehicle: new Map() });
    const priceCol = view.header.indexOf("Cena zł za jednostkę");
    expect(view.rows[0]![priceCol]).toMatchObject({ value: null });
    expect(view.notes.join(" ")).toContain("Cena zmieniała się w okresie");
    expect(view.total[view.header.indexOf("Szacowany koszt zł")]).toMatchObject({ value: 79.95 });
  });
});

describe("widoki kosztów", () => {
  const usages = buildUsages(
    [
      usage({ vehicleId: octavia.id, readings: [{ km: 45_000, voided: false }, { km: 45_033.3, voided: false }] }),
      usage({ vehicleId: octavia.id, readings: [{ km: 45_033.3, voided: false }, { km: 45_066.6, voided: false }] }),
      usage({ vehicleId: octavia.id, userId: EWA, person: "Ewa Nowak", readings: [{ km: 45_066.6, voided: false }, { km: 45_100, voided: false }] }),
      usage({ vehicleId: fabia.id, userId: EWA, person: "Ewa Nowak", readings: [{ km: 1, voided: false }, { km: 11, voided: false }] }),
    ],
    vehicles,
    [],
  );
  const data: CostData = { usages, vehicles, cardPlnByVehicle: new Map([[octavia.id, 50], [tesla.id, 0]]) };

  it("każdy widok ma tę samą sumę km i kosztu (suma kosztów użyć)", () => {
    const expectedCost = roundMoney(usages.reduce((s, u) => s + (u.cost ?? 0), 0));
    for (const kind of COST_VIEWS) {
      const view = costView(kind, data);
      const costCol = view.header.indexOf("Szacowany koszt zł");
      const kmCol = view.header.indexOf("Km");
      expect(view.total[costCol], kind).toMatchObject({ value: expectedCost });
      expect(view.total[kmCol], kind).toMatchObject({ value: 110 });
      expect(view.total[0], kind).toMatchObject({ value: "SUMA" });
    }
  });

  it("wg osoby: wiersz na osobę, alfabetycznie", () => {
    const view = costView("osoba", data);
    expect(view.rows.map((r) => r[0])).toEqual([{ kind: "text", value: "Ewa Nowak" }, { kind: "text", value: "Jan Kowalski" }]);
    expect(view.rows[1]![1]).toMatchObject({ value: 2 });
  });

  it("wg auta: auto z tankowaniem bez użycia też jest, różnica karta − szacunek", () => {
    const view = costView("auto", data);
    expect(view.rows.map((r) => r[0])).toEqual([
      { kind: "text", value: "Skoda Fabia" },
      { kind: "text", value: "Skoda Octavia" },
      { kind: "text", value: "Tesla Model 3" },
    ]);
    const octaviaRow = view.rows[1]!;
    const cost = (octaviaRow[4] as { value: number }).value;
    expect(octaviaRow[6]).toMatchObject({ value: roundMoney(50 - cost) });
  });

  it("uwaga o aucie bez ceny", () => {
    expect(costView("osoba", data).notes.join(" ")).toContain("nie ma spalania albo ceny");
  });

  it("CSV: wiersz SUMA na końcu, nazwisko z formułą zneutralizowane", () => {
    const evil = buildUsages(
      [usage({ vehicleId: octavia.id, person: "=HYPERLINK(\"http://zly.example\")", readings: [{ km: 0, voided: false }, { km: 10, voided: false }] })],
      vehicles,
      [],
    );
    const csv = costViewCsv(costView("osoba", { usages: evil, vehicles, cardPlnByVehicle: new Map() }));
    const lines = csv.replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);
    expect(lines[0]).toBe("Osoba;Liczba użyć;Km;Szacowany koszt zł");
    expect(lines[1]).toBe(`"'=HYPERLINK(""http://zly.example"")";1;10,0;3,97`);
    expect(lines[2]).toBe("SUMA;1;10,0;3,97");
  });
});

describe("osoby o tym samym imieniu (ulepszenie 11)", () => {
  it("osobne wiersze po koncie, a przy powtórzonym imieniu numer w etykiecie (bez e-maila w raporcie)", () => {
    const usages = buildUsages(
      [
        usage({ vehicleId: octavia.id, person: "Anna Nowak", readings: [{ km: 0, voided: false }, { km: 10, voided: false }] }),
        usage({ vehicleId: octavia.id, userId: EWA, person: "Anna Nowak", readings: [{ km: 10, voided: false }, { km: 30, voided: false }] }),
        usage({ vehicleId: octavia.id, userId: "10000000-0000-4000-8000-000000000003", person: "Jan Kowalski", readings: [{ km: 30, voided: false }, { km: 31, voided: false }] }),
      ],
      vehicles,
      [],
    );
    const view = costView("osoba", { usages, vehicles, cardPlnByVehicle: new Map() });
    // Numer w stałej kolejności kont (user_id): JAN (…0001) = 1, EWA (…0002) = 2.
    expect(view.rows.map((r) => r[0])).toEqual([
      { kind: "text", value: "Anna Nowak (1)" },
      { kind: "text", value: "Anna Nowak (2)" },
      { kind: "text", value: "Jan Kowalski" },
    ]);
    expect(JSON.stringify(view)).not.toContain("@firma.pl");
  });
});

describe("costPeriod", () => {
  const now = new Date("2026-12-26T10:00:00Z");

  it("domyślnie od 1. dnia bieżącego miesiąca do dziś (Europe/Warsaw), od 11. dnia", () => {
    expect(costPeriod(undefined, undefined, now)).toMatchObject({ from: "2026-12-01", to: "2026-12-26" });
    expect(costPeriod(undefined, undefined, new Date("2026-12-11T10:00:00Z"))).toMatchObject({ from: "2026-12-01", to: "2026-12-11" });
  });

  it("1.–10. dnia domyślnie poprzedni pełny miesiąc (zamknięcie miesiąca, F-7)", () => {
    expect(costPeriod(undefined, undefined, new Date("2026-12-10T10:00:00Z"))).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    // 1 stycznia 00:30 w Warszawie (31.12 23:30 UTC): grudzień poprzedniego roku.
    expect(costPeriod(undefined, undefined, new Date("2026-12-31T23:30:00Z"))).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("miesiąc jako skrót: pełny miesiąc, bieżący do dziś", () => {
    expect(monthPeriod("2026-11", now)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthPeriod("2026-02", now)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthPeriod("2026-12", now)).toEqual({ from: "2026-12-01", to: "2026-12-26" });
  });

  it("granice doby lokalnej", () => {
    const p = costPeriod("2026-11-01", "2026-11-30", now);
    expect(p).toMatchObject({ start: new Date("2026-10-31T23:00:00Z"), end: new Date("2026-11-30T23:00:00Z") });
  });

  it("od po do, ponad 366 dni i zły format odrzucone", () => {
    expect(costPeriod("2026-12-02", "2026-12-01", now)).toHaveProperty("error");
    expect(costPeriod("2025-01-01", "2026-12-01", now)).toHaveProperty("error");
    expect(costPeriod("1.12.2026", "2026-12-01", now)).toHaveProperty("error");
  });
});

describe("etykieta osoby bez e-maila (przegląd S-16)", () => {
  it("nazwa wyświetlana, a bez niej „osoba bez nazwy”, nigdy e-mail", () => {
    expect(personLabel({ display_name: "  Anna Nowak " })).toBe("Anna Nowak");
    expect(personLabel({ display_name: "  " })).toBe("osoba bez nazwy");
    expect(personLabel({ display_name: null })).toBe("osoba bez nazwy");
    expect(personLabel(null)).toBe("konto usunięte");
  });
});
