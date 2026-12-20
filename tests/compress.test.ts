import { describe, expect, it } from "vitest";
import { LADDER, parseTargetSize, pickRung } from "../src/core/compress";

describe("parseTargetSize", () => {
  it("treats bare numbers as KB", () => {
    expect(parseTargetSize("500")).toBe(500 * 1024);
  });
  it("parses KB/MB units, case-insensitive, with spaces", () => {
    expect(parseTargetSize("500KB")).toBe(500 * 1024);
    expect(parseTargetSize("1MB")).toBe(1024 * 1024);
    expect(parseTargetSize("1.5 mb")).toBe(Math.round(1.5 * 1024 * 1024));
    expect(parseTargetSize("2m")).toBe(2 * 1024 * 1024);
  });
  it("rejects empty, zero, negative and garbage input", () => {
    expect(parseTargetSize("")).toBeNull();
    expect(parseTargetSize("0")).toBeNull();
    expect(parseTargetSize("-5")).toBeNull();
    expect(parseTargetSize("abc")).toBeNull();
    expect(parseTargetSize("10GB")).toBeNull();
  });
});

describe("pickRung", () => {
  const sizes = [900, 700, 550, 420, 300, 200, 140, 90]; // per ladder rung
  const measure = async (p: (typeof LADDER)[number]) =>
    new Uint8Array(sizes[LADDER.indexOf(p)]);

  it("returns the first (best) rung that fits", async () => {
    const r = await pickRung(500, measure);
    expect(r.fits).toBe(true);
    expect(r.bytes.length).toBe(420);
    expect(r.params).toEqual(LADDER[3]);
  });

  it("returns the top rung when everything fits", async () => {
    const r = await pickRung(1000, measure);
    expect(r.fits).toBe(true);
    expect(r.params).toEqual(LADDER[0]);
  });

  it("returns the smallest rung and fits=false when nothing fits", async () => {
    const r = await pickRung(50, measure);
    expect(r.fits).toBe(false);
    expect(r.bytes.length).toBe(90);
    expect(r.params).toEqual(LADDER[LADDER.length - 1]);
  });
});
