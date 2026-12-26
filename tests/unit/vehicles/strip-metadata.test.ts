import { describe, expect, it } from "vitest";
import { readOrientation, stripPhotoMetadata } from "@/lib/vehicles/strip-metadata";

// S-1: zdjęcie auta trafia do Storage bez GPS, czasu, modelu telefonu, XMP i komentarzy; obraz bez zmian.

const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const has = (hay: Uint8Array, needle: Uint8Array | number[] | string) => {
  const n = typeof needle === "string" ? enc(needle) : needle;
  outer: for (let i = 0; i + n.length <= hay.length; i++) {
    for (let j = 0; j < n.length; j++) if (hay[i + j] !== n[j]) continue outer;
    return true;
  }
  return false;
};

// ---------------------------------------------------------------------------------------------------------------------
// JPEG
// ---------------------------------------------------------------------------------------------------------------------

function seg(marker: number, payload: Uint8Array | number[]): Uint8Array {
  const length = payload.length + 2;
  return cat([0xff, marker, length >> 8, length & 0xff], payload);
}

// EXIF (little-endian): IFD0 z Orientation i wskaźnikiem GPS, IFD GPS z szerokością geograficzną.
function exifPayload(orientation: number): Uint8Array {
  const tiff = new Uint8Array(64);
  const v = new DataView(tiff.buffer);
  tiff.set(enc("II"), 0);
  v.setUint16(2, 42, true);
  v.setUint32(4, 8, true);
  v.setUint16(8, 2, true);
  // Orientation
  v.setUint16(10, 0x0112, true);
  v.setUint16(12, 3, true);
  v.setUint32(14, 1, true);
  v.setUint16(18, orientation, true);
  // GPSInfo → IFD pod offsetem 38
  v.setUint16(22, 0x8825, true);
  v.setUint16(24, 4, true);
  v.setUint32(26, 1, true);
  v.setUint32(30, 38, true);
  v.setUint32(34, 0, true);
  v.setUint16(38, 1, true);
  v.setUint16(40, 0x0002, true); // GPSLatitude (tu jako ASCII dla prostoty)
  v.setUint16(42, 2, true);
  v.setUint32(44, 4, true);
  tiff.set(enc("50N"), 48);
  return cat(enc("Exif\0\0"), tiff, enc("Pixel 9 Pro"));
}

const SOI = [0xff, 0xd8];
const APP0 = seg(0xe0, cat(enc("JFIF\0"), [1, 1, 0, 0, 1, 0, 1, 0, 0]));
const XMP = seg(0xe1, enc("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPSLatitude 50.0412</x:xmpmeta>"));
const ICC = seg(0xe2, cat(enc("ICC_PROFILE\0"), [1, 1, 0xaa]));
const MPF = seg(0xe2, enc("MPF\0data"));
const IPTC = seg(0xed, enc("Photoshop 3.0\0city"));
const COM = seg(0xfe, enc("tajny komentarz"));
const DQT = seg(0xdb, [0, 1, 2, 3, 4]);
const SCAN = cat(seg(0xda, [1, 1, 0, 0, 0x3f, 0]), [0xab, 0xcd, 0xff, 0x00, 0xef, 0xff, 0xd9]);

function jpeg(orientation: number): Uint8Array {
  return cat(SOI, APP0, seg(0xe1, exifPayload(orientation)), XMP, ICC, MPF, IPTC, COM, DQT, SCAN);
}

