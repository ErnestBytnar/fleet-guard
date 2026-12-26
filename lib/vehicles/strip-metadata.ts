// Usuwanie metadanych ze zdjęć aut przed zapisem w Storage (S-1, Z-14): EXIF z GPS, czasem i modelem telefonu, XMP,
// IPTC i komentarze. Bez przekodowania obrazu (bez nowej zależności): przepisujemy kontener pliku i pomijamy bloki
// z metadanymi. Dane obrazu zostają bajt w bajt.
//
// - JPEG: segmenty APP1 (EXIF, XMP), APP3–APP13, APP15 i COM pominięte także między skanami (JPEG progresywny);
//   APP0 (JFIF), APP2 z profilem ICC i APP14 (Adobe, przestrzeń barw) zostają; wszystko po EOI odcięte (S-10:
//   wideo Motion Photo z GPS, drugie obrazy MPF, trailery producentów). Obrót z EXIF (Orientation) przepisujemy
//   do minimalnego EXIF bez innych pól: zdjęcie z telefonu bez niego wyświetliłoby się obrócone.
// - PNG: fragmenty eXIf, tEXt, zTXt, iTXt, tIME i caBX (C2PA) pominięte.
// - WebP: fragmenty EXIF, XMP i C2PA pominięte, flagi w VP8X wyzerowane, rozmiar RIFF przeliczony.
//
// Nieznana albo uszkodzona struktura = null: zdjęcie odrzucamy, zamiast zapisać je z metadanymi.

export type PhotoKind = "jpg" | "png" | "webp";

export function stripPhotoMetadata(bytes: Uint8Array, kind: PhotoKind): Uint8Array | null {
  try {
    if (kind === "jpg") return stripJpeg(bytes);
    if (kind === "png") return stripPng(bytes);
    return stripWebp(bytes);
  } catch {
    return null;
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const ascii = (bytes: Uint8Array, from: number, length: number) => String.fromCharCode(...bytes.subarray(from, from + length));

// ---------------------------------------------------------------------------------------------------------------------
// JPEG
// ---------------------------------------------------------------------------------------------------------------------

const SOS = 0xda;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP14 = 0xee;
const COM = 0xfe;

function keepJpegSegment(marker: number, payload: Uint8Array): boolean {
  if (marker === COM) return false;
  if (marker >= APP0 && marker <= 0xef) {
    if (marker === APP0 || marker === APP14) return true;
    if (marker === APP2) return ascii(payload, 0, 12) === "ICC_PROFILE\0";
    return false;
  }
  return true;
}

function stripJpeg(bytes: Uint8Array): Uint8Array | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let orientation: number | null = null;
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    let marker = bytes[at + 1]!;
    // Bajty wypełnienia 0xFF przed znacznikiem.
    while (marker === 0xff) {
      at += 1;
      marker = bytes[at + 1]!;
    }
    if (marker === 0xd9) {
      // EOI: koniec obrazu. Wszystko dalej (wideo Motion Photo, drugi obraz MPF, trailer producenta) odcinamy (S-10).
      parts.push(bytes.subarray(at, at + 2));
      const exif = orientation && orientation !== 1 ? orientationApp1(orientation) : null;
      if (exif) parts.splice(1, 0, exif);
      return concat(parts);
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) return null;
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    if (length < 2 || at + 2 + length > bytes.length) return null;
    const payload = bytes.subarray(at + 4, at + 2 + length);
    if (marker === APP1 && ascii(payload, 0, 6) === "Exif\0\0") orientation = readOrientation(payload.subarray(6)) ?? orientation;
    if (keepJpegSegment(marker, payload)) parts.push(bytes.subarray(at, at + 2 + length));
    at += 2 + length;
    if (marker === SOS) {
      // Dane skanu do następnego znacznika: 0xFF00 (wypełnienie) i RST0–7 należą do danych. Kolejny znacznik
      // (następny skan, tablice, APPn między skanami w JPEG progresywnym, EOI) przechodzi przez pętlę i filtr.
      const from = at;
      while (at < bytes.length) {
        if (bytes[at] === 0xff) {
          const next = bytes[at + 1];
          if (next === undefined) return null;
          if (next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) break;
          at += 2;
        } else {
          at += 1;
        }
      }
      if (at >= bytes.length) return null; // brak EOI
      parts.push(bytes.subarray(from, at));
    }
  }
  return null; // brak EOI
}

// Orientation (0x0112) z IFD0 nagłówka TIFF w EXIF; null, gdy brak albo dane są niepoprawne.
export function readOrientation(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null;
  const little = ascii(tiff, 0, 2) === "II";
  if (!little && ascii(tiff, 0, 2) !== "MM") return null;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const u16 = (o: number) => view.getUint16(o, little);
  const u32 = (o: number) => view.getUint32(o, little);
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

// Minimalny segment APP1 z EXIF: nagłówek TIFF (big-endian), IFD0 z jednym wpisem Orientation, bez kolejnych IFD.
function orientationApp1(orientation: number): Uint8Array {
  const tiff = new Uint8Array(26);
  const view = new DataView(tiff.buffer);
  tiff.set([0x4d, 0x4d], 0); // "MM"
  view.setUint16(2, 42);
  view.setUint32(4, 8); // IFD0 zaraz po nagłówku
  view.setUint16(8, 1); // jeden wpis
  view.setUint16(10, 0x0112); // Orientation
  view.setUint16(12, 3); // SHORT
  view.setUint32(14, 1); // jedna wartość
  view.setUint16(18, orientation);
  view.setUint32(22, 0); // brak następnego IFD
  const payload = concat([new TextEncoder().encode("Exif\0\0"), tiff]);
  const length = payload.length + 2;
  return concat([new Uint8Array([0xff, APP1, length >> 8, length & 0xff]), payload]);
}

// ---------------------------------------------------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------------------------------------------------

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_DROP = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME", "caBX"]); // caBX: Content Credentials (C2PA)

function stripPng(bytes: Uint8Array): Uint8Array | null {
  if (!PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at);
    const type = ascii(bytes, at + 4, 4);
    const end = at + 12 + length;
    if (end > bytes.length) return null;
    if (!PNG_DROP.has(type)) parts.push(bytes.subarray(at, end));
    at = end;
    if (type === "IEND") return concat(parts);
  }
  return null; // brak IEND
}

// ---------------------------------------------------------------------------------------------------------------------
// WebP
// ---------------------------------------------------------------------------------------------------------------------

const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

function stripWebp(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = 8 + view.getUint32(4, true);
  if (riffEnd > bytes.length) return null;
  const chunks: Uint8Array[] = [];
  let at = 12;
  while (at + 8 <= riffEnd) {
    const fourcc = ascii(bytes, at, 4);
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (end > riffEnd) return null;
    if (fourcc === "VP8X") {
      const copy = bytes.slice(at, end);
      copy[8] = copy[8]! & ~(VP8X_EXIF | VP8X_XMP);
      chunks.push(copy);
    } else if (fourcc !== "EXIF" && fourcc !== "XMP " && fourcc !== "C2PA") {
      chunks.push(bytes.subarray(at, end));
    }
    at = end;
  }
  if (at !== riffEnd) return null;
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 4), 0);
  new DataView(header.buffer).setUint32(4, body.length + 4, true);
  header.set(bytes.subarray(8, 12), 8);
  return concat([header, body]);
}
