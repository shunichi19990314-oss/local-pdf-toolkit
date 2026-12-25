/**
 * Compress-to-target-size: shrink the working sequence to fit a byte budget
 * (e.g. an application portal's 1 MB / 500 KB upload limit).
 *
 * Strategy:
 * 1. Try the lossless export first — if it already fits, ship it untouched
 *    (text stays selectable, nothing is rasterized).
 * 2. Otherwise rasterize each page to JPEG and walk a quality ladder from
 *    high to low, returning the first (best-looking) result that fits. If
 *    even the lowest rung is too big, return that smallest result so the
 *    user still gets the closest possible file.
 *
 * Rasterizing trades selectable text for size, so it only happens when the
 * lossless output cannot meet the target.
 */
import { PDFDocument } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { exportPdf, type PdfHandle } from "./pdfops";
import { stripPdfMetadata } from "./metadata";
import type { PageRef } from "./sequence";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface RasterParams {
  dpi: number;
  quality: number; // JPEG quality 0..1
}

/** Quality ladder, best first. 150dpi/0.75 keeps body text readable on
 *  screen; the bottom rungs are for very tight limits. */
export const LADDER: RasterParams[] = [
  { dpi: 200, quality: 0.85 },
  { dpi: 170, quality: 0.8 },
  { dpi: 150, quality: 0.75 },
  { dpi: 130, quality: 0.7 },
  { dpi: 110, quality: 0.65 },
  { dpi: 90, quality: 0.6 },
  { dpi: 75, quality: 0.55 },
  { dpi: 60, quality: 0.5 },
];

export interface CompressResult {
  bytes: Uint8Array;
  /** True when the lossless export already fit (no rasterizing). */
  lossless: boolean;
  /** Ladder rung used when rasterized; null when lossless. */
  params: RasterParams | null;
  /** True when the result is within the target budget. */
  fits: boolean;
}

/** Parse a target-size field like "500", "500KB", "1MB", "1.5 MB" into bytes.
 *  Bare numbers are KB. Returns null for empty/invalid input. */
export function parseTargetSize(input: string): number | null {
  const m = input.trim().toLowerCase().replace(/,/g, "").match(/^(\d+(?:\.\d+)?)\s*(kb|mb|k|m)?$/);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = m[2] ?? "kb";
  const mult = unit.startsWith("m") ? 1024 * 1024 : 1024;
  return Math.round(value * mult);
}

/** Walk the ladder with an injected measure function (bytes for given
 *  params). Returns the first rung that fits, else the last (smallest).
 *  Exported for tests; production passes the real rasterizer. */
export async function pickRung(
  targetBytes: number,
  measure: (params: RasterParams) => Promise<Uint8Array>,
  ladder: RasterParams[] = LADDER,
): Promise<{ bytes: Uint8Array; params: RasterParams; fits: boolean }> {
  let last: { bytes: Uint8Array; params: RasterParams } | null = null;
  for (const params of ladder) {
    const bytes = await measure(params);
    last = { bytes, params };
    if (bytes.length <= targetBytes) return { bytes, params, fits: true };
  }
  return { bytes: last!.bytes, params: last!.params, fits: false };
}

async function rasterize(
  handles: Map<string, PdfHandle>,
  sequence: PageRef[],
  params: RasterParams,
): Promise<Uint8Array> {
  const docs = new Map<string, pdfjs.PDFDocumentProxy>();
  try {
    const out = await PDFDocument.create({ updateMetadata: false });
    for (const ref of sequence) {
      const handle = handles.get(ref.fileId);
      if (!handle) continue;
      let doc = docs.get(ref.fileId);
      if (!doc) {
        // pdf.js detaches the buffer it receives, so hand it a copy.
        doc = await pdfjs.getDocument({ data: handle.bytes.slice() }).promise;
        docs.set(ref.fileId, doc);
      }
      const page = await doc.getPage(ref.pageIndex + 1);
      const rotation = (page.rotate + ref.rotation) % 360;
      const scale = params.dpi / 72;
      const viewport = page.getViewport({ scale, rotation });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const jpeg = await new Promise<Uint8Array>((resolve, reject) => {
        canvas.toBlob(
          async (blob) => {
            if (!blob) return reject(new Error("JPEG encode failed"));
            resolve(new Uint8Array(await blob.arrayBuffer()));
          },
          "image/jpeg",
          params.quality,
        );
      });
      const image = await out.embedJpg(jpeg);
      // Page size in points (unrotated base, swapped for 90/270).
      const base = page.getViewport({ scale: 1, rotation });
      const outPage = out.addPage([base.width, base.height]);
      outPage.drawImage(image, { x: 0, y: 0, width: base.width, height: base.height });
    }
    stripPdfMetadata(out);
    return out.save({ useObjectStreams: true });
  } finally {
    for (const doc of docs.values()) await doc.destroy().catch(() => {});
  }
}

/** Compress the sequence to fit targetBytes, lossless when possible. */
export async function compressToTarget(
  handles: Map<string, PdfHandle>,
  sequence: PageRef[],
  targetBytes: number,
): Promise<CompressResult> {
  const lossless = await exportPdf(handles, sequence);
  if (lossless.length <= targetBytes) {
    return { bytes: lossless, lossless: true, params: null, fits: true };
  }
  const picked = await pickRung(targetBytes, (params) => rasterize(handles, sequence, params));
  // Never ship something bigger than the lossless export.
  if (picked.bytes.length >= lossless.length) {
    return { bytes: lossless, lossless: true, params: null, fits: false };
  }
  return { bytes: picked.bytes, lossless: false, params: picked.params, fits: picked.fits };
}
