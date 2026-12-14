import Link from "next/link";
import { signOut } from "@/app/auth/actions";
import { LogoutIcon } from "@/components/ui/icons";
import { buttonClass } from "@/components/ui/styles";
import { getViewer, ROLE_LABELS, type Role } from "@/lib/auth/viewer";
import { BottomNav, TopNav, type NavItem } from "./nav";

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
  if (role === "employee") return drive;
  if (role === "accounting") return [...review, { href: "/zajetosc", label: "Zajętość" }];
  return [];
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewer();
  const items = navItems(viewer.role);

  const who = viewer.name ?? viewer.email;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/85 pt-[env(safe-area-inset-top)] backdrop-blur-lg">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-4 px-4">
          <Link href="/" className="flex min-h-11 items-center gap-2.5 font-semibold tracking-tight">
            <span className="grid size-8 place-items-center rounded-lg bg-accent text-sm font-bold text-on-accent">FG</span>
            <span className="hidden sm:inline">Fleet Guard</span>
          </Link>
          <TopNav items={items} />
          <div className="ml-auto flex items-center gap-2">
            <div className="hidden text-right leading-tight sm:block">
              <p className="max-w-48 truncate text-sm">{who}</p>
              {viewer.role && <p className="text-xs text-faint">{ROLE_LABELS[viewer.role]}</p>}
            </div>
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
        <footer className="mt-10 flex justify-center">
          <Link href="/prywatnosc" className="flex min-h-11 items-center px-3 text-xs text-faint underline-offset-4 hover:text-fg hover:underline">
            Prywatność: jakie dane zbieramy
          </Link>
        </footer>
      </div>

      <BottomNav items={items} />
    </div>
  );
}
