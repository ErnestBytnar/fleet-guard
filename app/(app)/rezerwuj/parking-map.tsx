import type { Parking } from "@/lib/reservations/queries";

// „Gdzie odebrać auto” (D-042): stałe miejsce postoju auta na mapie OpenStreetMap (iframe embed, bez bibliotek).
// To miejsce firmy, nie położenie auta z Tessie. Mapa jest tylko podglądem: na telefonie przewijanie palcem
// przewijałoby mapę zamiast strony, więc ramka nie przyjmuje dotyku, a całość otwiera pełną mapę w nowej karcie
// (na telefonie także w aplikacji map). Ramka ładuje się leniwie i bez nagłówka Referer.

const SPAN_LAT = 0.003; // ok. 330 m
const SPAN_LNG = 0.005; // ok. 360 m na szerokości Rzeszowa

function fixed(value: number): string {
  return value.toFixed(6);
}

export function osmEmbedUrl({ lat, lng }: Parking): string {
  const bbox = [lng - SPAN_LNG, lat - SPAN_LAT, lng + SPAN_LNG, lat + SPAN_LAT].map(fixed).join(",");
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${fixed(lat)},${fixed(lng)}`;
}

export function osmLinkUrl({ lat, lng }: Parking): string {
  return `https://www.openstreetmap.org/?mlat=${fixed(lat)}&mlon=${fixed(lng)}#map=18/${fixed(lat)}/${fixed(lng)}`;
}

export function ParkingMap({ parking, vehicleName }: { parking: Parking; vehicleName: string }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="parking-map-title">
      <h2 id="parking-map-title" className="text-sm font-medium text-muted">
        Gdzie odebrać auto
      </h2>
      <div className="relative overflow-hidden rounded-card border border-line bg-surface">
        <iframe
          src={osmEmbedUrl(parking)}
          title={`Mapa: ${parking.label}`}
          loading="lazy"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin"
          tabIndex={-1}
          aria-hidden="true"
          className="pointer-events-none block h-44 w-full border-0 sm:h-56"
        />
        <a
          href={osmLinkUrl(parking)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-12 items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-sm hover:bg-raised"
        >
          <span className="min-w-0">
            <span className="block truncate font-medium">{parking.label}</span>
            <span className="block text-xs text-muted">{vehicleName}: stałe miejsce postoju</span>
          </span>
          <span className="shrink-0 font-medium text-accent">Otwórz mapę ↗</span>
        </a>
      </div>
    </section>
  );
}
