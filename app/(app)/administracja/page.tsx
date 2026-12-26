import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BoltIcon, CalendarIcon, CarIcon, KeyIcon, RefreshIcon, ReportIcon, ShieldIcon, TagIcon, UploadIcon, UsersIcon } from "@/components/ui/icons";
import { cardClass } from "@/components/ui/styles";
import { getViewer } from "@/lib/auth/viewer";

export const metadata: Metadata = { title: "Administracja · Fleet Guard" };

// Ulepszenie 7: jedno miejsce na ekrany admina, które nie mieszczą się w dolnym pasku (najwyżej 5 pozycji).
// Wcześniej były to skróty na stronie alertów. Link „Administracja” jest w nagłówku (telefon i komputer).
const TOOLS = [
  { href: "/rezerwacje", label: "Rezerwacje", hint: "anulowanie, skrócenie, przeniesienie na inne auto", Icon: CalendarIcon },
  { href: "/zwroty", label: "Auta wydane", hint: "zwrot za osobę, która go nie wpisała", Icon: KeyIcon },
  { href: "/auta", label: "Auta", hint: "dane, karty paliwowe, postój, zdjęcia, ceny", Icon: CarIcon },
  { href: "/import", label: "Import transakcji", hint: "plik CSV od operatora kart", Icon: UploadIcon },
  { href: "/cele", label: "Cele rezerwacji", hint: "poprawa nazw, ukrywanie wpisów", Icon: TagIcon },
  { href: "/administracja/reguly", label: "Reguły wykrywania", hint: "progi, podgląd na historii, wersje", Icon: ReportIcon },
  { href: "/sprawy", label: "Sprawy", hint: "teczki alertów, notatki, PDF i weryfikacja", Icon: ShieldIcon },
  { href: "/administracja/zdrowie", label: "Zdrowie danych", hint: "import, Tessie, cron, uruchomienia reguł", Icon: RefreshIcon },
  { href: "/administracja/retencja", label: "Retencja danych", hint: "pseudonimizacja starych danych (domyślnie wyłączona)", Icon: ShieldIcon },
  { href: "/tessie", label: "Tesla", hint: "synchronizacja z Tessie", Icon: BoltIcon },
  { href: "/uzytkownicy", label: "Użytkownicy", hint: "zaproszenia, role, wyłączanie kont", Icon: UsersIcon },
] as const;

export default async function AdminPage() {
  const viewer = await getViewer();
  if (viewer.role !== "admin") redirect("/");

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Administracja</h1>
        <p className="mt-1 text-sm text-muted">Flota, dane i dostęp. Alerty i raporty są w dolnym pasku.</p>
      </div>
      <ul className={`${cardClass} divide-y divide-line`}>
        {TOOLS.map(({ href, label, hint, Icon }) => (
          <li key={href}>
            <Link href={href} className="flex min-h-14 items-center gap-3 p-3.5 hover:bg-raised">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                <Icon className="size-4.5" />
              </span>
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="font-medium">{label}</span>
                <span className="text-xs text-muted">{hint}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
