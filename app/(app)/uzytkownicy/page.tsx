import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { initials } from "@/components/ui/initials";
import { Notice } from "@/components/ui/notice";
import { cardClass } from "@/components/ui/styles";
import { bootstrapAccountIds, listAllowedDomains, listInvitations, listMembers, type InvitationState } from "@/lib/admin/users";
import { ROLE_LABELS, getViewer } from "@/lib/auth/viewer";
import type { Tone } from "@/lib/reservations/status";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";
import { ActiveForm, InviteForm, RevokeInvitationForm, RoleForm } from "./forms";
import { Nums } from "@/components/ui/nums";

export const metadata: Metadata = { title: "Użytkownicy · Fleet Guard" };

const Query = z.object({
  zaproszono: z.literal("1").optional().catch(undefined),
  uniewazniono: z.literal("1").optional().catch(undefined),
  rola: z.literal("1").optional().catch(undefined),
  wlaczono: z.literal("1").optional().catch(undefined),
  wylaczono: z.literal("1").optional().catch(undefined),
});

const STATE_LABELS: Record<InvitationState, [string, Tone]> = {
  open: ["Ważne", "accent"],
  expired: ["Wygasłe", "muted"],
  used: ["Wykorzystane", "ok"],
  revoked: ["Unieważnione", "muted"],
};

// Dostęp do aplikacji (D-010): domena firmowa (lista tylko do odczytu, zmienia ją właściciel bazy, D-030) albo
// zaproszenie z rolą nadawaną przy pierwszym logowaniu. Tu admin zaprasza (np. konta rekruterów), unieważnia
// zaproszenia, zmienia role i wyłącza konta. Tylko admin; uprawnienia sprawdzają funkcje bazy.
// Adres e-mail łamany przed „@”, gdy się nie mieści (zamiast cięcia w środku nazwy); <wbr> nie zmienia tekstu.
function Email({ value }: { value: string }) {
  const at = value.indexOf("@");
  if (at <= 0) return <>{value}</>;
  return (
    <>
      {value.slice(0, at)}
      <wbr />
      {value.slice(at)}
    </>
  );
}

