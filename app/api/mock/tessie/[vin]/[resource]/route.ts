import { z } from "zod";
import { handleMockTessie } from "@/lib/tessie/mock-api";
import { mockAllowed } from "@/lib/tessie/mock-data";

// Atrapa API Tessie (D-012, .claude/rules/app.md): odpowiada wyłącznie przy TESSIE_MODE=mock i nigdy w produkcji
// Vercel (Z-11); w każdym innym przypadku 404, jakby endpointu nie było. Dane są fikcyjne (treść zadania), logika w lib/tessie/mock-api.ts.
export const dynamic = "force-dynamic";

const Params = z.object({
  vin: z.string().regex(/^[A-HJ-NPR-Z0-9]{17}$/),
  resource: z.enum(["drives", "charges", "state"]),
});

export async function GET(request: Request, context: { params: Promise<{ vin: string; resource: string }> }): Promise<Response> {
  if (!mockAllowed()) return new Response(null, { status: 404 });
  const params = Params.safeParse(await context.params);
  if (!params.success) return Response.json({ error: "Not found" }, { status: 404 });
  return handleMockTessie(request, params.data.vin, params.data.resource);
}
