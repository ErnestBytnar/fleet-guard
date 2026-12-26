import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { Nums } from "@/components/ui/nums";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { formatParam } from "@/lib/rules/params";
import { RULES } from "@/lib/rules/registry";
import { activeVersions, listRuleVersions } from "@/lib/rules/version-queries";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "Reguły wykrywania · Fleet Guard" };

// Reguły i ich aktywne progi (D-051, D-052). Zmiana progów: podgląd na historii, potem nowa wersja z komentarzem.
export default async function RulesPage() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");
  const supabase = await createClient();
  const active = activeVersions(await listRuleVersions(supabase));

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <Link href="/administracja" className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Administracja
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reguły wykrywania</h1>
        <p className="mt-1 text-sm text-muted">
          Aktywne progi każdej reguły. Zmianę progu najpierw sprawdź na historii: podgląd pokazuje, które alerty by zniknęły,
          a które doszły. Zapis tworzy nową wersję reguły.
        </p>
      </div>
      <ul className={`${cardClass} divide-y divide-line`}>
        {RULES.map((rule) => {
          const version = active.get(rule.code);
          return (
            <li key={rule.code}>
              <Link href={`/administracja/reguly/${rule.code}`} className="flex flex-col gap-1.5 p-3.5 hover:bg-raised">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-faint">{rule.code}</span>
                  <Badge tone={version && version.version > 1 ? "accent" : "muted"}>wersja {version?.version ?? 1}</Badge>
                </span>
                <span className="font-medium leading-tight">{rule.title}</span>
                <span className="text-xs text-muted">
                  {rule.params.length === 0 ? (
                    "bez progów liczbowych"
                  ) : (
                    <Nums>{rule.params.map((p) => `${p.label}: ${formatParam(p, version?.params[p.key] ?? p.default)}`).join(" · ")}</Nums>
                  )}
                </span>
                {version && version.version > 1 && (
                  <span className="text-xs text-faint">
                    od <Nums>{formatDateTime(version.createdAt)}</Nums>
                    {version.author ? `, ${version.author}` : ""}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
