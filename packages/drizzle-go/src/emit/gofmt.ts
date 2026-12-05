/**
 * Helpers that make the emitted text exactly what gofmt prints, without
 * running gofmt.
 *
 * Code is written the way go/printer feeds text/tabwriter: indentation as
 * `\t`, alignment-cell separators as `\v` and section breaks (a line end that
 * also stops alignment) as `\f`. `tabwrite` is a port of text/tabwriter with
 * gofmt's settings (minwidth 0, tabwidth 8, padding 1, padchar ' ',
 * DiscardEmptyColumns | TabIndent), which turns that into the final text.
 * Tokens the emitter writes never contain raw `\t`, `\v` or `\f` (string
 * literals are escaped), so no tabwriter escaping is needed.
 */

/** Separates alignment cells, like go/printer's vtab. */
export const VTAB = "\v";
/** Ends a line and starts a new alignment section, like go/printer's formfeed. */
export const FORMFEED = "\f";

const TAB_WIDTH = 8;
const PADDING = 1;

interface Cell {
  /** Cell text without its terminator. */
  text: string;
  /** Width in runes, as text/tabwriter counts it. */
  width: number;
  /** Terminated by `\t` (indentation) rather than `\v`. */
  htab: boolean;
}

function runeCount(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** Splits text into lines of cells; returns the groups text/tabwriter formats independently. */
function parseSections(text: string): Cell[][][] {
  const sections: Cell[][][] = [];
  let lines: Cell[][] = [];
  let line: Cell[] = [];
  let cell = "";
  const endCell = (htab: boolean): void => {
    line.push({ text: cell, width: runeCount(cell), htab });
    cell = "";
  };
  for (const ch of text) {
    switch (ch) {
      case "\t":
      case "\v":
        endCell(ch === "\t");
        break;
      case "\n":
      case "\f": {
        endCell(false);
        const ncells = line.length;
        lines.push(line);
        line = [];
        // text/tabwriter flushes at a form feed and after a line with a
        // single cell (which cannot affect the alignment of later lines).
        if (ch === "\f" || ncells === 1) {
          sections.push(lines);
          lines = [];
        }
        break;
      }
      default:
        cell += ch;
    }
  }
  if (cell.length > 0 || line.length > 0) {
    endCell(false);
    lines.push(line);
  }
  if (lines.length > 0) sections.push(lines);
  return sections;
}

class Formatter {
  private readonly widths: number[] = [];
  private readonly out: string[] = [];

  constructor(private readonly lines: Cell[][]) {}

  run(): string[] {
    this.format(0, this.lines.length);
    return this.out;
  }

  /** text/tabwriter's Writer.format. */
  private format(line0: number, line1: number): void {
    const column = this.widths.length;
    for (let current = line0; current < line1; current++) {
      if (column >= (this.lines[current] as Cell[]).length - 1) continue;
      // A cell exists in this column: print the lines before the block.
      this.writeLines(line0, current);
      line0 = current;
      let width = 0;
      let discardable = true;
      for (; current < line1; current++) {
        const line = this.lines[current] as Cell[];
        if (column >= line.length - 1) break;
        const c = line[column] as Cell;
        width = Math.max(width, c.width + PADDING);
        if (c.width > 0 || c.htab) discardable = false;
      }
      if (discardable) width = 0;
      this.widths.push(width);
      this.format(line0, current);
      this.widths.pop();
      line0 = current;
    }
    this.writeLines(line0, line1);
  }

  private writeLines(line0: number, line1: number): void {
    for (let i = line0; i < line1; i++) {
      const line = this.lines[i] as Cell[];
      let useTabs = true;
      let text = "";
      line.forEach((c, j) => {
        const cellWidth = this.widths[j];
        if (c.text.length === 0) {
          if (cellWidth !== undefined) text += padding(c.width, cellWidth, useTabs);
        } else {
          useTabs = false;
          text += c.text;
          if (cellWidth !== undefined) text += padding(c.width, cellWidth, false);
        }
      });
      this.out.push(text);
    }
  }
}

function padding(textWidth: number, cellWidth: number, useTabs: boolean): string {
  if (useTabs) {
    const rounded = Math.ceil(cellWidth / TAB_WIDTH) * TAB_WIDTH;
    return "\t".repeat(Math.ceil((rounded - textWidth) / TAB_WIDTH));
  }
  return " ".repeat(cellWidth - textWidth);
}

/** Aligns `\v`-separated cells the way gofmt does. Output lines end with `\n`. */
export function tabwrite(text: string): string {
  const out: string[] = [];
  for (const section of parseSections(text)) out.push(...new Formatter(section).run());
  const result = out.join("\n");
  return text.endsWith("\n") || text.endsWith("\f") ? `${result}\n` : result;
}

/**
 * How a multi-line composite literal element is separated from the previous
 * one: a plain line break, a section break (gofmt stops aligning the keys) or
 * a blank line.
 */
export type ElementBreak = "newline" | "section" | "blank";

/** Relative distance from gofmt's thresholds below which its decision is platform-dependent. */
const AMBIGUITY = 1e-9;

/**
 * The line breaks gofmt uses between the key: value elements of a
 * multi-line composite literal (go/printer exprList). Key sizes are UTF-8
 * byte lengths. gofmt breaks the alignment when a key is much longer or
 * shorter than the geometric mean of the keys before it in the section.
 *
 * gofmt computes that mean with math.Exp and math.Log, whose last bit
 * differs between platforms (amd64 with and without FMA, arm64), so a ratio
 * that is exactly at the threshold, such as 38/95 = 0.4, formats
 * differently on different machines. For those elements a blank line is
 * emitted instead: gofmt keeps it and breaks the section either way, so the
 * output is the same everywhere.
 *
 * The first element's entry is always "newline"; the opening brace already
 * starts a section.
 */
export function compositeElementBreaks(keys: readonly string[]): ElementBreak[] {
  const breaks: ElementBreak[] = [];
  let lnsum = 0;
  let count = 0;
  let size = 0;
  keys.forEach((key, i) => {
    const prevSize = size;
    size = Buffer.byteLength(key, "utf8");
    let brk: ElementBreak = "section";
    if (prevSize > 0 && size > 0) {
      const smallSize = 40;
      if (count === 0 || (prevSize <= smallSize && size <= smallSize)) {
        brk = "newline";
      } else {
        const r = 2.5;
        const geomean = Math.exp(lnsum / count);
        const ratio = size / geomean;
        if (Math.abs(r * ratio - 1) <= AMBIGUITY || Math.abs(ratio / r - 1) <= AMBIGUITY) {
          brk = "blank";
        } else if (!(r * ratio <= 1 || r <= ratio)) {
          brk = "newline";
        }
      }
    }
    if (i === 0) brk = "newline";
    if (brk !== "newline") {
      lnsum = 0;
      count = 0;
    }
    breaks.push(brk);
    lnsum += Math.log(size);
    count++;
  });
  return breaks;
}

/**
 * A Go interpreted string literal for s. Control characters, quotes,
 * backslashes and the byte order mark are escaped; other characters are kept.
 * Throws for lone UTF-16 surrogates, which have no UTF-8 encoding.
 */
export function goQuote(s: string): string {
  let out = '"';
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    if (cp >= 0xd800 && cp <= 0xdfff) {
      throw new Error(`drizzle-go: ${JSON.stringify(s)} contains a lone UTF-16 surrogate`);
    }
    switch (ch) {
      case '"':
        out += '\\"';
        break;
      case "\\":
        out += "\\\\";
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\t":
        out += "\\t";
        break;
      default:
        if (cp < 0x20 || cp === 0x7f) {
          out += `\\x${cp.toString(16).padStart(2, "0")}`;
        } else if (cp === 0xfeff) {
          out += "\\ufeff";
        } else {
          out += ch;
        }
    }
  }
  return `${out}"`;
}

/** A Go string literal for s: a raw string when s allows it, else an interpreted one. */
export function goStringLiteral(s: string): string {
  // Raw strings cannot hold a backquote; carriage returns are dropped from
  // them and other control characters would be invisible or break lines.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point
  return /^[^`\x00-\x1f\x7f﻿]*$/u.test(s) ? `\`${s}\`` : goQuote(s);
}
