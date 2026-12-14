// Tekst z liczbami: ciągi cyfr (z separatorami tysięcy, dziesiętnymi, godziną i zakresem „08:00–12:00”) w kroju mono
// z równymi cyframi, reszta zwykłym krojem. Tylko wyświetlanie: tekst się nie zmienia. Cyfry sklejone z literami
// („e2e”, „RZ 1234A”, identyfikatory) zostają bez zmian: to nie liczby. \u00a0 i \u202f: spacje w liczbach z Intl.
const NUMBER = /(?<![\p{L}\d_])(\d(?:[\d.,:\u00a0\u202f]*\d)?(?:[–-]\d(?:[\d.,:\u00a0\u202f]*\d)?)?)(?![\p{L}\d_])/u;

export function Nums({ children }: { children: string }) {
  return (
    <>
      {children.split(NUMBER).map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className="tabular">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}
