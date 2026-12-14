import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { runTessieSync } from "@/lib/tessie/run";

// Dzienna synchronizacja z Tessie (D-004; vercel.json → crons). Vercel wysyła nagłówek
// `Authorization: Bearer ${CRON_SECRET}`. Bez zmiennej CRON_SECRET (albo z za krótką) endpoint odrzuca każde
// żądanie (.claude/rules/app.md). Porównanie skrótów w stałym czasie. Odpowiedź bez szczegółów błędu.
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
  const result = await runTessieSync({ trigger: "cron" });
  if (!result.ok) {
    return Response.json({ ok: false, reason: result.reason, code: result.code ?? null }, { status: result.reason === "not_configured" ? 503 : 502 });
  }
  const { run } = result;
  return Response.json({
    ok: true,
    drives_new: run.drives_new,
    charges_new: run.charges_new,
    odometer_status: run.odometer_status,
    alerts_new: result.alertsNew,
  });
}
