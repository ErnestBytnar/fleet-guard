import { describe, expect, it } from "vitest";
import { crc32, zipStore } from "@/lib/csv/zip";

// Paczka CSV „Pobierz wszystko” (zamknięcie miesiąca, F-7): ZIP bez kompresji, własny kod (bez zależności).
const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at, true);
const u16 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint16(at, true);

describe("zipStore", () => {
  it("crc32 zgodne z wartością wzorcową", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("nagłówki lokalne, katalog centralny i koniec katalogu z poprawnymi długościami", () => {
    const zip = zipStore([
      { name: "a.csv", content: "x;y\r\n" },
      { name: "koszty-łódź.csv", content: "\uFEFFzł\r\n" },
    ], new Date("2026-12-26T10:00:00Z"));
    expect(u32(zip, 0)).toBe(0x04034b50);
    const eocd = zip.length - 22;
    expect(u32(zip, eocd)).toBe(0x06054b50);
    expect(u16(zip, eocd + 10)).toBe(2); // liczba wpisów
    const cdOffset = u32(zip, eocd + 16);
    expect(u32(zip, cdOffset)).toBe(0x02014b50);
    expect(u16(zip, cdOffset + 8) & 0x0800).toBe(0x0800); // nazwy w UTF-8
    // Pierwszy plik: dane zaraz po nagłówku i nazwie, rozmiar = długość UTF-8.
    const nameLen = u16(zip, 26);
    expect(new TextDecoder().decode(zip.subarray(30, 30 + nameLen))).toBe("a.csv");
    expect(u32(zip, 18)).toBe(5);
    expect(new TextDecoder().decode(zip.subarray(30 + nameLen, 30 + nameLen + 5))).toBe("x;y\r\n");
    expect(u32(zip, 14)).toBe(crc32(new TextEncoder().encode("x;y\r\n")));
  });

  it("nazwy tylko proste (bez ścieżek)", () => {
    expect(() => zipStore([{ name: "../x.csv", content: "" }])).toThrow();
    expect(() => zipStore([{ name: "a/b.csv", content: "" }])).toThrow();
  });
});
