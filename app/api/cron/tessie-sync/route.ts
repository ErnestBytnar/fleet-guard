import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { runRetentionCron } from "@/lib/retention/run";
import { pingDatabase } from "@/lib/supabase/keepalive";
import { runTessieSync } from "@/lib/tessie/run";

// Codzienny cron (D-004; vercel.json → crons). Vercel wysyła nagłówek `Authorization: Bearer ${CRON_SECRET}`.
// Bez zmiennej CRON_SECRET (albo z za krótką) endpoint odrzuca każde żądanie (.claude/rules/app.md). Porównanie
// skrótów w stałym czasie. Zawsze: lekkie zapytanie do bazy (podtrzymanie projektu Supabase). Potem synchronizacja
// z Tessie, jeśli jest skonfigurowana (na produkcji bez Tesli TESSIE_MODE jest puste: tylko zapytanie do bazy).
// Na końcu retencja (D-060): działa tylko przy włączonej w ustawieniach (domyślnie wyłączona). Odpowiedź bez
// szczegółów błędu.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Authorization = z.string().regex(/^Bearer \S{1,512}$/);

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function authorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const parsed = Authorization.safeParse(header);
  if (!parsed.success) return false;
  return timingSafeEqual(digest(parsed.data), digest(`Bearer ${secret}`));
}

export async function GET(request: Request): Promise<Response> {
  if (!authorized(request.headers.get("authorization"))) {
    return Response.json({ ok: false }, { status: 401 });
  }
  const database = await pingDatabase();
  const result = await runTessieSync({ trigger: "cron" });
  if (!database) {
    return Response.json({ ok: false, database: false }, { status: 503 });
  }
  const retention = await runRetentionCron();
  const retentionInfo = { retention: retention.status, retention_rows: retention.rows ?? 0 };
  if (!result.ok) {
    if (result.reason === "not_configured") return Response.json({ ok: retention.status !== "failed", database: true, tessie: "disabled", ...retentionInfo });
    return Response.json({ ok: false, database: true, reason: result.reason, code: result.code ?? null, ...retentionInfo }, { status: 502 });
  }
  const { run } = result;
  return Response.json({
    ok: retention.status !== "failed",
    database: true,
    drives_new: run.drives_new,
    charges_new: run.charges_new,
    odometer_status: run.odometer_status,
    alerts_new: result.alertsNew,
    ...retentionInfo,
  });
}
