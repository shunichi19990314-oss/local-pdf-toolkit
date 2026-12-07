/**
 * Custom page navigation labels (/PageLabels, PDF 32000-1 §12.4.2).
 *
 * A source document's label tree is a number tree keyed by *physical* page
 * index, so it cannot be copied into an export whose pages were extracted,
 * deleted or reordered. Instead we parse each source tree into ranges,
 * look up the label of every page in the final export sequence, and rebuild
 * a fresh, compacted tree whose keys are the *output* page indexes.
 *
 * Merge policy (deterministic): every output page keeps the label it had in
 * its source document. A new output range starts whenever the label sequence
 * breaks — different style/prefix, or a value that is not exactly one more
 * than the previous page's. Interleaved sources therefore each resume their
 * own numbering via their own range (with its own /St), and keys can never
 * collide because they are output positions. Duplicate label strings across
 * ranges are possible and are inherent to the sources' own numbering.
 *
 * Documents without /PageLabels contribute the viewer's default label:
 * decimal numbering by 1-based source position.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
} from "pdf-lib";

export type LabelStyle = "D" | "R" | "r" | "A" | "a";

export interface LabelRange {
  /** First physical page index (0-based) this range applies to. */
  start: number;
  /** /P prefix (may be ""). */
  prefix: string;
  /** /S numbering style; undefined means prefix-only labels. */
  style?: LabelStyle;
  /** /St: numeric value of the first page in the range (default 1). */
  firstValue: number;
}

/** The label of one page, split into the parts a range is built from. */
export interface PageLabel {
  prefix: string;
  style?: LabelStyle;
  /** Numeric component; 0 when style is undefined (prefix-only). */
  value: number;
}

const STYLES = new Set<string>(["D", "R", "r", "A", "a"]);

type Lookup = (v: unknown) => unknown;

function asDict(v: unknown): PDFDict | undefined {
  return v instanceof PDFDict ? v : undefined;
}

function decodeText(v: unknown): string | undefined {
  if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeText();
  return undefined;
}

/** Collect (key, dict) pairs from a number tree, walking /Nums and /Kids. */
function collectNums(dict: PDFDict, lookup: Lookup, out: Map<number, PDFDict>, depth: number): boolean {
  if (depth > 20) return false;
  const nums = dict.get(PDFName.of("Nums"));
  if (nums !== undefined) {
    const arr = lookup(nums);
    if (!(arr instanceof PDFArray) || arr.size() % 2 !== 0) return false;
    for (let i = 0; i < arr.size(); i += 2) {
      const key = lookup(arr.get(i));
      const val = asDict(lookup(arr.get(i + 1)));
      if (!(key instanceof PDFNumber) || !val) return false;
      out.set(key.asNumber(), val);
    }
  }
  const kids = dict.get(PDFName.of("Kids"));
  if (kids !== undefined) {
    const arr = lookup(kids);
    if (!(arr instanceof PDFArray)) return false;
    for (let i = 0; i < arr.size(); i++) {
      const kid = asDict(lookup(arr.get(i)));
      if (!kid || !collectNums(kid, lookup, out, depth + 1)) return false;
    }
  }
  return true;
}

/**
 * Parse a document's /PageLabels into ordered ranges.
 * Returns [] when the document defines no labels, and null when a tree is
 * present but malformed/unsupported (callers then keep the #2 warning and
 * export without labels, as before).
 */
export function parsePageLabels(doc: PDFDocument): LabelRange[] | null {
  const raw = doc.catalog.get(PDFName.of("PageLabels"));
  if (raw === undefined) return [];
  const tree = asDict(doc.context.lookup(raw));
  if (!tree) return null;
  const entries = new Map<number, PDFDict>();
  if (!collectNums(tree, (v) => doc.context.lookup(v as PDFRef), entries, 0)) return null;
  if (entries.size === 0) return null;

  const ranges: LabelRange[] = [];
  for (const key of [...entries.keys()].sort((a, b) => a - b)) {
    if (!Number.isInteger(key) || key < 0) return null;
    const d = entries.get(key)!;
    let style: LabelStyle | undefined;
    const s = d.get(PDFName.of("S"));
    if (s !== undefined) {
      const name = doc.context.lookup(s);
      if (!(name instanceof PDFName) || !STYLES.has(name.decodeText())) return null;
      style = name.decodeText() as LabelStyle;
    }
    let prefix = "";
    const p = d.get(PDFName.of("P"));
    if (p !== undefined) {
      const text = decodeText(doc.context.lookup(p));
      if (text === undefined) return null;
      prefix = text;
    }
    let firstValue = 1;
    const st = d.get(PDFName.of("St"));
    if (st !== undefined) {
      const n = doc.context.lookup(st);
      if (!(n instanceof PDFNumber)) return null;
      firstValue = n.asNumber();
    }
    ranges.push({ start: key, prefix, style, firstValue });
  }
  if (ranges[0]!.start !== 0) return null; // §12.4.2: first key must be 0
  return ranges;
}

