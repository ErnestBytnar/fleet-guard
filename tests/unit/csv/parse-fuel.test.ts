import { describe, expect, it } from "vitest";
import { decodeUtf8, MAX_FUEL_CSV_ROWS, parseFuelCsv, splitCsvLine } from "@/lib/csv/parse-fuel";
import { parseOffsetDateTime } from "@/lib/time";

// Import CSV (wymaganie 5, F5-1): odrzucamy wiersze błędne formalnie z numerem linii, nigdy podejrzane (D-013).
// Deduplikacja (ten sam plik 2×, ten sam wiersz w dwóch plikach) i nieznany numer rejestracyjny: test bazy
// (supabase/tests/database/fuel_import.test.sql) i test API.

const HEADER = "data_czas;nr_rejestracyjny;karta_ostatnie_4;stacja;litry;kwota_pln;podpis";

// Transakcje Octavii z treści zadania.
const TASK_ROWS = [
  "2026-11-03T08:10:00+01:00;RZ 1234A;4417;Orlen, Rzeszów;38,00;231,80;Tomasz R.",
  "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell, Kraków;52,00;317,20;Tomasz R.",
  "2026-11-10T07:50:00+01:00;RZ 1234A;4417;Orlen, Rzeszów;35,00;213,50;Marek W.",
  "2026-11-12T15:30:00+01:00;RZ 1234A;4417;Orlen, Tarnów;41,00;250,10;Tomasz R.",
  "2026-11-13T21:10:00+01:00;RZ 1234A;4417;Orlen, Rzeszów;48,00;292,80;Tomasz R.",
];

const file = (rows: string[], eol = "\n") => [HEADER, ...rows].join(eol);

function ok(text: string) {
  const result = parseFuelCsv(text);
  if (!result.ok) throw new Error(`oczekiwano poprawnego pliku: ${result.error}`);
  return result;
}

describe("parseOffsetDateTime", () => {
  it("przesunięcie strefy wyznacza chwilę", () => {
    expect(parseOffsetDateTime("2026-11-07T10:15:00+01:00")).toEqual({ ok: true, instant: new Date("2026-11-07T09:15:00Z") });
    expect(parseOffsetDateTime("2026-07-07T10:15+02:00")).toEqual({ ok: true, instant: new Date("2026-07-07T08:15:00Z") });
    expect(parseOffsetDateTime("2026-11-07T09:15:00Z")).toEqual({ ok: true, instant: new Date("2026-11-07T09:15:00Z") });
  });

  it("bez strefy: odrzucone (nie zgadujemy), z osobnym powodem", () => {
    expect(parseOffsetDateTime("2026-11-07T10:15:00")).toEqual({ ok: false, reason: "no_offset" });
    expect(parseOffsetDateTime("2026-11-07 10:15")).toEqual({ ok: false, reason: "no_offset" });
  });

  it("nieistniejąca data albo godzina i zły format: odrzucone", () => {
    for (const bad of ["2026-02-30T10:00:00+01:00", "2026-11-07T24:00:00+01:00", "2026-11-07T10:60+01:00", "07.11.2026 10:15", "2026-11-07T10:15+15:00", ""]) {
      expect(parseOffsetDateTime(bad), bad).toEqual({ ok: false, reason: "invalid" });
    }
  });
});

describe("splitCsvLine", () => {
  it("pola w cudzysłowie mogą zawierać średnik i cudzysłów", () => {
    expect(splitCsvLine('a;"b;c";"d ""e""";')).toEqual(["a", "b;c", 'd "e"', ""]);
  });
  it("niezamknięty cudzysłów i znaki po cudzysłowie zamykającym: null", () => {
    expect(splitCsvLine('a;"b')).toBeNull();
    expect(splitCsvLine('a;"b"c;d')).toBeNull();
  });
});

describe("parseFuelCsv: dane z zadania", () => {
  it("5 transakcji Octavii, litry i kwoty kanonicznie, czas w UTC", () => {
    const result = ok(file(TASK_ROWS));
    expect(result.errors).toEqual([]);
    expect(result.dataLines).toBe(5);
    expect(result.rows).toHaveLength(5);
    expect(result.rows[1]).toEqual({
      line: 3,
      occurredAt: "2026-11-07T09:15:00.000Z",
      plate: "RZ 1234A",
      cardLast4: "4417",
      station: "Shell, Kraków",
      liters: "52.00",
      amountPln: "317.20",
      signature: "Tomasz R.",
    });
  });

  it("52 l przy baku 50 l to sygnał, a nie błąd formalny: wiersz przechodzi", () => {
    const result = ok(file([TASK_ROWS[1]!]));
    expect(result.rows[0]?.liters).toBe("52.00");
  });

  it("karta nieznana albo innego auta przechodzi: rozstrzyga reguła R-08, nie parser", () => {
    const result = ok(file(["2026-11-07T10:15:00+01:00;RZ 1234A;9999;Shell, Kraków;20,00;122,00;"]));
    expect(result.rows[0]).toMatchObject({ cardLast4: "9999", signature: null });
  });
});

