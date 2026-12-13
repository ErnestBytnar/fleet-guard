import { odometerGap } from "./r04-odometer-gap";
import type { Rule } from "./types";

// Rejestr reguł wykrywania (D-007). Nowa reguła: jeden plik w lib/rules, czysta funkcja, test pozytywny i negatywny
// (.claude/rules/app.md, skill /nowa-regula). Uruchamianie i zapis alertów: F6.
export const RULES: readonly Rule[] = [odometerGap];