const ROMAN: [number, string][] = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
  [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

function toRoman(n: number): string {
  if (n <= 0) return String(n);
  let out = "";
  for (const [v, s] of ROMAN) while (n >= v) { out += s; n -= v; }
  return out;
}

/** Letters per §12.4.2: 1=A … 26=Z, 27=AA, 28=BB … (repeated, not base-26). */
function toLetters(n: number): string {
  if (n <= 0) return String(n);
  const letter = String.fromCharCode(65 + ((n - 1) % 26));
  return letter.repeat(Math.floor((n - 1) / 26) + 1);
}

export function formatLabelValue(style: LabelStyle, value: number): string {
  switch (style) {
    case "D": return String(value);
    case "R": return toRoman(value);
    case "r": return toRoman(value).toLowerCase();
    case "A": return toLetters(value);
    case "a": return toLetters(value).toLowerCase();
  }
}

export function formatLabel(label: PageLabel): string {
  return label.prefix + (label.style ? formatLabelValue(label.style, label.value) : "");
}

/** The label a source page carries; ranges must come from parsePageLabels. */
export function labelForPage(ranges: LabelRange[], pageIndex: number): PageLabel {
  if (ranges.length === 0) return { prefix: "", style: "D", value: pageIndex + 1 };
  let range = ranges[0]!;
  for (const r of ranges) {
    if (r.start > pageIndex) break;
    range = r;
  }
  return {
    prefix: range.prefix,
    style: range.style,
    value: range.style ? range.firstValue + (pageIndex - range.start) : 0,
  };
}

/**
 * Group a per-output-page label list into ranges: a new range starts when
 * style/prefix changes or the value does not continue the +1 sequence.
 * Prefix-only pages group while the prefix stays the same.
 */
export function buildLabelRanges(labels: PageLabel[]): LabelRange[] {
  const ranges: LabelRange[] = [];
  labels.forEach((label, i) => {
    const last = ranges[ranges.length - 1];
    const prev = labels[i - 1];
    const continues =
      last !== undefined &&
      prev !== undefined &&
      label.prefix === last.prefix &&
      label.style === last.style &&
      (label.style === undefined || label.value === prev.value + 1);
    if (!continues) {
      ranges.push({
        start: i,
        prefix: label.prefix,
        style: label.style,
        firstValue: label.style ? label.value : 1,
      });
    }
  });
  return ranges;
}

/** Encode a /P prefix as a PDF text string. PDFString stores one byte per
 *  character code, so text outside the single-byte range — e.g. Japanese
 *  prefixes decoded from a UTF-16BE hex string — would be truncated and
 *  corrupted. Hex strings carry UTF-16BE and round-trip any text, so only
 *  plain-ASCII prefixes use the compact literal form. */
function encodePrefix(prefix: string): PDFString | PDFHexString {
  return /^[\x00-\x7F]*$/.test(prefix)
    ? PDFString.of(prefix)
    : PDFHexString.fromText(prefix);
}

/** Write ranges as a compacted flat /Nums tree on the output catalog. */
export function writePageLabels(doc: PDFDocument, ranges: LabelRange[]): void {
  const context = doc.context;
  const nums = PDFArray.withContext(context);
  for (const r of ranges) {
    const dict = PDFDict.withContext(context);
    if (r.style) dict.set(PDFName.of("S"), PDFName.of(r.style));
    if (r.prefix) dict.set(PDFName.of("P"), encodePrefix(r.prefix));
    if (r.style && r.firstValue !== 1) dict.set(PDFName.of("St"), PDFNumber.of(r.firstValue));
    nums.push(PDFNumber.of(r.start));
    nums.push(dict);
  }
  const tree = PDFDict.withContext(context);
  tree.set(PDFName.of("Nums"), nums);
  doc.catalog.set(PDFName.of("PageLabels"), tree);
}
