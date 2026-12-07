import { describe, expect, it } from "vitest";
import { PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import { exportPdf, loadPdf, pageLabelSources } from "../src/core/pdfops";
import {
  formatLabel,
  labelForPage,
  parsePageLabels,
} from "../src/core/pagelabels";
import type { PageRef } from "../src/core/sequence";

/** Build a small PDF; withLabels adds the two-range /PageLabels fixture
 *  from the community report (Discussion #1):
 *  << /Nums [0 << /S /r >> 1 << /S /D /P (A-) /St 10 >>] >>
 *  → page labels: i, A-10, A-11, … */
async function makePdf(pages: number, withLabels: boolean): Promise<File> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 300]);
  if (withLabels) {
    const tree = doc.context.obj({
      Nums: [0, { S: "r" }, 1, { S: "D", P: PDFString.of("A-"), St: 10 }],
    });
    doc.catalog.set(PDFName.of("PageLabels"), tree);
  }
  return new File(
    [await doc.save() as BlobPart],
    withLabels ? "labeled.pdf" : "plain.pdf",
    { type: "application/pdf" },
  );
}

/** A labeled PDF whose second range prefix is a hex string, exercising
 *  PDFHexString decoding: labels i, B-3, B-4, … */
async function makeHexPdf(pages: number): Promise<File> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 300]);
  const tree = doc.context.obj({
    Nums: [0, { S: "r" }, 1, { S: "D", P: PDFHexString.fromText("B-"), St: 3 }],
  });
  doc.catalog.set(PDFName.of("PageLabels"), tree);
  return new File([await doc.save() as BlobPart], "hex.pdf", { type: "application/pdf" });
}

/** A labeled PDF whose prefix is Japanese text, stored as a UTF-16BE hex
 *  string (the only way to carry it in a PDF text string):
 *  labels 付録-1, 付録-2, … */
async function makeJapanesePrefixPdf(pages: number): Promise<File> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 300]);
  const tree = doc.context.obj({
    Nums: [0, { S: "D", P: PDFHexString.fromText("付録-") }],
  });
  doc.catalog.set(PDFName.of("PageLabels"), tree);
  return new File([await doc.save() as BlobPart], "japanese.pdf", { type: "application/pdf" });
}

/** A labeled PDF with an unsupported numbering style — preservation must
 *  decline and the pre-export warning must stay for it. */
async function makeUnsupportedPdf(): Promise<File> {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const tree = doc.context.obj({ Nums: [0, { S: "X" }] });
  doc.catalog.set(PDFName.of("PageLabels"), tree);
  return new File([await doc.save() as BlobPart], "unsupported.pdf", { type: "application/pdf" });
}

function seqOf(...refs: [string, number][]): PageRef[] {
  return refs.map(([fileId, pageIndex]) => ({ fileId, pageIndex, rotation: 0 }));
}

/** Read an exported PDF back and list every page's label (pdf-lib readback
 *  stands in for pdfium/qpdf verification in this test environment). */
async function readLabels(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  const ranges = parsePageLabels(doc);
  expect(ranges).not.toBeNull();
  return Array.from({ length: doc.getPageCount() }, (_, i) =>
    formatLabel(labelForPage(ranges!, i)),
  );
}

describe("pageLabelSources (drives the pre-export warning)", () => {
  it("reports nothing for documents without /PageLabels", async () => {
    const h = await loadPdf(await makePdf(2, false));
    expect(pageLabelSources([h], seqOf([h.id, 0], [h.id, 0]))).toEqual([]);
  });

  it("no longer flags labeled files whose labels are preserved on export", async () => {
    const h = await loadPdf(await makePdf(2, true));
    expect(pageLabelSources([h], seqOf([h.id, 0], [h.id, 1]))).toEqual([]);
  });

  it("ignores labeled files that the sequence no longer references", async () => {
    const [labeled, plain] = await Promise.all([
      loadPdf(await makePdf(1, true)),
      loadPdf(await makePdf(1, false)),
    ]);
    expect(pageLabelSources([labeled, plain], seqOf([plain.id, 0]))).toEqual([]);
  });

  it("still flags labeled files whose tree cannot be recomputed", async () => {
    const h = await loadPdf(await makeUnsupportedPdf());
    expect(parsePageLabels(h.doc)).toBeNull();
    expect(pageLabelSources([h], seqOf([h.id, 0]))).toEqual([h.name]);
  });
});

