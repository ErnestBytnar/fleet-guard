import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { exportCasePdf } from "@/lib/cases/export";
import { sameOrigin } from "@/lib/http/same-origin";
import { createClient } from "@/lib/supabase/server";

const TEXT = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };

// Eksport teczki do PDF (D-055): POST, bo zapisuje wiersz eksportu (dziennik zmian). Formularz z tej samej strony:
// sprawdzamy nagłówek Origin (route handler nie ma ochrony Server Actions). Rolę sprawdza też RLS (tylko admin).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Niedozwolone źródło żądania.", { status: 403, headers: TEXT });
  const viewer = await getViewer();
  if (viewer.role !== "admin") return new Response("Teczki eksportuje administrator floty.", { status: 403, headers: TEXT });
  const id = z.guid().safeParse((await params).id);
  if (!id.success) return new Response("Nie ma takiej sprawy.", { status: 404, headers: TEXT });

  const result = await exportCasePdf(await createClient(), id.data, viewer.name ?? viewer.email ?? "administrator", viewer.id);
  if (!result.ok) return new Response(result.message, { status: result.status, headers: TEXT });
  return new Response(Buffer.from(result.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Case-Export-No": String(result.no),
    },
  });
}
