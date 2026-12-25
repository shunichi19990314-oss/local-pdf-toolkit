import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { A4, PAGE_MARGIN, fitOnA4, imagesToPdf, sniffImageKind } from "../src/core/images";

// 1×1 transparent PNG and 1×1 white JPEG, the smallest real fixtures.
const PNG_1X1 = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  ),
  (c) => c.charCodeAt(0),
);
const JPEG_1X1 = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==",
  ),
  (c) => c.charCodeAt(0),
);

describe("sniffImageKind", () => {
  it("detects JPEG and PNG by magic bytes", () => {
    expect(sniffImageKind(JPEG_1X1)).toBe("jpeg");
    expect(sniffImageKind(PNG_1X1)).toBe("png");
  });
  it("rejects other formats and truncated input", () => {
    expect(sniffImageKind(new TextEncoder().encode("GIF89a......"))).toBeNull();
    expect(sniffImageKind(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(sniffImageKind(new Uint8Array())).toBeNull();
  });
});

describe("fitOnA4", () => {
  it("puts a portrait scan on a portrait A4 page, fitted inside the margins", () => {
    const fit = fitOnA4(1240, 1754); // A4 at 150dpi
    expect(fit.pageWidth).toBe(A4.width);
    expect(fit.pageHeight).toBe(A4.height);
    expect(fit.width).toBeLessThanOrEqual(A4.width - PAGE_MARGIN * 2 + 0.01);
    expect(fit.height).toBeLessThanOrEqual(A4.height - PAGE_MARGIN * 2 + 0.01);
    expect(fit.width / fit.height).toBeCloseTo(1240 / 1754, 5);
    expect(fit.x).toBeCloseTo((fit.pageWidth - fit.width) / 2, 5);
    expect(fit.y).toBeCloseTo((fit.pageHeight - fit.height) / 2, 5);
  });
  it("rotates the page for landscape photos", () => {
    const fit = fitOnA4(4000, 3000);
    expect(fit.pageWidth).toBe(A4.height);
    expect(fit.pageHeight).toBe(A4.width);
    expect(fit.width / fit.height).toBeCloseTo(4 / 3, 5);
  });
});

describe("imagesToPdf", () => {
  it("makes one A4 page per image, in order", async () => {
    const result = await imagesToPdf([
      { name: "scan1.jpg", bytes: JPEG_1X1 },
      { name: "scan2.png", bytes: PNG_1X1 },
    ]);
    expect(result.added).toEqual(["scan1.jpg", "scan2.png"]);
    expect(result.skipped).toEqual([]);
    const doc = await PDFDocument.load(result.bytes);
    expect(doc.getPageCount()).toBe(2);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeCloseTo(A4.width, 1);
    expect(height).toBeCloseTo(A4.height, 1);
  });

  it("skips undecodable files instead of aborting the batch", async () => {
    const result = await imagesToPdf([
      { name: "notes.txt", bytes: new TextEncoder().encode("not an image") },
      { name: "photo.jpg", bytes: JPEG_1X1 },
      { name: "broken.png", bytes: PNG_1X1.slice(0, 20) },
    ]);
    expect(result.added).toEqual(["photo.jpg"]);
    expect(result.skipped).toEqual(["notes.txt", "broken.png"]);
  });

  it("throws when no image is usable", async () => {
    await expect(
      imagesToPdf([{ name: "x.gif", bytes: new TextEncoder().encode("GIF89a") }]),
    ).rejects.toThrow("no usable images");
  });
});

describe("reorder before export", () => {
  it("moveItem moves forward and backward without mutating the input", async () => {
    const { moveItem } = await import("../src/core/images");
    const input = ["a", "b", "c", "d"];
    expect(moveItem(input, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(input, 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(moveItem(input, 1, 1)).toEqual(input);
    expect(input).toEqual(["a", "b", "c", "d"]);
  });

  it("moveItem clamps out-of-range indexes", async () => {
    const { moveItem } = await import("../src/core/images");
    expect(moveItem(["a", "b", "c"], 0, 99)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, -5)).toEqual(["c", "a", "b"]);
    expect(moveItem([], 0, 0)).toEqual([]);
  });

  it("sortByName orders scan numbers by value, not alphabetically", async () => {
    const { sortByName } = await import("../src/core/images");
    const files = [{ name: "scan10.jpg" }, { name: "scan2.jpg" }, { name: "Scan1.jpg" }];
    expect(sortByName(files).map((f) => f.name)).toEqual(["Scan1.jpg", "scan2.jpg", "scan10.jpg"]);
    expect(files[0]!.name).toBe("scan10.jpg"); // input untouched
  });
});
