import { describe, expect, it } from "vitest";
import { safeNextPath } from "../../../lib/auth/safe-next-path";

// Parametr `next` w callbacku logowania pochodzi z adresu, więc kontroluje go atakujący.
// Funkcja ma przepuszczać wyłącznie ścieżki w obrębie aplikacji; wszystko inne daje "/".
describe("safeNextPath", () => {
  it.each([
    ["/", "/"],
    ["/reservations", "/reservations"],
    ["/reservations/new?vehicle=2&from=2026-12-12", "/reservations/new?vehicle=2&from=2026-12-12"],
    ["/alerts#a-17", "/alerts#a-17"],
    ["/a/b/c", "/a/b/c"],
  ])("przepuszcza ścieżkę wewnętrzną %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    ["brak wartości", null],
    ["undefined", undefined],
    ["pusty tekst", ""],
    ["ścieżka względna", "reservations"],
    ["pełny adres", "https://evil.example"],
    ["adres bez schematu", "//evil.example"],
    ["adres bez schematu z trzema ukośnikami", "///evil.example"],
    ["ukośnik i backslash", "/\\evil.example"],
    ["backslash na początku", "\\\\evil.example"],
    ["tabulator między ukośnikami (przeglądarka go usuwa)", "/\t/evil.example"],
    ["nowa linia między ukośnikami", "/\n/evil.example"],
    ["spacja na początku", " /reservations"],
    ["schemat javascript", "javascript:alert(1)"],
    ["znaki spoza ASCII", "/rezerwacje/ł"],
    ["zbyt długa ścieżka", `/${"a".repeat(600)}`],
  ])("odrzuca: %s", (_name, input) => {
    expect(safeNextPath(input)).toBe("/");
  });
});
