import { createHash } from "node:crypto";
import { z } from "zod";
import { decodeUtf8, MAX_FUEL_CSV_BYTES, parseFuelCsv, type FuelCsvRow } from "@/lib/csv/parse-fuel";

// Plik transakcji → wywołanie public.import_fuel_transactions() (F5, wymaganie 5). Bez Next i bez sesji: ekran
// (app/(app)/import/actions.ts) podaje klienta z sesją admina, a baza sprawdza rolę, waliduje wiersze ponownie
// i deduplikuje (obrona w głąb). Błędy formalne z numerem linii trafiają do raportu; wiersze podejrzane (52 l,
// karta innego auta) są importowane i ocenia je silnik reguł.

export type ImportReport = {
  fileName: string;
  inserted: number;
  duplicates: number;
  duplicateLines: number[];
  rejected: number;
  errors: { line: number; message: string }[];
  previousImports: number;
  previousImportedAt: Date | null;
};

// message: gotowy komunikat dla użytkownika; dbCode: kod błędu bazy do zamiany na komunikat (lib/reservations/errors).
export type ImportOutcome = { ok: true; report: ImportReport } | { ok: false; message: string } | { ok: false; dbCode: string };

type Rpc = (fn: "import_fuel_transactions", args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;

const RpcResult = z.object({
  inserted: z.number().int(),
  duplicates: z.number().int(),
  duplicate_lines: z.array(z.number().int()),
  rejected: z.number().int(),
  errors: z.array(z.object({ line: z.number().int(), message: z.string() })),
  previous_imports: z.number().int(),
  previous_imported_at: z.string().nullable(),
});

// Nazwa z przeglądarki: bez znaków sterujących i ścieżki, najwyżej 200 znaków (jak CHECK w bazie).
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/\p{Cc}/gu, "").trim().slice(0, 200);
  return clean || "plik.csv";
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const toRpcRow = (r: FuelCsvRow) => ({
  line: r.line,
  occurred_at: r.occurredAt,
  plate: r.plate,
  card_last4: r.cardLast4,
  station: r.station,
  liters: r.liters,
  amount_pln: r.amountPln,
  signature: r.signature,
});

export async function importFuelFile(rpc: Rpc, name: string, bytes: Uint8Array): Promise<ImportOutcome> {
  if (bytes.byteLength === 0) return { ok: false, message: "Plik jest pusty." };
  if (bytes.byteLength > MAX_FUEL_CSV_BYTES) return { ok: false, message: "Plik może mieć najwyżej 1 MB." };
  const text = decodeUtf8(bytes);
  if (text === null) {
    return { ok: false, message: "Plik nie jest zapisany w UTF-8. Zapisz go jako „CSV UTF-8” i wgraj ponownie." };
  }
  const parsed = parseFuelCsv(text);
  if (!parsed.ok) return { ok: false, message: parsed.error };

  const fileName = cleanFileName(name);
  const { data, error } = await rpc("import_fuel_transactions", {
    p_file_name: fileName,
    p_file_sha256: sha256Hex(bytes),
    p_rows: parsed.rows.map(toRpcRow),
    p_errors: parsed.errors,
  });
  if (error) return { ok: false, dbCode: error.code ?? "unknown" };
  const result = RpcResult.safeParse(data);
  if (!result.success) return { ok: false, dbCode: "unexpected_result" };
  const r = result.data;
  return {
    ok: true,
    report: {
      fileName,
      inserted: r.inserted,
      duplicates: r.duplicates,
      duplicateLines: r.duplicate_lines,
      rejected: r.rejected,
      errors: r.errors,
      previousImports: r.previous_imports,
      previousImportedAt: r.previous_imported_at ? new Date(r.previous_imported_at) : null,
    },
  };
}
