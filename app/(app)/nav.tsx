"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { AlertIcon, CalendarIcon, ListIcon, PlusIcon, ReportIcon } from "@/components/ui/icons";

export type NavItem = { href: "/rezerwuj" | "/moje" | "/zajetosc" | "/alerty" | "/raporty" | "/wyjasnienia"; label: string };

const ICONS = { "/rezerwuj": PlusIcon, "/moje": ListIcon, "/zajetosc": CalendarIcon, "/alerty": AlertIcon, "/raporty": ReportIcon, "/wyjasnienia": AlertIcon } as const;

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

// Wskaźnik „ładuje się” na klikniętej pozycji (useLinkStatus): bez loading.tsx, więc przekierowania z kontroli roli
// zostają prawdziwymi 307. Element jest zawsze w układzie, zmienia się tylko przezroczystość (bez przesunięć).
function PendingBar({ className }: { className: string }) {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute rounded-full bg-accent transition-opacity ${pending ? "animate-pulse opacity-100" : "opacity-0"} ${className}`}
    />
  );
}

// Nazwa sekcji pod nazwą aplikacji w nagłówku na telefonie: po przewinięciu widać, gdzie się jest.
const SECTIONS: [prefix: string, label: string][] = [
  ["/rezerwuj", "Rezerwacja"],
  ["/moje-dane", "Moje dane"],
  ["/moje", "Moje rezerwacje"],
  ["/zajetosc", "Zajętość"],
  ["/alerty", "Alerty"],
  ["/wyjasnienia", "Wyjaśnienia"],
  ["/raporty", "Raporty"],
  ["/import", "Import transakcji"],
  ["/zwroty", "Auta wydane"],
  ["/auta", "Auta"],
  ["/cele", "Cele rezerwacji"],
  ["/rezerwacje", "Rezerwacje"],
  ["/administracja", "Administracja"],
  ["/sprawy", "Sprawy"],
  ["/tessie", "Tesla"],
  ["/uzytkownicy", "Użytkownicy"],
];

export function SectionLabel() {
  const pathname = usePathname();
  const label = SECTIONS.find(([prefix]) => isActive(pathname, prefix))?.[1];
  if (!label) return null;
  return <span className="block truncate text-xs font-normal text-faint sm:hidden">{label}</span>;
}

// Telefon: pasek u dołu, w zasięgu kciuka (najwyżej 5 pozycji). Ukryty, gdy jest tylko jedna.
export function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  if (items.length < 2) return null;
  return (
    <nav
      aria-label="Główna nawigacja"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-canvas/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg md:hidden print:hidden"
    >
      <ul className="mx-auto grid max-w-xl" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map(({ href, label }) => {
          const Icon = ICONS[href];
          const active = isActive(pathname, href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`relative flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium ${active ? "text-accent" : "text-faint hover:text-muted"}`}
              >
                <PendingBar className="inset-x-5 top-0 h-0.5" />
                <Icon className="size-6" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

// Komputer: te same pozycje w nagłówku.
export function TopNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Główna nawigacja" className="hidden md:block">
      <ul className="flex items-center gap-1">
        {items.map(({ href, label }) => {
          const active = isActive(pathname, href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={`relative block rounded-lg px-3 py-2 text-sm font-medium ${active ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
              >
                {label}
                <PendingBar className="inset-x-3 bottom-0.5 h-0.5" />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
