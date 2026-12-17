import { CarIcon } from "@/components/ui/icons";

// Miniatura auta z podpisanego adresu (prywatny bucket, D-044); bez zdjęcia ikona.
export function VehiclePhoto({ url, name, className = "size-16" }: { url?: string; name: string; className?: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- podpisany adres z Supabase Storage, ważny 1 h
    <img src={url} alt={`Zdjęcie: ${name}`} loading="lazy" className={`${className} shrink-0 rounded-xl bg-raised object-cover`} />
  ) : (
    <span className={`${className} grid shrink-0 place-items-center rounded-xl bg-raised text-faint`} aria-hidden>
      <CarIcon className="size-6" />
    </span>
  );
}
