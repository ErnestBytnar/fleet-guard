import { z } from "zod";
import type { Role } from "@/lib/auth/roles";
import type { createClient } from "@/lib/supabase/server";

// Odczyty ekranu „Użytkownicy i zaproszenia” (tylko admin). Sesją użytkownika: RLS pokazuje profile, role,
// zaproszenia i domeny wyłącznie aktywnemu adminowi. Zapisy tylko funkcjami bazy (admin_invite, admin_set_role…).

type Supabase = Awaited<ReturnType<typeof createClient>>;

const RoleEnum = z.enum(["employee", "accounting", "admin"]);
const date = z.string().transform((s) => new Date(s));
const nullableDate = z.string().nullable().transform((s) => (s ? new Date(s) : null));

const Member = z.object({
  id: z.guid(),
  email: z.string(),
  display_name: z.string().nullable(),
  is_active: z.boolean(),
  created_at: date,
  // user_roles.user_id jest kluczem głównym, więc PostgREST zwraca obiekt; tablica na wszelki wypadek. Relacja
  // wskazana nazwą klucza: granted_by też wskazuje profiles (inaczej PGRST201).
  role: z
    .union([z.object({ role: RoleEnum }), z.array(z.object({ role: RoleEnum })).max(1)])
    .nullable()
    .transform((v) => (Array.isArray(v) ? (v[0]?.role ?? null) : (v?.role ?? null))),
});
export type Member = { id: string; email: string; name: string | null; active: boolean; createdAt: Date; role: Role | null };

const Invitation = z.object({
  id: z.guid(),
  email: z.string(),
  role: RoleEnum,
  created_at: date,
  expires_at: date,
  used_at: nullableDate,
  revoked_at: nullableDate,
  bootstrap: z.boolean(),
  used_by: z.guid().nullable(),
});
export type InvitationState = "open" | "expired" | "used" | "revoked";
export type Invitation = {
  id: string;
  email: string;
  role: Role;
  createdAt: Date;
  expiresAt: Date;
  state: InvitationState;
  bootstrap: boolean;
  usedBy: string | null;
};

export function invitationState(i: { used_at: Date | null; revoked_at: Date | null; expires_at: Date }, now: Date): InvitationState {
  if (i.used_at) return "used";
  if (i.revoked_at) return "revoked";
  return i.expires_at.getTime() <= now.getTime() ? "expired" : "open";
}

function fail(what: string, error: { code?: string } | null): never {
  console.error(`admin: ${what} failed`, { code: error?.code });
  throw new Error(`Nie udało się wczytać: ${what}.`);
}

export async function listMembers(supabase: Supabase): Promise<Member[]> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, display_name, is_active, created_at, role:user_roles!user_roles_user_id_fkey(role)")
    .order("email")
    .limit(500);
  if (error) fail("lista kont", error);
  return z
    .array(Member)
    .parse(data)
    .map((m) => ({ id: m.id, email: m.email, name: m.display_name, active: m.is_active, createdAt: m.created_at, role: m.role }));
}

// Ostatnie 100 zaproszeń (otwarte i historia); starsze są w dzienniku zmian.
export async function listInvitations(supabase: Supabase, now: Date): Promise<Invitation[]> {
  const { data, error } = await supabase
    .from("invitations")
    .select("id, email, role, created_at, expires_at, used_at, revoked_at, bootstrap, used_by")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) fail("zaproszenia", error);
  return z
    .array(Invitation)
    .parse(data)
    .map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role,
      createdAt: i.created_at,
      expiresAt: i.expires_at,
      state: invitationState(i, now),
      bootstrap: i.bootstrap,
      usedBy: i.used_by,
    }));
}

// Konta z wykorzystanego zaproszenia startowego: roli i stanu nie zmienia żaden admin (migracja
// f8_protect_bootstrap_admin), więc ekran nie pokazuje przy nich formularzy.
export function bootstrapAccountIds(invitations: Invitation[]): Set<string> {
  return new Set(invitations.flatMap((i) => (i.bootstrap && i.usedBy ? [i.usedBy] : [])));
}

export async function listAllowedDomains(supabase: Supabase): Promise<string[]> {
  const { data, error } = await supabase.from("allowed_domains").select("domain").order("domain");
  if (error) fail("domeny", error);
  return z
    .array(z.object({ domain: z.string() }))
    .parse(data)
    .map((d) => d.domain);
}