describe("parseFuelCsv: kodowanie, końce linii, puste linie", () => {
  it("BOM z Excela i końce linii CRLF", () => {
    const bytes = new TextEncoder().encode(`﻿${file(TASK_ROWS, "\r\n")}\r\n`);
    const text = decodeUtf8(bytes);
    expect(text?.startsWith("data_czas")).toBe(true);
    const result = ok(text!);
    expect(result.rows.map((r) => r.line)).toEqual([2, 3, 4, 5, 6]);
    expect(result.rows[4]?.signature).toBe("Tomasz R.");
  });

  it("BOM w tekście też jest usuwany", () => {
    expect(ok(`﻿${file(TASK_ROWS)}`).rows).toHaveLength(5);
  });

  it("plik spoza UTF-8 (np. Windows-1250): odrzucony w całości", () => {
    const cp1250 = Uint8Array.from([0x53, 0x68, 0x65, 0x6c, 0x6c, 0x3b, 0xf3]); // „ó” w Windows-1250
    expect(decodeUtf8(cp1250)).toBeNull();
  });

  it("puste linie (także na końcu) nie są błędem i nie zmieniają numerów linii", () => {
    const result = ok([HEADER, TASK_ROWS[0], "", "   ", TASK_ROWS[1], ""].join("\n"));
    expect(result.errors).toEqual([]);
    expect(result.rows.map((r) => r.line)).toEqual([2, 5]);
    expect(result.dataLines).toBe(2);
  });

  it("kropka dziesiętna, liczby całkowite i jedno miejsce po przecinku", () => {
    const result = ok(file(["2026-11-07T10:15:00+01:00;rz  1234a;4417;Orlen;38.5;231;"]));
    expect(result.rows[0]).toMatchObject({ plate: "RZ 1234A", liters: "38.50", amountPln: "231.00" });
  });
});

