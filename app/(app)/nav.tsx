"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertIcon, CalendarIcon, ListIcon, PlusIcon, ReportIcon } from "@/components/ui/icons";

export type NavItem = { href: "/rezerwuj" | "/moje" | "/zajetosc" | "/alerty" | "/raporty"; label: string };

const ICONS = { "/rezerwuj": PlusIcon, "/moje": ListIcon, "/zajetosc": CalendarIcon, "/alerty": AlertIcon, "/raporty": ReportIcon } as const;

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

// Nazwa sekcji pod nazwą aplikacji w nagłówku na telefonie: po przewinięciu widać, gdzie się jest.
const SECTIONS: [prefix: string, label: string][] = [
  ["/rezerwuj", "Rezerwacja"],
  ["/moje", "Moje rezerwacje"],
  ["/zajetosc", "Zajętość"],
  ["/alerty", "Alerty"],
  ["/raporty", "Raporty"],
  ["/import", "Import transakcji"],
  ["/zwroty", "Auta wydane"],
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
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-canvas/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg md:hidden"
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
                className={`flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium ${active ? "text-accent" : "text-faint hover:text-muted"}`}
              >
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
                className={`rounded-lg px-3 py-2 text-sm font-medium ${active ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
