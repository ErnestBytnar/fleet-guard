// Klasy wspólne dla przycisków i linków wyglądających jak przyciski. Cel dotyku ≥ 44 px (wytyczne WCAG/Apple).

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "quietDanger" | "inverse";
type ButtonSize = "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-colors select-none " +
  "disabled:cursor-not-allowed disabled:opacity-50 active:scale-[0.99]";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent-strong hover:text-fg",
  secondary: "border border-line-strong bg-raised text-fg hover:bg-line",
  ghost: "text-muted hover:bg-raised hover:text-fg",
  danger: "border border-danger/40 bg-danger-soft text-danger hover:bg-danger/25",
  // Akcja ostrzegawcza drugiego planu (np. wyłączenie konta): czerwony tekst bez obramowania, nie konkuruje z głównym.
  quietDanger: "text-danger hover:bg-danger-soft",
  // Jasny przycisk na ciemnym tle: logowanie przez Google (wytyczne marki Google: jasny lub ciemny przycisk z logo „G”).
  inverse: "bg-fg text-canvas shadow-lg shadow-black/30 hover:bg-white",
};

const sizes: Record<ButtonSize, string> = {
  md: "min-h-11 px-4 text-sm",
  lg: "min-h-13 px-5 text-base",
};

export function buttonClass({
  variant = "primary",
  size = "md",
  block = false,
}: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean } = {}): string {
  return [base, variants[variant], sizes[size], block ? "w-full" : ""].join(" ");
}

export const inputClass =
  "block w-full min-h-12 rounded-xl border border-line-strong bg-surface px-3.5 text-base text-fg " +
  "placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30";

export const cardClass = "rounded-card border border-line bg-surface";
