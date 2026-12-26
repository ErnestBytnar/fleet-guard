import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeftIcon } from "@/components/ui/icons";
import { cardClass } from "@/components/ui/styles";

export const metadata: Metadata = { title: "Prywatność · Fleet Guard" };

// Informacja dla pracowników (RODO art. 13; kadry: „pracownicy muszą o tym wiedzieć”; analiza §3, D-036).
// Publiczna: dostępna także przed zalogowaniem. Treść opisuje dane, które aplikacja naprawdę zapisuje (migracje,
// allowlista Tessie); okresy przechowywania ustala polityka firmy [Z].

const DATA: { what: string; items: string[] }[] = [
  {
    what: "Konto",
    items: ["adres e-mail i imię z konta Google (bez hasła: logowanie tylko przez Google)", "rola w aplikacji i to, czy konto jest aktywne"],
  },
  {
    what: "Rezerwacje i użycie aut",
    items: [
      "auto, okres i cel rezerwacji, kto ją utworzył",
      "godzina odbioru i zwrotu, stan licznika wpisany przy odbiorze i zwrocie",
      "przy zwrocie wpisanym przez administratora: powód",
    ],
  },
  {
    what: "Karty paliwowe (plik od operatora kart)",
    items: ["data i godzina, auto, ostatnie 4 cyfry karty, stacja, litry, kwota, podpis z paragonu"],
  },
  {
    what: "Tesla (z serwisu Tessie)",
    items: [
      "przejazdy: początek, koniec, liczba kilometrów, stan licznika",
      "ładowania: czas, energia, koszt, rodzaj ładowarki (firmowa, Supercharger, inna)",
      "nie zapisujemy tras, lokalizacji, adresów, prędkości ani stanu baterii",
    ],
  },
  {
    what: "Alerty i dziennik zmian",
    items: [
      "alerty: auto, okres, wyjaśnienie z danymi źródłowymi, osoby, których rezerwacje są w tych danych, komentarz zamknięcia",
      "dziennik zmian: kto, kiedy i co zmienił w rezerwacjach, licznikach, rolach, zaproszeniach i alertach",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-6 pb-16">
      <Link href="/" className="-my-3 flex min-h-11 items-center gap-1 self-start text-sm text-muted hover:text-fg">
        <ChevronLeftIcon className="size-4" /> Fleet Guard
      </Link>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Prywatność: jakie dane zbiera Fleet Guard</h1>
        <p className="mt-2 text-muted">
          Fleet Guard służy do rezerwacji aut służbowych, rozliczania paliwa i ładowania oraz wykrywania nieprawidłowości w tych
          danych. Ta strona mówi, co zapisujemy, po co, kto to widzi, jak długo to przechowujemy i jakie masz prawa.
        </p>
      </div>

      <section className={`${cardClass} flex flex-col gap-4 p-5`} aria-labelledby="what">
        <h2 id="what" className="text-lg font-semibold">
          Co zapisujemy
        </h2>
        {DATA.map((d) => (
          <div key={d.what}>
            <h3 className="font-medium">{d.what}</h3>
            <ul className="mt-1 list-disc pl-5 text-sm text-muted">
              {d.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </div>
        ))}
        <p className="text-sm text-muted">
          Aplikacja nie używa narzędzi analitycznych ani reklam. Ciasteczka służą tylko do utrzymania zalogowania. Nie wysyłamy
          Twoich danych do modeli AI.
        </p>
      </section>

      <section className={`${cardClass} flex flex-col gap-2 p-5`} aria-labelledby="why">
        <h2 id="why" className="text-lg font-semibold">
          Po co i na jakiej podstawie
        </h2>
        <ul className="list-disc pl-5 text-sm text-muted">
          <li>żeby auto było dostępne dla tego, kto je zarezerwował, i żeby rezerwacje się nie nakładały;</li>
          <li>żeby rozliczyć koszty paliwa i ładowania;</li>
          <li>żeby wykrywać rozbieżności w danych auta (np. tankowanie bez rezerwacji, luka w liczniku) i chronić mienie firmy.</li>
        </ul>
        <p className="text-sm text-muted">
          Podstawą jest prawnie uzasadniony interes pracodawcy (art. 6 ust. 1 lit. f RODO): korzystanie z mienia firmy i jego
          ochrona.
        </p>
      </section>

      <section className={`${cardClass} flex flex-col gap-2 p-5`} aria-labelledby="alerts">
        <h2 id="alerts" className="text-lg font-semibold">
          Alert to nie oskarżenie
        </h2>
        <p className="text-sm text-muted">
          Alert dotyczy auta i okresu, nie osoby. Osoba „powiązana” to ta, której rezerwacja występuje w danych alertu; to nie
          oznacza sprawstwa. Aplikacja nie podejmuje żadnych decyzji wobec pracowników: każdy alert sprawdza człowiek, a zamknięcie
          wymaga komentarza. Administrator nie zamyka alertu, w którym sam jest powiązany.
        </p>
      </section>

      <section className={`${cardClass} flex flex-col gap-2 p-5`} aria-labelledby="who">
        <h2 id="who" className="text-lg font-semibold">
          Kto widzi Twoje dane
        </h2>
        <ul className="list-disc pl-5 text-sm text-muted">
          <li>
            <span className="text-fg">Ty</span>: swoje rezerwacje, liczniki, tankowania, przejazdy i ładowania.
          </li>
          <li>
            <span className="text-fg">Inni pracownicy</span>: tylko to, że auto jest zajęte w danym czasie, bez nazwiska i celu.
          </li>
          <li>
            <span className="text-fg">Księgowość</span>: raporty i alerty, tylko do odczytu.
          </li>
          <li>
            <span className="text-fg">Administrator floty</span>: wszystkie dane potrzebne do zarządzania flotą i alertów.
          </li>
        </ul>
        <p className="text-sm text-muted">Alerty dotyczące okresu Twojej rezerwacji widzisz w zakładce „Wyjaśnienia”: bez danych źródłowych i bez danych innych osób. Możesz dodać wyjaśnienie; czyta je tylko administrator floty, księgowość nie. Pełne dane alertu udostępniamy na wniosek (niżej).</p>
        <p className="text-sm text-muted">
          Raport kosztów przejazdów (administrator i księgowość) pokazuje dla każdej osoby i auta liczbę użyć, kilometry i szacowany
          koszt: km × norma spalania auta × cena. Służy do rozliczenia kosztów; nie ocenia stylu jazdy ani spalania osoby.
        </p>
      </section>

      <section className={`${cardClass} flex flex-col gap-2 p-5`} aria-labelledby="map">
        <h2 id="map" className="text-lg font-semibold">
          Mapa, lista celów i zdjęcia aut
        </h2>
        <ul className="list-disc pl-5 text-sm text-muted">
          <li>
            <span className="text-fg">Mapa „Gdzie odebrać auto”</span>: po wybraniu auta w formularzu rezerwacji przeglądarka pobiera
            mapę z serwisu OpenStreetMap (openstreetmap.org, OpenStreetMap Foundation). OpenStreetMap dostaje wtedy Twój adres IP
            i informacje o przeglądarce, bez adresu strony Fleet Guard i bez naszych plików cookie. Mapa pokazuje stałe miejsce
            postoju auta firmy, a nie położenie auta ani Twoje.
          </li>
          <li>
            <span className="text-fg">Lista celów</span>: cel wpisany w „Inne” trafia na wspólną listę widoczną dla wszystkich (bez
            autora). Nie wpisuj tam nazwisk ani spraw prywatnych; administrator może wpis ukryć.
          </li>
          <li>
            <span className="text-fg">Zdjęcia aut</span>: przed zapisem usuwamy z nich metadane (lokalizację, czas wykonania, model
            telefonu).
          </li>
        </ul>
      </section>

      <section className={`${cardClass} flex flex-col gap-2 p-5`} aria-labelledby="how-long">
        <h2 id="how-long" className="text-lg font-semibold">
          Jak długo
        </h2>
        <ul className="list-disc pl-5 text-sm text-muted">
          <li>rezerwacje, liczniki, transakcje, przejazdy i ładowania: przez okres wymagany do rozliczeń i przechowywania dokumentów księgowych;</li>
          <li>alerty: do zamknięcia sprawy i upływu terminów ewentualnych roszczeń;</li>
          <li>konto: do zakończenia współpracy; potem jest wyłączane, a dane historyczne zostają przy rozliczeniach;</li>
          <li>
            dziennik zmian: tak długo jak dane, których dotyczy. Aplikacja nie pozwala go edytować ani usuwać nikomu, także
            administratorowi: to zabezpieczenie przed zacieraniem śladów, również na Twoją korzyść.
          </li>
        </ul>
        <p className="text-sm text-muted">Dokładne okresy określa polityka przechowywania danych firmy.</p>
      </section>

      <section className={`${cardClass} flex flex-col gap-2 p-5`} aria-labelledby="rights">
        <h2 id="rights" className="text-lg font-semibold">
          Twoje prawa
        </h2>
        <ul className="list-disc pl-5 text-sm text-muted">
          <li>
            dostęp do swoich danych i ich kopii, także do alertów, w których jesteś osobą powiązaną: kopię w formacie JSON albo CSV pobierzesz
            sam po zalogowaniu na stronie{" "}
            <Link href="/moje-dane" className="text-accent hover:underline">
              „Moje dane”
            </Link>{" "}
            (do 3 razy na godzinę);
          </li>
          <li>sprostowanie błędnych danych (np. błędnie wpisanego licznika: unieważnia go administrator z podaniem powodu);</li>
          <li>usunięcie albo ograniczenie przetwarzania, gdy dane nie są już potrzebne do celów wyżej;</li>
          <li>sprzeciw wobec przetwarzania opartego na uzasadnionym interesie;</li>
          <li>skarga do Prezesa Urzędu Ochrony Danych Osobowych.</li>
        </ul>
        <p className="text-sm text-muted">
          Administratorem danych jest pracodawca. Wnioski kieruj do działu kadr albo do administratora floty.
        </p>
      </section>
    </main>
  );
}
