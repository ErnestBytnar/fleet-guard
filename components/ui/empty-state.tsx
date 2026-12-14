import { cardClass } from "./styles";
import { Nums } from "./nums";

const tones = {
  neutral: "bg-raised text-faint ring-line",
  ok: "bg-ok-soft text-ok ring-ok/20",
} as const;

// Pusty stan listy: ikona, krótki tytuł, jedno zdanie, co dalej, i opcjonalna akcja. „ok”, gdy brak wpisów to dobra
// wiadomość (brak otwartych alertów, żadne auto nie czeka na zwrot).
export function EmptyState({
  icon,
  title,
  children,
  action,
  tone = "neutral",
}: {
  icon: React.ReactNode;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  tone?: keyof typeof tones;
}) {
  return (
    <div className={`${cardClass} flex flex-col items-center gap-3 px-6 py-10 text-center`}>
      <span className={`grid size-12 place-items-center rounded-2xl ring-1 ${tones[tone]}`}>{icon}</span>
      <div className="flex flex-col gap-1">
        <p className="font-medium">
          <Nums>{title}</Nums>
        </p>
        {children && <p className="max-w-sm text-sm text-pretty text-muted">{children}</p>}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}