describe("JPEG", () => {
  it("bez EXIF z GPS, XMP, IPTC, MPF i komentarza; JFIF, ICC, tablice i dane obrazu bez zmian", () => {
    const out = stripPhotoMetadata(jpeg(1), "jpg")!;
    expect(out).not.toBeNull();
    expect(out).toEqual(cat(SOI, APP0, ICC, DQT, SCAN));
    for (const leak of ["Exif", "Pixel 9 Pro", "50N", "xmpmeta", "Photoshop", "tajny", "MPF"]) expect(has(out, leak), leak).toBe(false);
  });

  it("obrót z telefonu (Orientation 6) zostaje w minimalnym EXIF bez innych pól", () => {
    const out = stripPhotoMetadata(jpeg(6), "jpg")!;
    expect(has(out, "Pixel 9 Pro")).toBe(false);
    expect(has(out, "50N")).toBe(false);
    expect(has(out, [0x88, 0x25])).toBe(false); // znacznik GPSInfo (MM)
    // Pierwszy segment po SOI: APP1 z „Exif”, z którego czytamy Orientation 6.
    expect([...out.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe1]);
    const length = (out[4]! << 8) | out[5]!;
    const payload = out.subarray(6, 4 + length);
    expect(new TextDecoder().decode(payload.subarray(0, 6))).toBe("Exif\0\0");
    expect(readOrientation(payload.subarray(6))).toBe(6);
    expect(out.subarray(out.length - SCAN.length)).toEqual(SCAN);
  });

  it("uszkodzony plik (długość segmentu poza plikiem, brak SOS, nie JPEG) = null", () => {
    expect(stripPhotoMetadata(cat(SOI, [0xff, 0xe1, 0x7f, 0xff, 1, 2]), "jpg")).toBeNull();
    expect(stripPhotoMetadata(cat(SOI, APP0, DQT), "jpg")).toBeNull();
    expect(stripPhotoMetadata(enc("<svg onload=alert(1)>"), "jpg")).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------------------------------------------------

function chunk(type: string, data: Uint8Array | number[]): Uint8Array {
  const length = data.length;
  return cat([length >>> 24, (length >> 16) & 255, (length >> 8) & 255, length & 255], enc(type), data, [1, 2, 3, 4]);
}
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = chunk("IHDR", new Uint8Array(13));
const IDAT = chunk("IDAT", [9, 8, 7]);
const IEND = chunk("IEND", []);

describe("PNG", () => {
  it("bez eXIf, tEXt, zTXt, iTXt i tIME; reszta bajt w bajt", () => {
    const png = cat(PNG_SIG, IHDR, chunk("eXIf", exifPayload(1).subarray(6)), chunk("tEXt", enc("GPS\0 50.04")), chunk("iTXt", enc("XML:com.adobe.xmp\0")), chunk("tIME", [7, 234, 12, 26, 10, 0, 0]), chunk("zTXt", [1]), IDAT, IEND);
    expect(stripPhotoMetadata(png, "png")).toEqual(cat(PNG_SIG, IHDR, IDAT, IEND));
  });

  it("obcięty plik (brak IEND) = null", () => {
    expect(stripPhotoMetadata(cat(PNG_SIG, IHDR, IDAT), "png")).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// WebP
// ---------------------------------------------------------------------------------------------------------------------

function riffChunk(fourcc: string, data: number[] | Uint8Array): Uint8Array {
  const size = data.length;
  return cat(enc(fourcc), [size & 255, (size >> 8) & 255, (size >> 16) & 255, size >>> 24], data, size % 2 ? [0] : []);
}
function riff(...chunks: Uint8Array[]): Uint8Array {
  const body = cat(enc("WEBP"), ...chunks);
  const size = body.length;
  return cat(enc("RIFF"), [size & 255, (size >> 8) & 255, (size >> 16) & 255, size >>> 24], body);
}

describe("WebP", () => {
  it("bez EXIF i XMP, flagi VP8X wyzerowane (alfa zostaje), rozmiar RIFF przeliczony", () => {
    const vp8x = (flags: number) => riffChunk("VP8X", [flags, 0, 0, 0, 9, 0, 0, 9, 0, 0]);
    const vp8 = riffChunk("VP8 ", [1, 2, 3]); // nieparzysty rozmiar: bajt wyrównania
    const webp = riff(vp8x(0x10 | 0x08 | 0x04), vp8, riffChunk("EXIF", exifPayload(1).subarray(6)), riffChunk("XMP ", enc("<x:xmpmeta/>")));
    const out = stripPhotoMetadata(webp, "webp")!;
    expect(out).toEqual(riff(vp8x(0x10), vp8));
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
  });

  it("fragment poza rozmiarem RIFF = null", () => {
    const broken = riff(riffChunk("VP8 ", [1, 2, 3]));
    broken[16] = 200; // rozmiar fragmentu większy niż plik
    expect(stripPhotoMetadata(broken, "webp")).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Przegląd fazy 10 (S-10): dane za pierwszym SOS nie przechodziły przez filtr
// ---------------------------------------------------------------------------------------------------------------------

describe("JPEG za pierwszym skanem (S-10)", () => {
  // Skan z bajtami 0xFF00 (wypełnienie) i RST, potem EOI.
  const scan1 = cat(seg(0xda, [1, 1, 0, 0, 0x3f, 0]), [0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33]);
  const scan2 = cat(seg(0xda, [1, 1, 0, 1, 0x3f, 0]), [0x44, 0x55]);
  const EOI = [0xff, 0xd9];

  it("APP1, XMP i komentarz między skanami (JPEG progresywny) pominięte; tablice i skany bez zmian", () => {
    const dht = seg(0xc4, [0, 1, 2]);
    const input = cat(SOI, APP0, DQT, scan1, seg(0xe1, exifPayload(1)), XMP, COM, dht, scan2, EOI);
    const out = stripPhotoMetadata(input, "jpg")!;
    expect(out).toEqual(cat(SOI, APP0, DQT, scan1, dht, scan2, EOI));
    for (const leak of ["Exif", "Pixel 9 Pro", "xmpmeta", "tajny"]) expect(has(out, leak), leak).toBe(false);
  });

  it("dane za EOI odcięte (wideo Motion Photo, drugi obraz MPF, trailer Samsunga)", () => {
    const trailer = cat(SOI, seg(0xe1, exifPayload(1)), enc("ftypmp42 ©xyz +50.0412+021.9991/ SEFT"));
    const out = stripPhotoMetadata(cat(SOI, APP0, DQT, scan1, EOI, trailer), "jpg")!;
    expect(out).toEqual(cat(SOI, APP0, DQT, scan1, EOI));
    for (const leak of ["©xyz", "50.0412", "SEFT", "Exif"]) expect(has(out, leak), leak).toBe(false);
  });

  it("plik bez EOI = null", () => {
    expect(stripPhotoMetadata(cat(SOI, APP0, DQT, scan1), "jpg")).toBeNull();
  });
});

describe("Content Credentials (S-10)", () => {
  it("PNG bez caBX, WebP bez C2PA", () => {
    const png = cat(PNG_SIG, IHDR, chunk("caBX", enc("c2pa manifest device Pixel 9")), IDAT, IEND);
    expect(stripPhotoMetadata(png, "png")).toEqual(cat(PNG_SIG, IHDR, IDAT, IEND));
    const vp8 = riffChunk("VP8 ", [1, 2, 3, 4]);
    const webp = riff(vp8, riffChunk("C2PA", enc("manifest")));
    expect(stripPhotoMetadata(webp, "webp")).toEqual(riff(vp8));
  });
});