describe("parsePageLabels", () => {
  it("walks /Kids subtrees of the number tree", async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 3; i++) doc.addPage([200, 300]);
    const tree = doc.context.obj({
      Kids: [{ Nums: [0, { S: "A", St: 27 }] }, { Nums: [2, { P: PDFString.of("App-"), S: "D" }] }],
    });
    doc.catalog.set(PDFName.of("PageLabels"), tree);
    const file = new File([await doc.save() as BlobPart], "kids.pdf", { type: "application/pdf" });
    const h = await loadPdf(file);
    expect(parsePageLabels(h.doc)).toEqual([
      { start: 0, prefix: "", style: "A", firstValue: 27 },
      { start: 2, prefix: "App-", style: "D", firstValue: 1 },
    ]);
    const bytes = await exportPdf(new Map([[h.id, h]]), seqOf([h.id, 0], [h.id, 1], [h.id, 2]));
    // Letter style repeats per §12.4.2: 27 = AA, 28 = BB.
    expect(await readLabels(bytes)).toEqual(["AA", "BB", "App-1"]);
  });

  it("rejects a tree whose first key is not 0", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 300]);
    doc.catalog.set(PDFName.of("PageLabels"), doc.context.obj({ Nums: [1, { S: "D" }] }));
    const file = new File([await doc.save() as BlobPart], "bad.pdf", { type: "application/pdf" });
    const h = await loadPdf(file);
    expect(parsePageLabels(h.doc)).toBeNull();
  });
});

