import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { loginRedirectPath, PATH_HEADER } from "./login-redirect";

import type { Role } from "./roles";

export { ROLE_LABELS, type Role } from "./roles";

export type Viewer = {
  id: string;
  email: string;
  name: string | null;
  // null: zalogowany, ale bez członkostwa (konto wyłączone albo przyjęte bez hooka): RLS i tak nic nie pokaże.
  role: Role | null;
};

const RoleRow = z.object({ role: z.enum(["employee", "accounting", "admin"]) });
const ProfileRow = z.object({ display_name: z.string().nullable() });

// Kto ogląda stronę. getClaims() weryfikuje podpis tokenu (nigdy getSession(), .claude/rules/app.md).
// Rola z public.user_roles (RLS: tylko własna, tylko aktywne konto), nigdy z user_metadata (Z-01).
// To wygoda interfejsu (co pokazać); o dostępie do danych decyduje baza.
// cache(): jedno zapytanie na żądanie, choć wołają je układ i strona.
export const getViewer = cache(async (): Promise<Viewer> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  // D-046: po zalogowaniu powrót na tę samą stronę (np. ekran wydania po zeskanowaniu kodu QR).
  if (!claims?.sub) redirect(loginRedirectPath((await headers()).get(PATH_HEADER)));

  const [roleResult, profileResult] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", claims.sub).maybeSingle(),
    supabase.from("profiles").select("display_name").eq("id", claims.sub).maybeSingle(),
  ]);
  const role = RoleRow.safeParse(roleResult.data);
  const profile = ProfileRow.safeParse(profileResult.data);

  return {
    id: claims.sub,
    email: typeof claims.email === "string" ? claims.email : "",
    name: profile.success ? profile.data.display_name : null,
    role: role.success ? role.data.role : null,
  };
});

// Pracownik i admin rezerwują i odbierają auta; księgowość tylko czyta.
export function canDrive(role: Role | null): role is "employee" | "admin" {
  return role === "employee" || role === "admin";
}
