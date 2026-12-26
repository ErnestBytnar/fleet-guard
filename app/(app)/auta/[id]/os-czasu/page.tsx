import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronLeftIcon, ReportIcon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Nums } from "@/components/ui/nums";
import { buttonClass, cardClass, inputClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";
import { createClient } from "@/lib/supabase/server";
import { buildTimeline, parseTimelinePeriod, TIMELINE_MAX_DAYS, TIMELINE_SOURCES, type TimelineEvent, type TimelineSource } from "@/lib/timeline/build";
import { loadTimeline } from "@/lib/timeline/queries";
import { dayBounds, formatDayLabel, formatTime, warsawDate } from "@/lib/time";

export const metadata: Metadata = { title: "Oś czasu auta · Fleet Guard" };

const SOURCE_LABELS: Record<TimelineSource, string> = {
  reservation: "Rezerwacje",
  usage: "Wydania i licznik",
  fuel: "Tankowania",
  tesla: "Tesla",
  alert: "Alerty",
  audit: "Dziennik",
};
const SOURCE_BORDER: Record<TimelineSource, string> = {
  reservation: "border-l-src-reservation",
  usage: "border-l-src-usage",
  fuel: "border-l-src-fuel",
  tesla: "border-l-src-tesla",
  alert: "border-l-src-alert",
  audit: "border-l-src-audit",
};
const SOURCE_DOT: Record<TimelineSource, string> = {
  reservation: "bg-src-reservation",
  usage: "bg-src-usage",
  fuel: "bg-src-fuel",
  tesla: "bg-src-tesla",
  alert: "bg-src-alert",
  audit: "bg-src-audit",
};

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

// Oś czasu auta (D-053): admin i księgowość. Wszystkie źródła na jednej osi, zdarzenia poza rezerwacją i luki
// licznika oznaczone kolorem i tekstem. Telefon: lista pionowa dniami; szerszy ekran: kolumna dnia i zdarzenia.
export default async function TimelinePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const viewer = await getViewer();
  if (viewer.role !== "admin" && viewer.role !== "accounting") redirect("/");
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const query = await searchParams;
  const now = new Date();
  const today = warsawDate(now);
  const period = parseTimelinePeriod(one(query.od), one(query.do), today);
  const fallback = parseTimelinePeriod(undefined, undefined, today)!;
  const shown = period ?? fallback;
  const rawKinds = query.rodzaj === undefined ? [] : Array.isArray(query.rodzaj) ? query.rodzaj : [query.rodzaj];
  const available = TIMELINE_SOURCES.filter((s) => s !== "audit" || viewer.role === "admin");
  const kinds = rawKinds.length ? available.filter((s) => rawKinds.includes(s)) : available;

  const supabase = await createClient();
  const [from] = dayBounds(shown.from);
  const [, to] = dayBounds(shown.to);
  const data = await loadTimeline(supabase, id, from, to, viewer.role === "admin" && kinds.includes("audit"));
  if (!data) notFound();
  const events = buildTimeline(data.input).filter((e) => kinds.includes(e.source));
  const outside = events.filter((e) => e.outside).length;
  const gaps = events.filter((e) => e.gap).length;
  const days = groupByDay(events);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Link href={viewer.role === "admin" ? `/auta/${id}` : "/raporty"} className="-my-3 flex min-h-11 w-fit items-center gap-1 pr-2 text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> {viewer.role === "admin" ? data.vehicle.name : "Raporty"}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Oś czasu: {data.vehicle.name}</h1>
        <p className="mt-1 font-mono text-xs text-faint">{data.vehicle.plate}</p>
      </div>

      <form method="get" className={`${cardClass} flex flex-col gap-3 p-4`}>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted">Od</span>
            <input type="date" name="od" defaultValue={shown.from} required className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted">Do (włącznie)</span>
            <input type="date" name="do" defaultValue={shown.to} required className={inputClass} />
          </label>
        </div>
        <fieldset className="flex flex-wrap gap-2">
          <legend className="sr-only">Rodzaje zdarzeń</legend>
          {available.map((s) => (
            <label key={s} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line-strong px-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
              <input type="checkbox" name="rodzaj" value={s} defaultChecked={kinds.includes(s)} className="sr-only" />
              <span className={`size-2.5 rounded-full ${SOURCE_DOT[s]}`} aria-hidden />
              {SOURCE_LABELS[s]}
            </label>
          ))}
        </fieldset>
        <button type="submit" className={buttonClass({ variant: "secondary" })}>
          Pokaż
        </button>
        <p className="text-xs text-faint">Najwyżej {TIMELINE_MAX_DAYS} dni (3 miesiące). Domyślnie bieżący miesiąc.</p>
      </form>

      {!period && <Notice tone="error" title={`Okres: poprawne daty od–do, najwyżej ${TIMELINE_MAX_DAYS} dni. Pokazuję bieżący miesiąc.`} />}
      {data.truncated && <Notice tone="warning" title="Za dużo zdarzeń w okresie.">Część zdarzeń nie zmieściła się na osi. Skróć okres.</Notice>}
      {(outside > 0 || gaps > 0) && (
        <Notice tone="warning" title="W okresie są zdarzenia do sprawdzenia.">
          {outside > 0 && <Nums>{`Poza rezerwacją: ${outside}. `}</Nums>}
          {gaps > 0 && <Nums>{`Luki licznika: ${gaps}.`}</Nums>} Oznaczenie nie wskazuje winnego; to miejsca, gdzie dane się nie zgadzają.
        </Notice>
      )}

      {events.length === 0 ? (
        <EmptyState icon={<ReportIcon className="size-6" />} title="Brak zdarzeń w tym okresie">
          Zmień okres albo zaznacz więcej rodzajów zdarzeń.
        </EmptyState>
      ) : (
        <ol className="flex flex-col gap-4">
          {days.map(([day, list]) => (
            <li key={day} className="grid gap-2 md:grid-cols-[9rem_1fr] md:gap-4">
              <h2 className="text-sm font-semibold text-muted md:pt-3">
                <Nums>{formatDayLabel(day, today)}</Nums>
              </h2>
              <ul className="flex flex-col gap-2">
                {list.map((e) => (
                  <EventCard key={e.key} event={e} today={today} />
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function groupByDay(events: TimelineEvent[]): [string, TimelineEvent[]][] {
  const out = new Map<string, TimelineEvent[]>();
  for (const e of events) {
    const day = warsawDate(e.at);
    out.set(day, [...(out.get(day) ?? []), e]);
  }
  return [...out];
}

function EventCard({ event: e, today }: { event: TimelineEvent; today: string }) {
  const flagged = e.outside || e.gap;
  const endDay = e.end ? warsawDate(e.end) : null;
  const time = e.end
    ? `${formatTime(e.at)} – ${endDay === warsawDate(e.at) ? formatTime(e.end) : `${formatDayLabel(endDay!, today)} ${formatTime(e.end)}`}`
    : formatTime(e.at);
  const body = (
    <div className={`${cardClass} border-l-4 ${SOURCE_BORDER[e.source]} flex flex-col gap-1 p-3 ${flagged ? "ring-2 ring-danger/60" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">
          <Nums>{time}</Nums>
        </span>
        {e.outside && <Badge tone="danger">poza rezerwacją</Badge>}
        {e.gap && <Badge tone="danger">luka licznika</Badge>}
      </div>
      <p className="text-sm font-medium leading-snug">{e.title}</p>
      {e.detail && (
        <p className="text-sm text-muted">
          <Nums>{e.detail}</Nums>
        </p>
      )}
      {e.person && <p className="text-xs text-faint">{e.person}</p>}
    </div>
  );
  return <li>{e.href ? <Link href={e.href} className="block hover:opacity-90">{body}</Link> : body}</li>;
}
