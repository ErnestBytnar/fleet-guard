import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

// Next 16: proxy.ts (dawniej middleware.ts). Tylko odświeżanie sesji, bez decyzji o dostępie.
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Bez plików statycznych i obrazów: nie potrzebują sesji, a proxy wykonuje się przy każdym dopasowanym żądaniu.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
