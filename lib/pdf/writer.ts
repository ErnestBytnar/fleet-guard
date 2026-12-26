import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";

// Prosty układ tekstu w PDF (D-055): strony A4, zawijanie słów, nagłówki, pary etykieta–wartość, stopka z numerem
// strony. Czysty moduł (czcionki jako bajty), więc testowalny bez serwera. Znaki spoza czcionki zamieniamy na
// odpowiedniki ASCII albo „?”, żeby w PDF nie było pustych miejsc.

export type PdfFonts = { regular: Uint8Array; bold: Uint8Array };

const PAGE: [number, number] = [595.28, 841.89]; // A4 w punktach
const MARGIN = 50;
const FOOTER = 28;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.38, 0.38, 0.42);
const LINE = rgb(0.8, 0.8, 0.82);

const REPLACEMENTS: Record<string, string> = { "→": "->", "←": "<-", "≥": ">=", "≤": "<=", "≠": "!=", "✓": "+", "\t": "    " };

export type TextOptions = { size?: number; bold?: boolean; color?: "ink" | "muted"; indent?: number; gapAfter?: number };

export class PdfWriter {
  private page!: PDFPage;
  private y = 0;
  private constructor(
    private readonly doc: PDFDocument,
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
    private readonly hasGlyph: (codePoint: number) => boolean,
  ) {
    this.newPage();
  }

  static async create(fonts: PdfFonts, meta: { title: string; author: string; created: Date }): Promise<PdfWriter> {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const regular = await doc.embedFont(fonts.regular, { subset: true });
    const bold = await doc.embedFont(fonts.bold, { subset: true });
    const glyphs = fontkit.create(Buffer.from(fonts.regular));
    doc.setTitle(meta.title);
    doc.setAuthor(meta.author);
    doc.setCreator("Fleet Guard");
    doc.setProducer("Fleet Guard");
    doc.setCreationDate(meta.created);
    doc.setModificationDate(meta.created);
    return new PdfWriter(doc, regular, bold, (cp) => ("hasGlyphForCodePoint" in glyphs ? glyphs.hasGlyphForCodePoint(cp) : true));
  }

  // Znaki, których czcionka nie ma: odpowiednik z tabeli albo „?”. Znaki sterujące (poza \n) usuwamy.
  clean(text: string): string {
    let out = "";
    for (const ch of text.normalize("NFC")) {
      const cp = ch.codePointAt(0)!;
      if (ch === "\n") out += ch;
      else if (REPLACEMENTS[ch] !== undefined) out += REPLACEMENTS[ch];
      else if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
      else if (cp === 0xa0 || cp === 0x202f) out += " ";
      else out += this.hasGlyph(cp) ? ch : "?";
    }
    return out;
  }

  private newPage() {
    this.page = this.doc.addPage(PAGE);
    this.y = PAGE[1] - MARGIN;
  }

  private ensure(height: number) {
    if (this.y - height < MARGIN + FOOTER) this.newPage();
  }

  // Zawijanie słów do szerokości; słowo dłuższe niż linia dzielimy na znaki.
  wrap(text: string, width: number, font: PDFFont, size: number): string[] {
    const lines: string[] = [];
    for (const paragraph of this.clean(text).split("\n")) {
      let line = "";
      for (const word of paragraph.split(/ +/)) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= width) {
          line = candidate;
          continue;
        }
        if (line) lines.push(line);
        line = "";
        let rest = word;
        while (font.widthOfTextAtSize(rest, size) > width) {
          let cut = rest.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
          lines.push(rest.slice(0, cut));
          rest = rest.slice(cut);
        }
        line = rest;
      }
      lines.push(line);
    }
    return lines;
  }

  text(value: string, { size = 10, bold = false, color = "ink", indent = 0, gapAfter = 4 }: TextOptions = {}) {
    const font = bold ? this.bold : this.regular;
    const leading = size * 1.35;
    const width = PAGE[0] - 2 * MARGIN - indent;
    for (const line of this.wrap(value, width, font, size)) {
      this.ensure(leading);
      this.y -= leading;
      this.page.drawText(line, { x: MARGIN + indent, y: this.y + size * 0.3, size, font, color: color === "muted" ? MUTED : INK });
    }
    this.y -= gapAfter;
  }

  heading(value: string, level: 1 | 2 | 3 = 2) {
    const size = level === 1 ? 18 : level === 2 ? 13 : 11;
    this.ensure(size * 3);
    this.y -= level === 1 ? 0 : 8;
    this.text(value, { size, bold: true, gapAfter: level === 1 ? 6 : 4 });
  }

  // Etykieta w kolumnie po lewej, wartość zawijana obok.
  field(label: string, value: string, labelWidth = 130) {
    const size = 10;
    const leading = size * 1.35;
    const lines = this.wrap(value || "—", PAGE[0] - 2 * MARGIN - labelWidth, this.regular, size);
    this.ensure(leading * Math.min(lines.length, 3));
    this.page.drawText(this.clean(label), { x: MARGIN, y: this.y - leading + size * 0.3, size, font: this.regular, color: MUTED });
    for (const line of lines) {
      this.ensure(leading);
      this.y -= leading;
      this.page.drawText(line, { x: MARGIN + labelWidth, y: this.y + size * 0.3, size, font: this.regular, color: INK });
    }
    this.y -= 2;
  }

  rule() {
    this.ensure(12);
    this.y -= 6;
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: PAGE[0] - MARGIN, y: this.y }, thickness: 0.6, color: LINE });
    this.y -= 6;
  }

  // Ramka z tekstem (np. ostrzeżenie „Alert nie wskazuje winnego”).
  box(value: string, color: RGB = rgb(0.98, 0.95, 0.86)) {
    const size = 10;
    const leading = size * 1.35;
    const lines = this.wrap(value, PAGE[0] - 2 * MARGIN - 20, this.bold, size);
    const height = lines.length * leading + 14;
    this.ensure(height + 6);
    this.page.drawRectangle({ x: MARGIN, y: this.y - height, width: PAGE[0] - 2 * MARGIN, height, color, borderColor: LINE, borderWidth: 0.6 });
    let y = this.y - 7;
    for (const line of lines) {
      y -= leading;
      this.page.drawText(line, { x: MARGIN + 10, y: y + size * 0.3, size, font: this.bold, color: INK });
    }
    this.y -= height + 8;
  }

  // Stopka na każdej stronie (po złożeniu dokumentu, bo dopiero wtedy znana jest liczba stron).
  async finish(footer: (page: number, pages: number) => string): Promise<{ bytes: Uint8Array; pages: number }> {
    const pages = this.doc.getPages();
    pages.forEach((page, i) => {
      const text = this.clean(footer(i + 1, pages.length));
      page.drawLine({ start: { x: MARGIN, y: MARGIN + 14 }, end: { x: PAGE[0] - MARGIN, y: MARGIN + 14 }, thickness: 0.4, color: LINE });
      page.drawText(text, { x: MARGIN, y: MARGIN, size: 8, font: this.regular, color: MUTED });
    });
    return { bytes: await this.doc.save({ useObjectStreams: true }), pages: pages.length };
  }
}
