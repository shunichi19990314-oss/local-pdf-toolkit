/** Images-to-PDF: turn phone scans / photos into PDF pages, fully locally.
 *  JPEG and PNG image data is embedded as-is (no re-encode, no quality
 *  loss), but metadata is stripped first — a phone photo's EXIF (GPS,
 *  device, timestamps) must not ride along inside the PDF (metadata.ts);
 *  other formats are converted to JPEG by the UI layer before they get here
 *  (see main.ts), so this module stays DOM-free and unit-testable. */
import { PDFDocument } from "pdf-lib";
import {
  mergeMetadataKinds,
  stripImageMetadataWithReport,
  stripPdfMetadata,
  type MetadataKind,
} from "./metadata";

export type ImageKind = "jpeg" | "png";

/** A4 in PostScript points (210 × 297 mm). */
export const A4 = { width: 595.28, height: 841.89 } as const;
/** White border kept around the image on each page, in points (~12.7 mm). */
export const PAGE_MARGIN = 36;

export interface ImageInput {
  name: string;
  bytes: Uint8Array;
}

export interface ImagesToPdfResult {
  bytes: Uint8Array;
  /** Names of images that became pages, in order. */
  added: string[];
  /** Names skipped because the bytes are not a decodable JPEG/PNG. */
  skipped: string[];
  /** Metadata categories stripped from the added images (e.g. photo
   *  EXIF), so the after-export note can name what was kept out. */
  metadataRemoved: MetadataKind[];
}

/** Sniff the real format from magic bytes — file extensions and MIME types
 *  lie often enough (renamed scans, mislabeled downloads) not to trust them. */
export function sniffImageKind(bytes: Uint8Array): ImageKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= pngMagic.length && pngMagic.every((b, i) => bytes[i] === b)) {
    return "png";
  }
  return null;
}

/** Page size and centered draw rectangle for an image: A4, oriented to match
 *  the image (landscape photos get landscape pages), image scaled to fit
 *  inside the margins with its aspect ratio preserved. */
export function fitOnA4(imageWidth: number, imageHeight: number): {
  pageWidth: number;
  pageHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const landscape = imageWidth > imageHeight;
  const pageWidth = landscape ? A4.height : A4.width;
  const pageHeight = landscape ? A4.width : A4.height;
  const scale = Math.min(
    (pageWidth - PAGE_MARGIN * 2) / imageWidth,
    (pageHeight - PAGE_MARGIN * 2) / imageHeight,
  );
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return {
    pageWidth,
    pageHeight,
    x: (pageWidth - width) / 2,
    y: (pageHeight - height) / 2,
    width,
    height,
  };
}

/** Move one item to a new position, returning a new array. Out-of-range
 *  indexes are clamped; the input array is not modified. This backs the
 *  reorder-before-export UI (drag, or the move buttons on touch screens). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const out = [...items];
  if (out.length === 0) return out;
  const fromIndex = Math.max(0, Math.min(out.length - 1, from));
  const [item] = out.splice(fromIndex, 1);
  // Insertion index may equal the (now shorter) length: that is "move to end".
  const toIndex = Math.max(0, Math.min(out.length, to));
  out.splice(toIndex, 0, item!);
  return out;
}

/** Sort by file name the way a person reads it: numbers compare by value,
 *  so scan2.jpg comes before scan10.jpg. Phone galleries often hand files
 *  over in the wrong order; this is the one-click fix before exporting. */
export function sortByName<T extends { name: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
  );
}

/** Build a PDF with one A4 page per image, in input order. Images whose
 *  bytes are not JPEG/PNG (or fail to embed) are reported in `skipped`
 *  instead of aborting the batch. Throws only when nothing could be added. */
export async function imagesToPdf(images: ImageInput[]): Promise<ImagesToPdfResult> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const added: string[] = [];
  const skipped: string[] = [];
  const removedGroups: MetadataKind[][] = [];
  for (const image of images) {
    const kind = sniffImageKind(image.bytes);
    if (kind === null) {
      skipped.push(image.name);
      continue;
    }
    try {
      const { bytes: clean, removed } = stripImageMetadataWithReport(image.bytes);
      const embedded = kind === "jpeg" ? await doc.embedJpg(clean) : await doc.embedPng(clean);
      const fit = fitOnA4(embedded.width, embedded.height);
      const page = doc.addPage([fit.pageWidth, fit.pageHeight]);
      page.drawImage(embedded, { x: fit.x, y: fit.y, width: fit.width, height: fit.height });
      added.push(image.name);
      removedGroups.push(removed);
    } catch {
      skipped.push(image.name);
    }
  }
  if (added.length === 0) throw new Error("no usable images");
  stripPdfMetadata(doc);
  return { bytes: await doc.save(), added, skipped, metadataRemoved: mergeMetadataKinds(removedGroups) };
}
