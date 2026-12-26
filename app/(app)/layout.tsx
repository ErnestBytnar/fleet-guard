import Link from "next/link";
import { signOut } from "@/app/auth/actions";
import { LogoutIcon, SlidersIcon } from "@/components/ui/icons";
import { initials } from "@/components/ui/initials";
import { buttonClass } from "@/components/ui/styles";
import { getViewer, ROLE_LABELS, type Role } from "@/lib/auth/viewer";
import { BottomNav, SectionLabel, TopNav, type NavItem } from "./nav";

// Układ zalogowanej części. Kontrola sesji tutaj to tylko wygoda: każda strona i Server Action sprawdza ją sama,
// a o danych decyduje RLS. Pracownik: rezerwacje i zajętość. Admin: to samo oraz alerty i raporty (z importem).
// Księgowość: alerty (bez zamykania), raporty z eksportem i zajętość, bez przycisków zapisu.
function navItems(role: Role | null): NavItem[] {
  const drive: NavItem[] = [
    { href: "/rezerwuj", label: "Rezerwuj" },
    { href: "/moje", label: "Moje" },
    { href: "/zajetosc", label: "Zajętość" },
  ];
  const review: NavItem[] = [
    { href: "/alerty", label: "Alerty" },
    { href: "/raporty", label: "Raporty" },
  ];
  if (role === "admin") return [...drive, ...review];
  // Pracownik: wyjaśnienia alertów, w których jest powiązany (D-054). Admin widzi alerty, a swoje wyjaśnienia
  // otwiera z „Moje”.
  if (role === "employee") return [...drive, { href: "/wyjasnienia", label: "Wyjaśnienia" }];
  if (role === "accounting") return [...review, { href: "/zajetosc", label: "Zajętość" }];
  return [];
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewer();
  const items = navItems(viewer.role);

  const who = viewer.name ?? viewer.email;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 print:hidden border-b border-line bg-canvas/85 pt-[env(safe-area-inset-top)] backdrop-blur-lg">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-4 px-4">
          <Link href="/" className="flex min-h-11 min-w-0 items-center gap-2.5 font-semibold tracking-tight">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-sm font-bold text-on-accent">
              FG
            </span>
            <span className="min-w-0 leading-tight">
              Fleet Guard
              <SectionLabel />
            </span>
          </Link>
          <TopNav items={items} />
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
            {/* D-056: imię i inicjały prowadzą do „Moje dane” (kopia danych osoby, RODO art. 15 i 20). */}
            <Link href="/moje-dane" className="flex min-h-11 items-center gap-2.5 rounded-lg px-1 hover:bg-raised" title="Moje dane" aria-label={`Moje dane (${who})`}>
              <div className="text-right leading-tight">
                <p className="hidden max-w-48 truncate text-sm sm:block">{who}</p>
                {viewer.role && <p className="text-xs text-faint">{ROLE_LABELS[viewer.role]}</p>}
              </div>
              <span
                className="grid size-8 shrink-0 place-items-center rounded-full border border-line-strong bg-raised text-xs font-semibold text-muted"
                aria-hidden
              >
                {initials(viewer.name, viewer.email)}
              </span>
            </Link>
            {viewer.role === "admin" && (
              <Link href="/administracja" className={buttonClass({ variant: "ghost" })} aria-label="Administracja">
                <SlidersIcon />
                <span className="hidden md:inline">Administracja</span>
              </Link>
            )}
            <form action={signOut}>
              <button type="submit" className={buttonClass({ variant: "ghost" })} aria-label="Wyloguj">
                <LogoutIcon />
                <span className="hidden md:inline">Wyloguj</span>
              </button>
            </form>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl flex-1 px-4 pt-5 pb-28 md:pb-12">
        {viewer.role ? (
          children
        ) : (
          <div className="mx-auto max-w-md py-16 text-center">
            <h1 className="text-xl font-semibold">Brak dostępu</h1>
            <p className="mt-2 text-muted">
              Twoje konto nie ma aktywnej roli w Fleet Guard. Jeśli to pomyłka, skontaktuj się z administratorem floty.
            </p>
          </div>
        )}
        <footer className="mt-10 flex justify-center print:hidden">
          <Link href="/prywatnosc" className="flex min-h-11 items-center px-3 text-xs text-faint underline-offset-4 hover:text-fg hover:underline">
            Prywatność: jakie dane zbieramy
          </Link>
        </footer>
      </div>

      <BottomNav items={items} />
    </div>
  );
}
