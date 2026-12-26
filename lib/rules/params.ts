// Progi reguł wykrywania jako parametry (D-051). Reguła opisuje swoje progi (klucz, etykieta, jednostka, zakres);
// wartości domyślne to wersja 1 w public.rule_versions (stałe z analizy). Aktywną wersję czyta silnik z bazy, a alert
// zapisuje wersję i progi, z którymi powstał. Czysty moduł: bez bazy, używany też przez test golden i UI.

export type ParamSpec = {
  key: string;
  label: string; // po polsku, do szczegółu alertu i formularza „co jeśli”
  unit: string; // „km”, „l”, „%”, „min”, „×”, „”
  min: number;
  max: number;
  step: number;
  integer?: boolean;
  default: number;
};

export type RuleParams = Readonly<Record<string, number>>;

export type RuleVersion = { version: number; params: RuleParams };
export type RuleVersions = Readonly<Record<string, RuleVersion>>;

export function defaultParams(specs: readonly ParamSpec[]): RuleParams {
  return Object.fromEntries(specs.map((s) => [s.key, s.default]));
}

// Dokładnie klucze z opisu reguły, liczby skończone w zakresie, całkowite tam, gdzie wymagane; inaczej null.
export function parseRuleParams(specs: readonly ParamSpec[], value: unknown): RuleParams | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== specs.length) return null;
  const out: Record<string, number> = {};
  for (const spec of specs) {
    const v = record[spec.key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < spec.min || v > spec.max) return null;
    if (spec.integer && !Number.isInteger(v)) return null;
    out[spec.key] = v;
  }
  return out;
}

// Wartość progu z parametrów albo domyślna (reguła wołana bez parametrów: testy jednostkowe, golden).
export function param(specs: readonly ParamSpec[], params: RuleParams | undefined, key: string): number {
  const value = params?.[key];
  if (value !== undefined) return value;
  const spec = specs.find((s) => s.key === key);
  if (!spec) throw new Error(`Nieznany próg reguły: ${key}`);
  return spec.default;
}

// Tekst progu do ekranu: „1,5 ×”, „500 km”, „10 %”.
export function formatParam(spec: ParamSpec, value: number): string {
  const n = value.toLocaleString("pl-PL", { maximumFractionDigits: 3 });
  if (!spec.unit) return n;
  return spec.unit === "×" ? `${n} ×` : `${n} ${spec.unit}`;
}
