// Dekoracja motywu „Licznik”: cyfry w kafelkach i podziałka kilometrów z bursztynową kreską. Stan licznika jest stałą
// liczbą dla wyglądu, nie pochodzi z bazy i nie odpowiada żadnemu autu. Animacja tylko przy
// motion-safe (prefers-reduced-motion: od razu stan końcowy). Ukryte przed czytnikami ekranu: nic nie znaczy.

const READING = "128734"; // dowolny stan licznika, tylko dekoracja
const DIGITS = READING.length;
const TICKS = 51; // co 2% szerokości; co piąta dłuższa (podziałka 0–50–100–150–200)
const MARKS = ["0", "50", "100", "150", "200 km"];

export function Odometer() {
  return (
    <div aria-hidden className="flex flex-col gap-5 lg:max-w-[30rem]">
      <div className="flex items-end gap-1.5">
        {Array.from({ length: DIGITS }, (_, i) => {
          const last = i === DIGITS - 1;
          return (
            <span
              key={i}
              className={`grid h-19 flex-1 place-items-center overflow-hidden rounded-md border font-mono text-[2.5rem] tabular-nums lg:h-22 lg:w-15.5 lg:flex-none lg:text-5xl ${
                last ? "border-amber-line bg-amber-soft text-amber" : "border-line-strong bg-surface text-fg"
              }`}
            >
              <span className="block motion-safe:animate-roll" style={{ animationDelay: `${last ? 0.32 : i * 0.05}s` }}>
                {READING[i]}
              </span>
            </span>
          );
        })}
        <span className="mb-2.5 ml-1.5 font-mono text-sm text-faint">km</span>
      </div>

      <div className="relative h-8.5 font-mono">
        <div className="absolute inset-x-0 top-0 bottom-3.5">
          {Array.from({ length: TICKS }, (_, i) => (
            <span
              key={i}
              className={`absolute bottom-0 w-px ${i % 5 === 0 ? "h-full bg-line-strong" : "h-[45%] bg-line"}`}
              style={{ left: `calc(${(i * 100) / (TICKS - 1)}% - ${i === TICKS - 1 ? 1 : 0}px)` }}
            />
          ))}
        </div>
        <span className="absolute bottom-3.5 left-0 h-0.5 w-[64%] origin-left bg-amber motion-safe:animate-grow" />
        <div className="absolute inset-x-0 bottom-0 flex justify-between text-[0.625rem] text-faint">
          {MARKS.map((m) => (
            <span key={m}>{m}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
