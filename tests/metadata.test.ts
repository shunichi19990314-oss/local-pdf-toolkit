import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  pdfMetadataKinds,
  stripImageMetadata,
  stripImageMetadataWithReport,
  stripJpegMetadata,
  stripPdfMetadata,
  stripPngMetadata,
} from "../src/core/metadata";
import { imagesToPdf } from "../src/core/images";
import { exportMetadataReport, exportPdf, loadPdf } from "../src/core/pdfops";

const enc = (s: string) => new TextEncoder().encode(s);
const latin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
/** A JPEG segment: FF <marker> <length incl. its own 2 bytes> <payload>. */
function segment(marker: number, payload: Uint8Array): Uint8Array {
  const length = payload.length + 2;
  return concat(new Uint8Array([0xff, marker, length >> 8, length & 0xff]), payload);
}
const JPEG_1X1 = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==",
  ),
  (c) => c.charCodeAt(0),
);
/** The 1x1 JPEG with an EXIF APP1 segment spliced in after SOI, the way a
 *  phone photo would carry GPS/device data. */
const JPEG_WITH_EXIF = concat(
  JPEG_1X1.subarray(0, 2),
  segment(0xe1, enc("Exif\0\0GPSSECRET")),
  JPEG_1X1.subarray(2),
);

describe("stripJpegMetadata", () => {
  it("drops APP1/APP13/COM segments and keeps image segments and scan data", () => {
    const jpeg = concat(
      new Uint8Array([0xff, 0xd8]),
      segment(0xe0, enc("JFIF\0")),
      segment(0xe1, enc("Exif\0\0GPSSECRET")),
      segment(0xfe, enc("a comment")),
      segment(0xed, enc("Photoshop 3.0")),
      segment(0xdb, new Uint8Array(4)),
      // SOS header + entropy data containing stuffed FF00, then EOI.
      new Uint8Array([0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0, 0xfb, 0xff, 0x00, 0xff, 0xd9]),
    );
    const stripped = stripJpegMetadata(jpeg);
    expect(latin1(stripped)).not.toContain("GPSSECRET");
    expect(latin1(stripped)).not.toContain("a comment");
    expect(latin1(stripped)).not.toContain("Photoshop");
    expect(latin1(stripped)).toContain("JFIF");
    expect([...stripped.subarray(-4)]).toEqual([0xff, 0x00, 0xff, 0xd9]);
  });

  it("leaves non-JPEG and truncated input unchanged", () => {
    expect(stripJpegMetadata(enc("not a jpeg"))).toEqual(enc("not a jpeg"));
    const truncated = JPEG_WITH_EXIF.subarray(0, 10);
    expect(stripJpegMetadata(truncated)).toEqual(truncated);
    expect(stripImageMetadata(enc("GIF89a"))).toEqual(enc("GIF89a"));
  });
});

/** A PNG chunk with a zero CRC (the stripper copies kept chunks verbatim
 *  and never verifies CRCs, so fixtures do not need real ones). */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const length = data.length;
  return concat(
    new Uint8Array([length >>> 24, length >>> 16, length >>> 8, length]),
    enc(type),
    data,
    new Uint8Array(4),
  );
}
const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("stripPngMetadata", () => {
  it("drops text/EXIF/time chunks, keeps image and colour chunks, drops trailing bytes", () => {
    const png = concat(
      PNG_SIG,
      chunk("IHDR", new Uint8Array(13)),
      chunk("gAMA", new Uint8Array(4)),
      chunk("tEXt", enc("Author\0SECRET")),
      chunk("eXIf", enc("GPS")),
      chunk("tIME", new Uint8Array(7)),
      chunk("IDAT", enc("xyz")),
      chunk("IEND", new Uint8Array(0)),
      enc("hidden trailing data"),
    );
    const stripped = stripPngMetadata(png);
    expect(latin1(stripped)).not.toContain("SECRET");
    expect(latin1(stripped)).not.toContain("hidden trailing");
    expect(latin1(stripped)).toContain("IHDR");
    expect(latin1(stripped)).toContain("gAMA");
    expect(latin1(stripped)).toContain("IDAT");
  });

  it("leaves non-PNG input unchanged", () => {
    expect(stripPngMetadata(enc("nope"))).toEqual(enc("nope"));
  });
});

describe("stripPdfMetadata", () => {
  it("removes document info and XMP so a reloaded copy has none", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 300]);
    doc.setTitle("Secret title");
    doc.setAuthor("Secret author");
    doc.setSubject("Secret subject");
    doc.setKeywords(["secret"]);
    doc.setCreator("Secret creator");
    doc.setProducer("Secret producer");
    doc.catalog.set(PDFName.of("Metadata"), PDFString.of("xmp"));
    stripPdfMetadata(doc);
    // updateMetadata: false, or load() itself stamps Producer/Creator/
    // dates onto the in-memory copy and the assertions test that instead.
    const reloaded = await PDFDocument.load(await doc.save(), { updateMetadata: false });
    expect(reloaded.getTitle()).toBeUndefined();
    expect(reloaded.getAuthor()).toBeUndefined();
    expect(reloaded.getSubject()).toBeUndefined();
    expect(reloaded.getKeywords()).toBeUndefined();
    expect(reloaded.getCreator()).toBeUndefined();
    expect(reloaded.getProducer()).toBeUndefined();
    expect(reloaded.getCreationDate()).toBeUndefined();
    expect(reloaded.getModificationDate()).toBeUndefined();
    expect(reloaded.catalog.get(PDFName.of("Metadata"))).toBeUndefined();
    expect(reloaded.getPageCount()).toBe(1);
  });
});

