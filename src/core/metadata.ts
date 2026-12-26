/** Metadata stripping for everything this tool hands back.
 *
 * Exports are rebuilt into a fresh document, so a source PDF's title /
 * author / XMP never carried over — but pdf-lib still stamps its own
 * Producer/Creator and creation/modification dates, and, worse, a JPEG
 * embedded losslessly keeps its EXIF segment (GPS coordinates, device
 * serial, timestamps) verbatim inside the PDF. For a tool people trust
 * with ID documents and phone scans, that is exactly the data that must
 * not leak into an upload.
 *
 * So every output path strips metadata:
 * - PDF: document-info entries (title, author, subject, keywords,
 *   creator, producer, dates, trapped), the XMP /Metadata stream, and
 *   the trailer /ID are removed. Output documents are also created with
 *   { updateMetadata: false } so pdf-lib adds no stamp of its own.
 *   (Verifying this needs care: PDFDocument.load() defaults to
 *   updateMetadata: true and stamps Producer/Creator/dates onto the
 *   in-memory copy, which looks exactly like the file carrying them.)
 * - JPEG: APP1 (EXIF/XMP), APP13 (Photoshop IRB) and COM segments are
 *   dropped; the compressed image data is untouched, so embedding stays
 *   lossless. (EXIF orientation was never applied by pdf-lib anyway.)
 * - PNG: tEXt/zTXt/iTXt (text), eXIf and tIME chunks are dropped;
 *   colour chunks (gAMA/cHRM/sRGB/iCCP) are kept so scans render the same.
 *
 * Malformed input is returned unchanged and left for the embedder to
 * reject, rather than being "repaired" into something different.
 */
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";

/** One category of metadata that was present in a source and kept out of
 *  the export. The UI turns these into a short after-export note ("Removed
 *  from the export: title, author, photo EXIF…") so the protection is
 *  visible instead of silent (Discussion #5). Only categories actually
 *  found are reported — a clean source reports nothing. */
export type MetadataKind =
  | "title"
  | "author"
  | "subject"
  | "keywords"
  | "creator"
  | "producer"
  | "dates"
  | "trapped"
  | "xmp"
  | "trailerId"
  | "exif"
  | "app1"
  | "photoshop"
  | "comment"
  | "text"
  | "time"
  | "trailing";

/** Display order for reports, document metadata before image metadata. */
const KIND_ORDER: MetadataKind[] = [
  "title",
  "author",
  "subject",
  "keywords",
  "creator",
  "producer",
  "dates",
  "trapped",
  "xmp",
  "trailerId",
  "exif",
  "app1",
  "photoshop",
  "comment",
  "text",
  "time",
  "trailing",
];

/** Dedupe kinds from several sources into one report, in display order. */
export function mergeMetadataKinds(groups: Iterable<Iterable<MetadataKind>>): MetadataKind[] {
  const seen = new Set<MetadataKind>();
  for (const group of groups) for (const kind of group) seen.add(kind);
  return KIND_ORDER.filter((kind) => seen.has(kind));
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** JPEG markers whose segments carry metadata, not image data. */
const JPEG_DROP_MARKERS = new Set([0xe1, 0xed, 0xfe]); // APP1, APP13, COM

/** Which kind of metadata a dropped JPEG segment held. APP1 is EXIF when
 *  it starts "Exif\0\0" and XMP when it carries the Adobe namespace URI;
 *  anything else in APP1 is reported generically rather than guessed at. */
function jpegSegmentKind(marker: number, payload: Uint8Array): MetadataKind {
  if (marker === 0xed) return "photoshop";
  if (marker === 0xfe) return "comment";
  const head = String.fromCharCode(...payload.subarray(0, 29));
  if (head.startsWith("Exif\0\0")) return "exif";
  if (head.startsWith("http://ns.adobe.com/xap/1.0/")) return "xmp";
  return "app1";
}

function stripJpeg(bytes: Uint8Array): { bytes: Uint8Array; removed: MetadataKind[] } {
  const none = { bytes, removed: [] as MetadataKind[] };
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return none;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  const removed: MetadataKind[] = [];
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return none; // not a marker: malformed
    const marker = bytes[offset + 1]!;
    if (marker === 0xda) {
      // Start of scan: entropy-coded data follows and may contain any
      // byte pattern, so copy the rest (including EOI) verbatim.
      parts.push(bytes.subarray(offset));
      return removed.length > 0 ? { bytes: concat(parts), removed } : none;
    }
    if (marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(bytes.subarray(offset, offset + 2)); // standalone, no length
      offset += 2;
      continue;
    }
    if (offset + 3 >= bytes.length) return none;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (length < 2 || offset + 2 + length > bytes.length) return none;
    if (JPEG_DROP_MARKERS.has(marker)) {
      removed.push(jpegSegmentKind(marker, bytes.subarray(offset + 4, offset + 2 + length)));
    } else {
      parts.push(bytes.subarray(offset, offset + 2 + length));
    }
    offset += 2 + length;
  }
  return none; // no scan data found: leave it for the embedder to reject
}

