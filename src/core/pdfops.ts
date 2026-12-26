/** pdf-lib wrapper: load files, export the working sequence as a new PDF. */
import { PDFDocument, PDFName, degrees } from "pdf-lib";
import { effectiveRotation, type LoadedFile, type PageRef } from "./sequence";
import {
  mergeMetadataKinds,
  pdfMetadataKinds,
  stripPdfMetadata,
  type MetadataKind,
} from "./metadata";
import {
  buildLabelRanges,
  labelForPage,
  parsePageLabels,
  writePageLabels,
  type LabelRange,
  type PageLabel,
} from "./pagelabels";

export interface PdfHandle extends LoadedFile {
  /** Original bytes; only used as the source for thumbnail rendering copies. */
  bytes: Uint8Array;
  doc: PDFDocument;
  /** Metadata stripped from source images before they became this PDF
   *  (images-to-PDF flow), carried so the after-export note can still
   *  name it once the pages go through a normal export. */
  imageMetadata?: MetadataKind[];
}

const PAGE_LABELS = PDFName.of("PageLabels");

/** Read a File into a handle. Throws for password-protected / damaged PDFs. */
export async function loadPdf(file: File): Promise<PdfHandle> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  // updateMetadata: false keeps pdf-lib from stamping Producer/Creator/
  // dates onto the in-memory copy, so pdfMetadataKinds reports only what
  // the source file actually carried.
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  if (doc.getPageCount() === 0) throw new Error("no pages");
  return {
    id: crypto.randomUUID(),
    name: file.name,
    size: file.size,
    pageCount: doc.getPageCount(),
    bytes,
    doc,
  };
}

/** Build the output PDF: pages copied in sequence order with extra rotation.
 *  When any referenced source defines /PageLabels, the labels are recomputed
 *  from the final page sequence and written to the output (see pagelabels.ts
 *  for the merge policy). Preservation is per-source: a labeled source whose
 *  tree cannot be parsed loses only its own labels — its pages fall back to
 *  default numbering by source position — while parseable sources keep
 *  theirs. pageLabelSources flags exactly the files that lose labels so the
 *  UI can warn about them by name. Only when no referenced source's labels
 *  can be preserved at all is the output left unlabeled. */
export async function exportPdf(handles: Map<string, PdfHandle>, sequence: PageRef[]): Promise<Uint8Array> {
  const out = await PDFDocument.create({ updateMetadata: false });
  const parsed = new Map<string, LabelRange[] | null>();
  const rangesOf = (h: PdfHandle): LabelRange[] | null => {
    if (!parsed.has(h.id)) parsed.set(h.id, parsePageLabels(h.doc));
    return parsed.get(h.id)!;
  };
  let anyPreservable = false;
  for (const ref of sequence) {
    const src = handles.get(ref.fileId);
    if (src && hasPageLabels(src.doc) && rangesOf(src) !== null) {
      anyPreservable = true;
      break;
    }
  }
  const labels: PageLabel[] = [];
  for (const ref of sequence) {
    const src = handles.get(ref.fileId);
    if (!src) continue;
    const [copied] = await out.copyPages(src.doc, [ref.pageIndex]);
    if (ref.rotation !== 0) {
      copied.setRotation(degrees(effectiveRotation(copied.getRotation().angle, ref.rotation)));
    }
    out.addPage(copied);
    // Unparseable (null) and unlabeled ([]) sources both fall back to
    // labelForPage's default: decimal numbering by 1-based source position.
    if (anyPreservable) labels.push(labelForPage(rangesOf(src) ?? [], ref.pageIndex));
  }
  if (anyPreservable && labels.length > 0) {
    writePageLabels(out, buildLabelRanges(labels));
  }
  // No source title/author/XMP, and no producer/date stamp of our own.
  stripPdfMetadata(out);
  return out.save();
}

/** Metadata categories the export of this sequence keeps out: document
 *  metadata present in the referenced sources (exports are rebuilt, so
 *  none of it carries over) plus image metadata stripped on the way in.
 *  Only files actually referenced by the sequence count. Empty when the
 *  sources carried nothing — the note then says so instead of claiming
 *  a removal that never happened. */
export function exportMetadataReport(
  handles: Map<string, PdfHandle>,
  sequence: PageRef[],
): MetadataKind[] {
  const used = new Map<string, PdfHandle>();
  for (const ref of sequence) {
    const h = handles.get(ref.fileId);
    if (h) used.set(h.id, h);
  }
  return mergeMetadataKinds(
    [...used.values()].flatMap((h) => [pdfMetadataKinds(h.doc), h.imageMetadata ?? []]),
  );
}

/** True when the document catalog carries a `/PageLabels` number tree — custom
 *  navigation labels such as "i" or "A-10" instead of plain 1…N numbering. */
export function hasPageLabels(doc: PDFDocument): boolean {
  return doc.catalog.get(PAGE_LABELS) !== undefined;
}

/** Names of the loaded files referenced by the sequence whose /PageLabels
 *  cannot be preserved on export (tree present but unparseable/unsupported).
 *  Labels that parse are recomputed and preserved by exportPdf, so they no
 *  longer trigger the pre-export warning. */
export function pageLabelSources(handles: PdfHandle[], sequence: PageRef[]): string[] {
  const used = new Set(sequence.map((ref) => ref.fileId));
  const names: string[] = [];
  for (const h of handles) {
    if (used.has(h.id) && hasPageLabels(h.doc) && parsePageLabels(h.doc) === null) {
      names.push(h.name);
    }
  }
  return names;
}

/** Trigger a browser download for exported bytes. */
export function downloadPdf(bytes: Uint8Array, name: string): void {
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
