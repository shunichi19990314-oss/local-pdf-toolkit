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
 *   the trailer /ID are removed. pdf-lib restamps a generic Producer
 *   (its own name) and modification date on every save; those identify
 *   only the library and the export moment, never the source file.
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

/** Remove EXIF/XMP/Photoshop/comment segments from a JPEG, losslessly. */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  let removed = false;
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return bytes; // not a marker: malformed
    const marker = bytes[offset + 1]!;
    if (marker === 0xda) {
      // Start of scan: entropy-coded data follows and may contain any
      // byte pattern, so copy the rest (including EOI) verbatim.
      parts.push(bytes.subarray(offset));
      return removed ? concat(parts) : bytes;
    }
    if (marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(bytes.subarray(offset, offset + 2)); // standalone, no length
      offset += 2;
      continue;
    }
    if (offset + 3 >= bytes.length) return bytes;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (length < 2 || offset + 2 + length > bytes.length) return bytes;
    if (JPEG_DROP_MARKERS.has(marker)) {
      removed = true;
    } else {
      parts.push(bytes.subarray(offset, offset + 2 + length));
    }
    offset += 2 + length;
  }
  return bytes; // no scan data found: leave it for the embedder to reject
}

/** PNG chunk types that carry text/EXIF/time metadata. */
const PNG_DROP_CHUNKS = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Remove text/EXIF/time chunks from a PNG, losslessly. Kept chunks are
 *  copied byte-for-byte, so their CRCs stay valid. Anything after IEND
 *  (a classic hiding place) is dropped too. */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < PNG_SIGNATURE.length || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    return bytes;
  }
  const parts: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE.length)];
  let removed = false;
  let offset = PNG_SIGNATURE.length;
  while (offset + 8 <= bytes.length) {
    const length =
      ((bytes[offset]! << 24) | (bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!) >>> 0;
    const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
    const end = offset + 8 + length + 4; // header + data + CRC
    if (end > bytes.length) return bytes;
    if (PNG_DROP_CHUNKS.has(type)) {
      removed = true;
    } else {
      parts.push(bytes.subarray(offset, end));
    }
    offset = end;
    if (type === "IEND") {
      if (offset < bytes.length) removed = true; // trailing bytes after IEND
      return removed ? concat(parts) : bytes;
    }
  }
  return bytes; // no IEND: malformed, leave for the embedder
}

/** Strip metadata from JPEG/PNG bytes (sniffed by magic); anything else
 *  is returned unchanged. */
export function stripImageMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return stripJpegMetadata(bytes);
  if (bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    return stripPngMetadata(bytes);
  }
  return bytes;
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

/** Remove document-info entries, the XMP /Metadata stream and the
 *  trailer /ID from a document about to be saved. Page content, labels
 *  and structure are untouched. Note pdf-lib's save() restamps Producer
 *  (its own name) and ModDate (the save moment) afterwards — verified
 *  by tests/metadata.test.ts — so callers must not claim those two are
 *  absent, only that no source/user metadata survives. */
export function stripPdfMetadata(doc: PDFDocument): void {
  const infoRef = doc.context.trailerInfo.Info;
  const info = infoRef ? doc.context.lookup(infoRef) : undefined;
  if (info instanceof PDFDict) {
    for (const key of INFO_KEYS) info.delete(PDFName.of(key));
  }
  doc.catalog.delete(PDFName.of("Metadata"));
  delete doc.context.trailerInfo.ID;
}