describe("metadata removal report (Discussion #5 after-export note)", () => {
  it("names the JPEG categories actually removed, and only those", () => {
    const jpeg = concat(
      new Uint8Array([0xff, 0xd8]),
      segment(0xe1, enc("Exif\0\0GPSSECRET")),
      segment(0xe1, enc("http://ns.adobe.com/xap/1.0/\0<x/>")),
      segment(0xfe, enc("a comment")),
      new Uint8Array([0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0, 0xfb, 0xff, 0xd9]),
    );
    const { bytes, removed } = stripImageMetadataWithReport(jpeg);
    expect(removed).toEqual(["exif", "xmp", "comment"]);
    expect(latin1(bytes)).not.toContain("GPSSECRET");
    // A clean JPEG reports nothing instead of claiming a removal.
    expect(stripImageMetadataWithReport(JPEG_1X1).removed).toEqual([]);
    expect(stripImageMetadataWithReport(enc("GIF89a")).removed).toEqual([]);
  });

  it("names the PNG categories actually removed", () => {
    const png = concat(
      PNG_SIG,
      chunk("IHDR", new Uint8Array(13)),
      chunk("tEXt", enc("Author\0SECRET")),
      chunk("eXIf", enc("GPS")),
      chunk("tIME", new Uint8Array(7)),
      chunk("IDAT", enc("xyz")),
      chunk("IEND", new Uint8Array(0)),
      enc("hidden trailing data"),
    );
    expect(stripImageMetadataWithReport(png).removed).toEqual([
      "text",
      "exif",
      "time",
      "trailing",
    ]);
  });

  it("imagesToPdf reports EXIF stripped from added images only", async () => {
    const result = await imagesToPdf([
      { name: "scan.jpg", bytes: JPEG_WITH_EXIF },
      { name: "clean.jpg", bytes: JPEG_1X1 },
    ]);
    expect(result.metadataRemoved).toEqual(["exif"]);
    const clean = await imagesToPdf([{ name: "clean.jpg", bytes: JPEG_1X1 }]);
    expect(clean.metadataRemoved).toEqual([]);
  });

  it("exportMetadataReport names source document metadata, scoped to the sequence", async () => {
    const src = await PDFDocument.create({ updateMetadata: false });
    src.addPage([200, 300]);
    src.setTitle("Secret title");
    src.setAuthor("Secret author");
    src.catalog.set(PDFName.of("Metadata"), PDFString.of("xmp"));
    const dirty = await loadPdf(
      new File([await src.save() as BlobPart], "dirty.pdf", { type: "application/pdf" }),
    );
    expect(pdfMetadataKinds(dirty.doc)).toEqual(["title", "author", "xmp"]);

    const cleanDoc = await PDFDocument.create({ updateMetadata: false });
    cleanDoc.addPage([200, 300]);
    const clean = await loadPdf(
      new File([await cleanDoc.save() as BlobPart], "clean.pdf", { type: "application/pdf" }),
    );
    // No pdf-lib stamp is invented for a clean source.
    expect(pdfMetadataKinds(clean.doc)).toEqual([]);

    const handles = new Map([
      [dirty.id, dirty],
      [clean.id, clean],
    ]);
    // Only the clean file's pages are exported: nothing to report.
    expect(exportMetadataReport(handles, [{ fileId: clean.id, pageIndex: 0, rotation: 0 }])).toEqual([]);
    // Image metadata stripped on the way in is still named at export.
    clean.imageMetadata = ["exif"];
    expect(exportMetadataReport(handles, [{ fileId: clean.id, pageIndex: 0, rotation: 0 }])).toEqual(["exif"]);
    expect(
      exportMetadataReport(handles, [
        { fileId: dirty.id, pageIndex: 0, rotation: 0 },
        { fileId: clean.id, pageIndex: 0, rotation: 0 },
      ]),
    ).toEqual(["title", "author", "xmp", "exif"]);
  });
});

describe("metadata stripping on export paths", () => {
  it("imagesToPdf does not embed JPEG EXIF into the PDF", async () => {
    const result = await imagesToPdf([{ name: "scan.jpg", bytes: JPEG_WITH_EXIF }]);
    expect(result.added).toEqual(["scan.jpg"]);
    expect(latin1(result.bytes)).not.toContain("GPSSECRET");
    const doc = await PDFDocument.load(result.bytes, { updateMetadata: false });
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getProducer()).toBeUndefined();
    expect(doc.getCreator()).toBeUndefined();
    expect(doc.getCreationDate()).toBeUndefined();
  });

  it("exportPdf carries no source metadata and stamps none of its own", async () => {
    const src = await PDFDocument.create();
    src.addPage([200, 300]);
    src.setTitle("Secret title");
    src.setAuthor("Secret author");
    const handle = await loadPdf(
      new File([await src.save() as BlobPart], "secret.pdf", { type: "application/pdf" }),
    );
    const out = await PDFDocument.load(
      await exportPdf(new Map([[handle.id, handle]]), [
        { fileId: handle.id, pageIndex: 0, rotation: 0 },
      ]),
      { updateMetadata: false },
    );
    expect(out.getTitle()).toBeUndefined();
    expect(out.getAuthor()).toBeUndefined();
    expect(out.getProducer()).toBeUndefined();
    expect(out.getCreator()).toBeUndefined();
    expect(out.getModificationDate()).toBeUndefined();
    expect(out.getCreationDate()).toBeUndefined();
    expect(out.getPageCount()).toBe(1);
  });
});