describe("parseFuelCsv: wiersze błędne formalnie (z numerem linii)", () => {
  const cases: [string, string, RegExp][] = [
    ["data bez strefy", "2026-11-07T10:15:00;RZ 1234A;4417;Shell;52,00;317,20;", /data_czas: brak strefy/],
    ["data nieistniejąca", "2026-02-30T10:15:00+01:00;RZ 1234A;4417;Shell;52,00;317,20;", /data_czas: niepoprawna/],
    ["ujemne litry", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell;-52,00;317,20;", /litry:/],
    ["zero litrów", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell;0,00;0,00;", /litry:/],
    ["litry z 3 miejscami", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell;52,005;317,20;", /litry:/],
    ["litry z separatorem tysięcy", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell;1 052,00;317,20;", /litry:/],
    ["ujemna kwota", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell;52,00;-317,20;", /kwota_pln:/],
    ["karta z literą", "2026-11-07T10:15:00+01:00;RZ 1234A;44A7;Shell;52,00;317,20;", /karta_ostatnie_4/],
    ["karta 5 cyfr", "2026-11-07T10:15:00+01:00;RZ 1234A;44170;Shell;52,00;317,20;", /karta_ostatnie_4/],
    ["numer bez spacji", "2026-11-07T10:15:00+01:00;RZ1234A;4417;Shell;52,00;317,20;", /nr_rejestracyjny/],
    ["pusta stacja", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;;52,00;317,20;", /stacja: puste/],
    ["znak sterujący", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;\"Shell\u0007\";52,00;317,20;", /stacja: niedozwolone/],
    // Audyt A-03: znaki niewidoczne i zmieniające kierunek tekstu podrabiają wygląd nazwy stacji w UI i CSV.
    ["zmiana kierunku tekstu (U+202E)", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Orlen\u202Eexe.fdp;52,00;317,20;", /stacja: niedozwolone znaki/],
    ["izolacja kierunku (U+2066)", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Orlen\u2066x;52,00;317,20;", /stacja: niedozwolone znaki/],
    ["znak C1 (U+0085)", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Orlen\u0085x;52,00;317,20;", /stacja: niedozwolone znaki/],
    ["spacja zerowej szerokości (U+200B)", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Orl\u200Ben;52,00;317,20;", /stacja: niedozwolone znaki/],
    ["łącznik zerowej szerokości w podpisie (U+200D)", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Orlen;52,00;317,20;Jan\u200DK.", /podpis: niedozwolone znaki/],
    ["separator linii (U+2028)", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Orlen\u2028x;52,00;317,20;", /stacja: niedozwolone znaki/],
    ["data sprzed 2020 roku", "1900-01-01T00:00:00+01:00;RZ 1234A;4417;Shell;52,00;317,20;", /data_czas: data sprzed 2020 roku/],
    ["ostatnia chwila 2019 roku w Polsce", "2019-12-31T23:59:59+01:00;RZ 1234A;4417;Shell;52,00;317,20;", /data_czas: data sprzed 2020 roku/],
    ["za mało kolumn", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell;52,00;317,20", /Oczekiwano 7 kolumn.*jest 6/],
    ["za dużo kolumn", "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell;Kraków;52,00;317,20;", /jest 8/],
    ["przecinek jako separator", "2026-11-07T10:15:00+01:00,RZ 1234A,4417,Shell,52.00,317.20,", /jest 1/],
    ["niezamknięty cudzysłów", '2026-11-07T10:15:00+01:00;RZ 1234A;4417;"Shell;52,00;317,20;', /cudzysłów/],
  ];

  it.each(cases)("%s", (_name, row, message) => {
    const result = ok(file([TASK_ROWS[0]!, row, TASK_ROWS[2]!]));
    expect(result.rows.map((r) => r.line)).toEqual([2, 4]); // poprawne wiersze przechodzą
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.line).toBe(3);
    expect(result.errors[0]?.message).toMatch(message);
  });

  it("kilka błędów w jednym wierszu: jeden wpis z wszystkimi powodami", () => {
    const result = ok(file(["2026-11-07T10:15:00;RZ1234A;44;Shell;-1;x;"]));
    expect(result.errors).toHaveLength(1);
    const message = result.errors[0]!.message;
    for (const part of ["data_czas", "nr_rejestracyjny", "karta_ostatnie_4", "litry", "kwota_pln"]) expect(message).toContain(part);
  });

  it("pierwsza chwila 2020 roku w Polsce i polskie znaki przechodzą", () => {
    const result = ok(file(["2020-01-01T00:00:00+01:00;RZ 1234A;4417;Orlen Łódź – Żółkiewskiego;52,00;317,20;Paweł Ś."]));
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({ occurredAt: "2019-12-31T23:00:00.000Z", station: "Orlen Łódź – Żółkiewskiego" });
  });

  it("formuła w nazwie stacji jest daną, nie błędem: neutralizuje ją dopiero eksport (Z-13)", () => {
    const result = ok(file(['2026-11-07T10:15:00+01:00;RZ 1234A;4417;"=HYPERLINK(""http://x"")";52,00;317,20;@SUM(A1)']));
    expect(result.rows[0]).toMatchObject({ station: '=HYPERLINK("http://x")', signature: "@SUM(A1)" });
  });
});

describe("parseFuelCsv: błędy całego pliku", () => {
  it("brak albo zły nagłówek", () => {
    expect(parseFuelCsv(TASK_ROWS.join("\n"))).toMatchObject({ ok: false, error: expect.stringContaining("nagłówkiem") });
    expect(parseFuelCsv("data_czas,nr_rejestracyjny,karta_ostatnie_4,stacja,litry,kwota_pln,podpis\n")).toMatchObject({
      ok: false,
      error: expect.stringContaining("średnik"),
    });
  });

  it("nagłówek bez wierszy", () => {
    expect(parseFuelCsv(`${HEADER}\n\n`)).toEqual({ ok: false, error: "Plik nie zawiera wierszy z transakcjami." });
  });

  it("ponad limit wierszy", () => {
    const rows = Array.from({ length: MAX_FUEL_CSV_ROWS + 1 }, () => TASK_ROWS[0]!);
    expect(parseFuelCsv(file(rows))).toMatchObject({ ok: false, error: expect.stringContaining(String(MAX_FUEL_CSV_ROWS)) });
  });

  it("nagłówek wielkimi literami i ze spacjami: przyjęty", () => {
    expect(ok(`${HEADER.toUpperCase().replaceAll(";", " ; ")}\n${TASK_ROWS[0]}`).rows).toHaveLength(1);
  });
});
