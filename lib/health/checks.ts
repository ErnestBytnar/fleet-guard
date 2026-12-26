// Panel „Zdrowie danych” (D-059): czysta ocena stanu źródeł danych. Stan zawsze kolorem i tekstem.

export type HealthStatus = "ok" | "warn" | "problem" | "off";
export type HealthCheck = { key: string; title: string; status: HealthStatus; summary: string; details: string[] };

export type HealthInput = {
  now: Date;
  lastImport: { at: Date; fileName: string; inserted: number; rejected: number } | null;
  tessieEnabled: boolean;
  lastSync: { at: Date; status: string; trigger: string; errorCode: string | null } | null;
  lastCron: { at: Date; ok: boolean } | null;
  lastRuleRun: { at: Date; ok: boolean; trigger: string; inserted: number; errorCode: string | null } | null;
  missingImports: { month: string; vehicles: string[] };
};

export const HEALTH_LIMITS = { importDays: 35, syncHours: 26, cronHours: 26, rulesDays: 7 } as const;
export const HEALTH_LABELS: Record<HealthStatus, string> = { ok: "w porządku", warn: "uwaga", problem: "problem", off: "wyłączone" };

const HOUR = 3600_000;
const age = (now: Date, at: Date) => (now.getTime() - at.getTime()) / HOUR;
const TRIGGERS: Record<string, string> = { import: "import CSV", return: "zwrot auta", button: "przycisk", tessie: "synchronizacja Tesli", cron: "cron", manual: "przycisk" };

export function healthChecks(i: HealthInput, formatAt: (d: Date) => string): HealthCheck[] {
  const checks: HealthCheck[] = [];

  if (!i.lastImport) {
    checks.push({ key: "import", title: "Import transakcji kartą", status: "warn", summary: "Nie było jeszcze importu pliku CSV.", details: [] });
  } else {
    const old = age(i.now, i.lastImport.at) > HEALTH_LIMITS.importDays * 24;
    checks.push({
      key: "import",
      title: "Import transakcji kartą",
      status: old ? "warn" : "ok",
      summary: `Ostatni import ${formatAt(i.lastImport.at)}${old ? `, ponad ${HEALTH_LIMITS.importDays} dni temu` : ""}.`,
      details: [`Plik ${i.lastImport.fileName}: nowe wiersze ${i.lastImport.inserted}, odrzucone ${i.lastImport.rejected}.`],
    });
  }

  if (i.missingImports.vehicles.length > 0) {
    checks.push({
      key: "missing",
      title: `Transakcje za ${i.missingImports.month}`,
      status: "warn",
      summary: `Auta spalinowe wydawane w tym miesiącu bez żadnej transakcji kartą: ${i.missingImports.vehicles.length}. Sprawdź, czy import jest kompletny.`,
      details: i.missingImports.vehicles,
    });
  } else {
    checks.push({ key: "missing", title: `Transakcje za ${i.missingImports.month}`, status: "ok", summary: "Każde wydawane auto spalinowe ma transakcje kartą.", details: [] });
  }

  if (!i.tessieEnabled) {
    checks.push({ key: "tessie", title: "Synchronizacja Tesli (Tessie)", status: "off", summary: "Wyłączona: brak konfiguracji Tessie. Przejazdy Tesli wpisuje kierowca.", details: [] });
    checks.push({ key: "cron", title: "Nocny cron", status: "off", summary: "Cron uruchamia synchronizację Tessie, która jest wyłączona.", details: [] });
  } else {
    if (!i.lastSync) {
      checks.push({ key: "tessie", title: "Synchronizacja Tesli (Tessie)", status: "warn", summary: "Włączona, ale nie było jeszcze synchronizacji.", details: [] });
    } else {
      const failed = i.lastSync.status !== "ok";
      const old = age(i.now, i.lastSync.at) > HEALTH_LIMITS.syncHours;
      checks.push({
        key: "tessie",
        title: "Synchronizacja Tesli (Tessie)",
        status: failed ? "problem" : old ? "warn" : "ok",
        summary: `Ostatnia ${formatAt(i.lastSync.at)} (${TRIGGERS[i.lastSync.trigger] ?? i.lastSync.trigger}): ${failed ? "nieudana" : "udana"}${old ? `, ponad ${HEALTH_LIMITS.syncHours} h temu` : ""}.`,
        details: failed && i.lastSync.errorCode ? [`Kod błędu: ${i.lastSync.errorCode}.`] : [],
      });
    }
    if (!i.lastCron) {
      checks.push({ key: "cron", title: "Nocny cron", status: "problem", summary: "Brak uruchomień crona. Sprawdź CRON_SECRET i harmonogram w Vercel.", details: [] });
    } else {
      const old = age(i.now, i.lastCron.at) > HEALTH_LIMITS.cronHours;
      checks.push({
        key: "cron",
        title: "Nocny cron",
        status: !i.lastCron.ok || old ? "problem" : "ok",
        summary: `Ostatnie uruchomienie ${formatAt(i.lastCron.at)}: ${i.lastCron.ok ? "udane" : "nieudane"}${old ? `, ponad ${HEALTH_LIMITS.cronHours} h temu (cron działa raz na dobę)` : ""}.`,
        details: [],
      });
    }
  }

  if (!i.lastRuleRun) {
    checks.push({ key: "rules", title: "Reguły wykrywania", status: "warn", summary: "Brak zapisanych uruchomień reguł. Uruchom je przyciskiem w Alertach.", details: [] });
  } else {
    const old = age(i.now, i.lastRuleRun.at) > HEALTH_LIMITS.rulesDays * 24;
    checks.push({
      key: "rules",
      title: "Reguły wykrywania",
      status: !i.lastRuleRun.ok ? "problem" : old ? "warn" : "ok",
      summary: `Ostatnie uruchomienie ${formatAt(i.lastRuleRun.at)} (${TRIGGERS[i.lastRuleRun.trigger] ?? i.lastRuleRun.trigger}): ${
        i.lastRuleRun.ok ? `udane, nowe alerty: ${i.lastRuleRun.inserted}` : "nieudane"
      }${old ? `, ponad ${HEALTH_LIMITS.rulesDays} dni temu` : ""}.`,
      details: !i.lastRuleRun.ok && i.lastRuleRun.errorCode ? [`Kod błędu: ${i.lastRuleRun.errorCode}.`] : [],
    });
  }
  return checks;
}
