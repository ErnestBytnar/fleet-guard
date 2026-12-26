import { z } from "zod";
import { getViewer } from "@/lib/auth/viewer";
import { sameOrigin } from "@/lib/http/same-origin";
import { myDataJson, myDataZip, type MyData } from "@/lib/me/data";
import { createClient } from "@/lib/supabase/server";
import { warsawDate } from "@/lib/time";

const Format = z.enum(["json", "csv"]);

// Powrót na ekran z komunikatem: względny Location, bez budowania adresu z nagłówków.
function back(query: string): Response {
  return new Response(null, { status: 303, headers: { Location: `/moje-dane?${query}`, "Cache-Control": "no-store" } });
}

// „Moje dane” (D-056): kopia danych zalogowanej osoby. POST z formularza (zapis w data_exports i dzienniku zmian,
// limit 3 na godzinę). Dane wybiera baza po auth.uid(): nie ma parametru osoby.
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return new Response("Niedozwolone źródło żądania.", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const viewer = await getViewer();
  if (!viewer.role) return back("blad=sesja");
  const form = await request.formData().catch(() => null);
  const format = Format.safeParse(form?.get("format"));
  if (!format.success) return back("blad=format");

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("export_my_data", { p_format: format.data });
  if (error || !data || typeof data !== "object") {
    console.warn("my data: export failed", { code: error?.code });
    return back(error?.code === "FG034" ? "blad=limit" : "blad=1");
  }
  const now = new Date();
  const name = `fleet-guard-moje-dane-${warsawDate(now)}`;
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (format.data === "json") {
    return new Response(myDataJson(data as MyData), {
      headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.json"` },
    });
  }
  return new Response(myDataZip(data as MyData, now), {
    headers: { ...headers, "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${name}.zip"` },
  });
}