export default async function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const query = Query.parse(await searchParams);
  const supabase = await createClient();
  const now = new Date();
  const [members, invitations, domains] = await Promise.all([listMembers(supabase), listInvitations(supabase, now), listAllowedDomains(supabase)]);
  const open = invitations.filter((i) => i.state === "open");
  const history = invitations.filter((i) => i.state !== "open");
  const bootstrap = bootstrapAccountIds(invitations);

  const success = query.zaproszono
    ? "Zaproszenie zapisane. Osoba loguje się przez Google tym adresem i dostaje rolę."
    : query.uniewazniono
      ? "Zaproszenie unieważnione."
      : query.rola
        ? "Rola zmieniona."
        : query.wylaczono
          ? "Konto wyłączone: dostęp znika od razu, także przy ważnej sesji."
          : query.wlaczono
            ? "Konto włączone."
            : null;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link href="/administracja" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Administracja
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Użytkownicy i zaproszenia</h1>
        <p className="mt-1 text-sm text-muted">
          Dostęp ma konto Google z domeny firmy albo z ważnym zaproszeniem. Każda zmiana trafia do dziennika zmian.
        </p>
      </div>

      {success && <Notice tone="success" title={success} />}

      <section className={`${cardClass} flex flex-col gap-4 p-5`} aria-labelledby="invite-heading">
        <h2 id="invite-heading" className="text-lg font-semibold">
          Zaproś osobę
        </h2>
        <InviteForm />
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="open-heading">
        <h2 id="open-heading" className="text-lg font-semibold">
          Ważne zaproszenia <span className="text-sm font-normal text-muted">(<span className="tabular">{open.length}</span>)</span>
        </h2>
        {open.length === 0 ? (
          <div className={`${cardClass} p-6 text-center text-sm text-muted`}>Brak ważnych zaproszeń.</div>
        ) : (
          <ul className="flex flex-col gap-3">
            {open.map((i) => (
              <li key={i.id} className={`${cardClass} flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between`}>
                <div className="min-w-0">
                  <p className="truncate font-medium">{i.email}</p>
                  <p className="text-sm text-muted">
                    {ROLE_LABELS[i.role]} · ważne do <Nums>{formatDateTime(i.expiresAt)}</Nums>
                  </p>
                </div>
                <RevokeInvitationForm id={i.id} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="members-heading">
        <h2 id="members-heading" className="text-lg font-semibold">
          Konta <span className="text-sm font-normal text-muted">(<span className="tabular">{members.length}</span>)</span>
        </h2>
        <ul className="flex flex-col gap-3">
          {members.map((m) => {
            const self = m.id === viewer.id;
            const owner = bootstrap.has(m.id);
            return (
              <li key={m.id} className={`${cardClass} flex flex-col gap-3 p-4`}>
                <div className="flex items-start gap-3">
                  <span
                    className={`grid size-10 shrink-0 place-items-center rounded-full border text-sm font-semibold ${
                      m.active ? "border-line-strong bg-raised text-muted" : "border-danger/30 bg-danger-soft text-danger"
                    }`}
                    aria-hidden
                  >
                    {initials(m.name, m.email)}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="min-w-0 leading-snug">
                      <p className={`font-medium ${m.name ? "truncate" : "break-words"}`}>{m.name ?? <Email value={m.email} />}</p>
                      {m.name && (
                        <p className="text-sm break-words text-muted">
                          <Email value={m.email} />
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 empty:hidden">
                      {/* Rolę osoby z formularzem pokazuje pole wyboru niżej; znacznik tylko przy koncie bez formularza. */}
                      {m.role && (self || owner) && <Badge tone={m.role === "admin" ? "accent" : "muted"}>{ROLE_LABELS[m.role]}</Badge>}
                      {!m.active && <Badge tone="danger">Wyłączone</Badge>}
                      {owner && <Badge tone="muted">Konto startowe</Badge>}
                      {self && <Badge tone="ok">Ty</Badge>}
                    </div>
                  </div>
                  {!self && !owner && <ActiveForm id={m.id} active={m.active} />}
                </div>
                {owner && !self && <p className="text-xs text-muted">Konto właściciela floty: rolę i stan zmienia tylko właściciel bazy.</p>}
                {!self && !owner && <RoleForm id={m.id} role={m.role} />}
                {/* D-048: po wyłączeniu konta przyszłe rezerwacje zostają i blokują auta; admin przenosi albo anuluje. */}
                {!self && (
                  <Link href={`/rezerwacje?osoba=${m.id}`} className="text-xs text-accent underline-offset-2 hover:underline">
                    Aktywne rezerwacje tej osoby
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={`${cardClass} flex flex-col gap-2 p-5`} aria-labelledby="domains-heading">
        <h2 id="domains-heading" className="text-lg font-semibold">
          Domeny firmowe
        </h2>
        {domains.length === 0 ? (
          <p className="text-sm text-muted">Brak domen: dostęp tylko przez zaproszenia.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {domains.map((d) => (
              <li key={d}>
                <Badge tone="muted">{d}</Badge>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted">Listę domen zmienia właściciel bazy (SQL), nie aplikacja (README, „Zmiany względem analizy”).</p>
      </section>

      {history.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="history-heading">
          <h2 id="history-heading" className="text-lg font-semibold">
            Historia zaproszeń
          </h2>
          <ul className={`${cardClass} divide-y divide-line`}>
            {history.map((i) => {
              const [label, tone] = STATE_LABELS[i.state];
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <span className="min-w-0 truncate">
                    {i.email} <span className="text-muted">· {ROLE_LABELS[i.role]}</span>
                    {i.bootstrap && <span className="text-muted"> · startowe</span>}
                  </span>
                  <span className="flex items-center gap-2 text-xs text-faint">
                    <Nums>{formatDateTime(i.createdAt)}</Nums>
                    <Badge tone={tone}>{label}</Badge>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