describe("page label preservation on export (#3)", () => {
  it("loading a labeled PDF preserves /PageLabels on the source handle", async () => {
    const h = await loadPdf(await makePdf(2, true));
    expect(h.doc.catalog.get(PDFName.of("PageLabels"))).toBeDefined();
  });

  it("export now preserves /PageLabels instead of dropping them", async () => {
    const h = await loadPdf(await makePdf(3, true));
    const bytes = await exportPdf(
      new Map([[h.id, h]]),
      seqOf([h.id, 0], [h.id, 1], [h.id, 2]),
    );
    const out = await PDFDocument.load(bytes);
    expect(out.catalog.get(PDFName.of("PageLabels"))).toBeDefined();
    expect(out.getPageCount()).toBe(3);
    expect(await readLabels(bytes)).toEqual(["i", "A-10", "A-11"]);
  });

  it("extracting pages keeps each surviving page's label, including the A-10 offset", async () => {
    const h = await loadPdf(await makePdf(4, true));
    // Drop the roman front-matter page: A-10 must stay A-10, not become A-1.
    const bytes = await exportPdf(
      new Map([[h.id, h]]),
      seqOf([h.id, 1], [h.id, 2], [h.id, 3]),
    );
    expect(await readLabels(bytes)).toEqual(["A-10", "A-11", "A-12"]);
  });

  it("extracting from the middle of a range advances the value, not the range", async () => {
    const h = await loadPdf(await makePdf(4, true));
    const bytes = await exportPdf(new Map([[h.id, h]]), seqOf([h.id, 2]));
    expect(await readLabels(bytes)).toEqual(["A-11"]);
  });

  it("reordering pages keeps labels attached to their pages", async () => {
    const h = await loadPdf(await makePdf(3, true));
    const bytes = await exportPdf(
      new Map([[h.id, h]]),
      seqOf([h.id, 2], [h.id, 0], [h.id, 1]),
    );
    expect(await readLabels(bytes)).toEqual(["A-11", "i", "A-10"]);
  });

  it("decodes hex-string prefixes", async () => {
    const h = await loadPdf(await makeHexPdf(3));
    const bytes = await exportPdf(
      new Map([[h.id, h]]),
      seqOf([h.id, 0], [h.id, 1], [h.id, 2]),
    );
    expect(await readLabels(bytes)).toEqual(["i", "B-3", "B-4"]);
  });

  it("merging labeled sources produces a valid tree with no index collisions", async () => {
    const [a, b] = await Promise.all([
      loadPdf(await makePdf(2, true)), // i, A-10
      loadPdf(await makeHexPdf(2)), //    i, B-3
    ]);
    const bytes = await exportPdf(
      new Map([[a.id, a], [b.id, b]]),
      seqOf([a.id, 0], [b.id, 1], [a.id, 1], [b.id, 0]),
    );
    const out = await PDFDocument.load(bytes);
    expect(out.getPageCount()).toBe(4);
    // Each page keeps its source label; interleaving restarts ranges.
    expect(await readLabels(bytes)).toEqual(["i", "B-3", "A-10", "i"]);
    const ranges = parsePageLabels(out)!;
    const starts = ranges.map((r) => r.start);
    expect(new Set(starts).size).toBe(starts.length); // keys unique
    expect(starts).toEqual([...starts].sort((x, y) => x - y)); // keys ordered
    expect(starts[0]).toBe(0);
  });

  it("merging a labeled file with a plain file labels plain pages by source position", async () => {
    const [labeled, plain] = await Promise.all([
      loadPdf(await makePdf(2, true)),
      loadPdf(await makePdf(2, false)),
    ]);
    const bytes = await exportPdf(
      new Map([[labeled.id, labeled], [plain.id, plain]]),
      seqOf([plain.id, 0], [labeled.id, 1]),
    );
    expect(await readLabels(bytes)).toEqual(["1", "A-10"]);
  });

  it("exports without labels stay label-free", async () => {
    const h = await loadPdf(await makePdf(2, false));
    const bytes = await exportPdf(new Map([[h.id, h]]), seqOf([h.id, 0], [h.id, 1]));
    const out = await PDFDocument.load(bytes);
    expect(out.catalog.get(PDFName.of("PageLabels"))).toBeUndefined();
  });

  it("exports with an unparseable label tree fall back to no labels (warning case)", async () => {
    const h = await loadPdf(await makeUnsupportedPdf());
    const bytes = await exportPdf(new Map([[h.id, h]]), seqOf([h.id, 0]));
    const out = await PDFDocument.load(bytes);
    expect(out.catalog.get(PDFName.of("PageLabels"))).toBeUndefined();
  });

  it("round-trips a non-ASCII (Japanese) prefix without corruption", async () => {
    const h = await loadPdf(await makeJapanesePrefixPdf(3));
    const ranges = parsePageLabels(h.doc);
    expect(ranges).toEqual([{ start: 0, prefix: "付録-", style: "D", firstValue: 1 }]);
    const bytes = await exportPdf(
      new Map([[h.id, h]]),
      seqOf([h.id, 0], [h.id, 1], [h.id, 2]),
    );
    // PDFString.of would have written the prefix's char codes as raw bytes;
    // the exported prefix must decode back to the exact same text.
    expect(await readLabels(bytes)).toEqual(["付録-1", "付録-2", "付録-3"]);
    const outRanges = parsePageLabels(await PDFDocument.load(bytes));
    expect(outRanges![0]!.prefix).toBe("付録-");
  });

  it("an unparseable source loses only its own labels in a mixed merge", async () => {
    const [labeled, bad] = await Promise.all([
      loadPdf(await makePdf(2, true)), // i, A-10
      loadPdf(await makeUnsupportedPdf()), // 1 page, tree cannot be recomputed
    ]);
    const sequence = seqOf([bad.id, 0], [labeled.id, 1], [labeled.id, 0]);
    // The warning names only the file that actually loses its labels.
    expect(pageLabelSources([labeled, bad], sequence)).toEqual([bad.name]);
    const bytes = await exportPdf(
      new Map([[labeled.id, labeled], [bad.id, bad]]),
      sequence,
    );
    // The bad source's page falls back to default numbering by source
    // position; the parseable source's labels survive.
    expect(await readLabels(bytes)).toEqual(["1", "A-10", "i"]);
  });
});
