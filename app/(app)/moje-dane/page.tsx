import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DownloadIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Nums } from "@/components/ui/nums";
import { buttonClass, cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { MY_DATA_SECTIONS } from "@/lib/me/data";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/time";

export const metadata: Metadata = { title: "Moje dane · Fleet Guard" };

const Summary = z.object({ exports_last_hour: z.number(), last_export_at: z.string().nullable() }).catchall(z.unknown());
const ERRORS: Record<string, string> = {
  limit: "Limit eksportów: 3 na godzinę. Spróbuj później.",
  format: "Wybierz format pliku.",
  sesja: "Zaloguj się ponownie.",
  "1": "Nie udało się przygotować pliku. Spróbuj ponownie za chwilę.",
};
const LIMIT = 3;

// „Moje dane” (D-056): liczby z public.my_data_summary() i pobranie kopii (JSON albo ZIP z CSV) przez POST.
export default async function MyDataPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getViewer();
  if (!viewer.role) redirect("/");
  const blad = (await searchParams).blad;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_data_summary");
  if (error) {
    console.error("my data: summary failed", { code: error.code });
    throw new Error("Nie udało się pobrać podsumowania danych.");
  }
  const summary = Summary.parse(data);
  const left = Math.max(0, LIMIT - summary.exports_last_hour);
  const count = (key: string) => (typeof summary[key] === "number" ? (summary[key] as number) : 0);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Moje dane</h1>
        <p className="mt-1 text-sm text-muted">
          Kopia danych o Tobie zapisanych w Fleet Guard (RODO art. 15) w formacie do przeniesienia (art. 20). Dane innych osób zastępujemy
          słowami „inna osoba”. Więcej w <Link href="/prywatnosc" className="text-accent hover:underline">informacji o prywatności</Link>.
        </p>
      </div>
      {typeof blad === "string" && ERRORS[blad] && <Notice tone="error" title={ERRORS[blad]} />}

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <h2 className="text-base font-semibold">Co zawiera kopia</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted">Profil i rola</dt>
            <dd>{viewer.email}</dd>
          </div>
          {MY_DATA_SECTIONS.filter((s) => s.key !== "data_exports").map((s) => (
            <div key={s.key}>
              <dt className="text-xs text-muted">{s.title}</dt>
              <dd className="text-lg font-semibold">
                <Nums>{String(count(s.key))}</Nums>
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted">
          Alerty bez opisu i danych źródłowych (zawierają dane innych osób); o pełne dane alertu możesz poprosić administratora. Dziennik zmian
          nie wchodzi do kopii.
        </p>
      </section>

      <section className={`${cardClass} flex flex-col gap-3 p-5`}>
        <h2 className="text-base font-semibold">Pobierz</h2>
        <form method="post" action="/moje-dane/eksport" className="flex flex-col gap-2 sm:flex-row">
          <button type="submit" name="format" value="json" className={buttonClass({ block: true })} disabled={left === 0}>
            <DownloadIcon className="size-4" /> Pobierz JSON
          </button>
          <button type="submit" name="format" value="csv" className={buttonClass({ variant: "secondary", block: true })} disabled={left === 0}>
            <DownloadIcon className="size-4" /> Pobierz CSV (ZIP)
          </button>
        </form>
        <p className="text-xs text-muted">
          <Nums>{`Pozostało ${left} z ${LIMIT} pobrań w tej godzinie.`}</Nums>
          {summary.last_export_at && (
            <>
              {" "}
              Ostatnie pobranie <Nums>{formatDateTime(new Date(summary.last_export_at))}</Nums>.
            </>
          )}{" "}
          Każde pobranie trafia do dziennika zmian.
        </p>
      </section>
    </div>
  );
}
