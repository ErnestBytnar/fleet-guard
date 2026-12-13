import { describe, expect, it } from "vitest";
import { cleanFileName, importFuelFile, sha256Hex } from "@/lib/fuel/import-file";

const enc = (s: string) => new TextEncoder().encode(s);
const HEADER = "data_czas;nr_rejestracyjny;karta_ostatnie_4;stacja;litry;kwota_pln;podpis\n";
const OK = "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell, Kraków;52,00;317,20;Tomasz R.\n";

function fakeRpc(result: unknown, error: { code?: string } | null = null) {
  const calls: Record<string, unknown>[] = [];
  const rpc = async (_fn: "import_fuel_transactions", args: Record<string, unknown>) => {
    calls.push(args);
    return { data: result, error };
  };
  return { rpc, calls };
}

const RESULT = { inserted: 1, duplicates: 0, duplicate_lines: [], rejected: 1, errors: [{ line: 3, message: "litry: x" }], previous_imports: 0, previous_imported_at: null };

describe("import pliku transakcji", () => {
  it("wysyła wiersze po parsowaniu, błędy z numerami linii i skrót pliku", async () => {
    const { rpc, calls } = fakeRpc(RESULT);
    const bytes = enc(HEADER + OK + "2026-11-07T10:15:00+01:00;RZ 1234A;4417;Shell;-1;1;x\n");
    const out = await importFuelFile(rpc, "C:\\pliki\\listopad.csv", bytes);
    expect(out).toMatchObject({ ok: true, report: { fileName: "listopad.csv", inserted: 1, rejected: 1 } });
    expect(calls[0]).toMatchObject({
      p_file_name: "listopad.csv",
      p_file_sha256: sha256Hex(bytes),
      p_rows: [{ line: 2, occurred_at: "2026-11-07T09:15:00.000Z", plate: "RZ 1234A", liters: "52.00", amount_pln: "317.20" }],
    });
    expect((calls[0]!.p_errors as { line: number }[]).map((e) => e.line)).toEqual([3]);
  });

  it("pusty, za duży, nie-UTF-8 i bez nagłówka: odrzucone przed bazą", async () => {
    const { rpc, calls } = fakeRpc(RESULT);
    expect(await importFuelFile(rpc, "a.csv", new Uint8Array())).toEqual({ ok: false, message: "Plik jest pusty." });
    expect((await importFuelFile(rpc, "a.csv", new Uint8Array(1_000_001))).ok).toBe(false);
    const cp1250 = new Uint8Array([...enc(HEADER), 0x9c, 0x0a]);
    expect(await importFuelFile(rpc, "a.csv", cp1250)).toMatchObject({ ok: false, message: expect.stringContaining("UTF-8") });
    expect((await importFuelFile(rpc, "a.csv", enc("a;b\n1;2\n"))).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("błąd bazy: kod do mapowania na komunikat", async () => {
    const { rpc } = fakeRpc(null, { code: "42501" });
    expect(await importFuelFile(rpc, "a.csv", enc(HEADER + OK))).toEqual({ ok: false, dbCode: "42501" });
  });

  it("nazwa pliku bez ścieżki i znaków sterujących", () => {
    expect(cleanFileName("../../etc/passwd")).toBe("passwd");
    expect(cleanFileName("li\u0000sto\npad.csv")).toBe("listopad.csv");
    expect(cleanFileName("")).toBe("plik.csv");
    expect(cleanFileName("x".repeat(300))).toHaveLength(200);
  });
});
