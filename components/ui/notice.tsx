import { Nums } from "./nums";

type Tone = "info" | "success" | "warning" | "error";

const tones: Record<Tone, string> = {
  info: "border-accent/30 bg-accent-soft text-fg",
  success: "border-ok/30 bg-ok-soft text-fg",
  warning: "border-warn/30 bg-warn-soft text-fg",
  error: "border-danger/40 bg-danger-soft text-fg",
};

const dots: Record<Tone, string> = { info: "bg-accent", success: "bg-ok", warning: "bg-warn", error: "bg-danger" };

// Komunikat w treści strony. Błędy z role="alert", żeby czytnik ekranu ogłosił je od razu.
export function Notice({ tone = "info", title, children }: { tone?: Tone; title?: string; children?: React.ReactNode }) {
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex gap-3 rounded-xl border p-3.5 text-sm ${tones[tone]}`}>
      <span className={`mt-1.5 size-2 shrink-0 rounded-full ${dots[tone]}`} aria-hidden />
      <div className="flex flex-col gap-0.5">
        {title && (
          <p className="font-medium">
            <Nums>{title}</Nums>
          </p>
        )}
        {children && <div className="text-muted">{children}</div>}
      </div>
    </div>
  );
}