/** Remove EXIF/XMP/Photoshop/comment segments from a JPEG, losslessly. */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  return stripJpeg(bytes).bytes;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const PNG_CHUNK_KINDS: Record<string, MetadataKind> = {
  tEXt: "text",
  zTXt: "text",
  iTXt: "text",
  eXIf: "exif",
  tIME: "time",
};

function stripPng(bytes: Uint8Array): { bytes: Uint8Array; removed: MetadataKind[] } {
  const none = { bytes, removed: [] as MetadataKind[] };
  if (bytes.length < PNG_SIGNATURE.length || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    return none;
  }
  const parts: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE.length)];
  const removed: MetadataKind[] = [];
  let offset = PNG_SIGNATURE.length;
  while (offset + 8 <= bytes.length) {
    const length =
      ((bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!) >>> 0;
    const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
    const end = offset + 8 + length + 4; // header + data + CRC
    if (end > bytes.length) return none;
    const kind = PNG_CHUNK_KINDS[type];
    if (kind) {
      removed.push(kind);
    } else {
      parts.push(bytes.subarray(offset, end));
    }
    offset = end;
    if (type === "IEND") {
      if (offset < bytes.length) removed.push("trailing"); // bytes after IEND
      return removed.length > 0 ? { bytes: concat(parts), removed } : none;
    }
  }
  return none; // no IEND: malformed, leave for the embedder
}

/** Remove text/EXIF/time chunks from a PNG, losslessly. Kept chunks are
 *  copied byte-for-byte, so their CRCs stay valid. Anything after IEND
 *  (a classic hiding place) is dropped too. */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  return stripPng(bytes).bytes;
}

/** Strip metadata from JPEG/PNG bytes (sniffed by magic); anything else
 *  is returned unchanged. */
export function stripImageMetadata(bytes: Uint8Array): Uint8Array {
  return stripImageMetadataWithReport(bytes).bytes;
}

/** Like stripImageMetadata, but also reports which metadata categories
 *  were actually present and removed, for the after-export note. */
export function stripImageMetadataWithReport(bytes: Uint8Array): {
  bytes: Uint8Array;
  removed: MetadataKind[];
} {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return stripJpeg(bytes);
  if (bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    return stripPng(bytes);
  }
  return { bytes, removed: [] };
}

const INFO_KEYS = [
  "Title",
  "Author",
  "Subject",
  "Keywords",
  "Creator",
  "Producer",
  "CreationDate",
  "ModDate",
  "Trapped",
];

const INFO_KINDS: Record<string, MetadataKind> = {
  Title: "title",
  Author: "author",
  Subject: "subject",
  Keywords: "keywords",
  Creator: "creator",
  Producer: "producer",
  CreationDate: "dates",
  ModDate: "dates",
  Trapped: "trapped",
};

/** Metadata categories present in a source document, for the
 *  after-export note. The document must have been loaded with
 *  { updateMetadata: false }, or pdf-lib's own Producer/Creator/date
 *  stamp would be reported as if the source had carried it. */
export function pdfMetadataKinds(doc: PDFDocument): MetadataKind[] {
  const kinds: MetadataKind[] = [];
  const infoRef = doc.context.trailerInfo.Info;
  const info = infoRef ? doc.context.lookup(infoRef) : undefined;
  if (info instanceof PDFDict) {
    for (const key of INFO_KEYS) {
      if (info.get(PDFName.of(key)) !== undefined) kinds.push(INFO_KINDS[key]!);
    }
  }
  if (doc.catalog.get(PDFName.of("Metadata")) !== undefined) kinds.push("xmp");
  if (doc.context.trailerInfo.ID !== undefined) kinds.push("trailerId");
  return mergeMetadataKinds([kinds]);
}

/** Remove document-info entries, the XMP /Metadata stream and the
 *  trailer /ID from a document about to be saved. Page content, labels
 *  and structure are untouched. */
export function stripPdfMetadata(doc: PDFDocument): void {
  const infoRef = doc.context.trailerInfo.Info;
  const info = infoRef ? doc.context.lookup(infoRef) : undefined;
  if (info instanceof PDFDict) {
    for (const key of INFO_KEYS) info.delete(PDFName.of(key));
  }
  doc.catalog.delete(PDFName.of("Metadata"));
  delete doc.context.trailerInfo.ID;
}
