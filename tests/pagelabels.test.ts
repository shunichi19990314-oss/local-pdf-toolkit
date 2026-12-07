import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { exportPdf, loadPdf, pageLabelSources } from "../src/core/pdfops";
import type { PageRef } from "../src/core/sequence";

/** Build a small PDF; withLabels adds the two-range /PageLabels fixture
 *  from the community report (Discussion #1):
 *  << /Nums [0 << /S /r >> 1 << /S /D /P (A-) /St 10 >>] >> */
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

function seqOf(...fileIds: string[]): PageRef[] {
  return fileIds.map((fileId) => ({ fileId, pageIndex: 0, rotation: 0 }));
}

describe("pageLabelSources (drives the pre-export warning)", () => {
  it("reports nothing for documents without /PageLabels", async () => {
    const h = await loadPdf(await makePdf(2, false));
    expect(pageLabelSources([h], seqOf(h.id, h.id))).toEqual([]);
  });

  it("names the file when its catalog carries /PageLabels", async () => {
    const h = await loadPdf(await makePdf(2, true));
    expect(pageLabelSources([h], seqOf(h.id, h.id))).toEqual([h.name]);
  });

  it("ignores labeled files that the sequence no longer references", async () => {
    const [labeled, plain] = await Promise.all([
      loadPdf(await makePdf(1, true)),
      loadPdf(await makePdf(1, false)),
    ]);
    expect(pageLabelSources([labeled, plain], seqOf(plain.id))).toEqual([]);
  });

  it("flags merges where any referenced source carries labels", async () => {
    const [labeled, plain] = await Promise.all([
      loadPdf(await makePdf(1, true)),
      loadPdf(await makePdf(1, false)),
    ]);
    expect(pageLabelSources([labeled, plain], seqOf(labeled.id, plain.id))).toEqual([labeled.name]);
  });
});

describe("page labels and export (documents the limitation)", () => {
  it("loading a labeled PDF preserves /PageLabels on the source handle", async () => {
    const h = await loadPdf(await makePdf(2, true));
    expect(h.doc.catalog.get(PDFName.of("PageLabels"))).toBeDefined();
  });

  it("export drops /PageLabels — the reason the warning exists", async () => {
    const h = await loadPdf(await makePdf(2, true));
    const sequence: PageRef[] = [
      { fileId: h.id, pageIndex: 0, rotation: 0 },
      { fileId: h.id, pageIndex: 1, rotation: 0 },
    ];
    const out = await PDFDocument.load(await exportPdf(new Map([[h.id, h]]), sequence));
    expect(out.catalog.get(PDFName.of("PageLabels"))).toBeUndefined();
  });
});
