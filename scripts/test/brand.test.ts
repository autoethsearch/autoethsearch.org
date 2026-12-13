import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { COLORS, crc32, generate, MANIFEST, manifestText, OG, ROOT, sha256 } from "../brand/generate.ts";

// The brand assets are generated from committed geometry (scripts/brand/generate.ts). Running the generator here
// (Node) must give the same bytes as the committed files written by `bun scripts/brand/generate.ts`.
const files = generate();

function parsePng(b: Uint8Array) {
  const buf = Buffer.from(b);
  expect([...buf.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks: { type: string; data: Buffer }[] = [];
  for (let o = 8; o < buf.length; ) {
    const len = buf.readUInt32BE(o), type = buf.toString("latin1", o + 4, o + 8), data = buf.subarray(o + 8, o + 8 + len);
    expect(buf.readUInt32BE(o + 8 + len)).toBe(crc32(buf.subarray(o + 4, o + 8 + len)));
    chunks.push({ type, data });
    o += 12 + len;
  }
  expect(chunks[0]!.type).toBe("IHDR");
  expect(chunks.at(-1)!.type).toBe("IEND");
  const ihdr = chunks[0]!.data;
  const info = { width: ihdr.readUInt32BE(0), height: ihdr.readUInt32BE(4), depth: ihdr[8]!, colorType: ihdr[9]! };
  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === "IDAT").map((c) => c.data)));
  return { ...info, raw };
}

describe("brand assets", () => {
  it("the generator reproduces the committed files byte for byte", () => {
    for (const [path, bytes] of files) expect(sha256(readFileSync(join(ROOT, path))), path).toBe(sha256(bytes));
  });

  it("the committed manifest lists every generated file with its sha256", () => {
    expect(readFileSync(join(ROOT, MANIFEST), "utf8")).toBe(manifestText(files));
    expect([...files.keys()].sort()).toEqual(["site/brand/og.svg", "site/public/apple-touch-icon.png", "site/public/favicon-32.png", "site/public/favicon.svg", "site/public/og.png"]);
  });

  it.each([
    ["site/public/og.png", OG.width, OG.height],
    ["site/public/favicon-32.png", 32, 32],
    ["site/public/apple-touch-icon.png", 180, 180],
  ])("%s is a valid %ix%i PNG that node:zlib decodes", (path, w, h) => {
    const png = parsePng(readFileSync(join(ROOT, path)));
    expect([png.width, png.height, png.depth]).toEqual([w, h, 8]);
    const bpp = png.colorType === 6 ? 4 : 3;
    expect(png.raw.length).toBe(h * (w * bpp + 1));
    for (let y = 0; y < h; y++) expect(png.raw[y * (w * bpp + 1)]).toBe(0); // filter byte
  });

  it("the share image and both icons are opaque: the icons are square tiles", () => {
    for (const path of ["site/public/og.png", "site/public/apple-touch-icon.png", "site/public/favicon-32.png"]) expect(parsePng(files.get(path)!).colorType, path).toBe(2);
  });

  // RGB of one pixel of an opaque PNG.
  const pixel = (png: ReturnType<typeof parsePng>, x: number, y: number) => [...png.raw.subarray(y * (png.width * 3 + 1) + 1 + x * 3, y * (png.width * 3 + 1) + 4 + x * 3)];

  it("draws the header headdress and diamond on the share card and both icons", () => {
    for (const [file, cx, cy, span] of [
      ["og.png", 943, 315, 281],
      ["favicon-32.png", 16, 16, 32 * 0.94],
      ["apple-touch-icon.png", 90, 90, 180 * 0.8],
    ] as const) {
      const png = parsePng(files.get("site/public/" + file)!);
      const at = (x: number, y: number) => pixel(png, Math.floor(cx + (x - 21) * span / 42), Math.floor(cy + (y - 20) * span / 42));
      expect(pixel(png, 0, 0)).toEqual(COLORS.bg);
      expect(at(21, 33)).toEqual(COLORS.ink);
      expect(at(9, 12)).toEqual([98, 65, 211]);
      expect(at(33, 12)).toEqual([98, 65, 211]);
      expect(at(18, 14)).toEqual([129, 98, 251]);
      expect(at(24, 14)).toEqual([185, 172, 255]);
    }
  });

  it("keeps every generated file within its platform asset limit", () => {
    for (const [path, limit] of [
      ["site/public/og.png", 98304], ["site/brand/og.svg", 32768], ["site/public/favicon.svg", 4096],
      ["site/public/apple-touch-icon.png", 8192], ["site/public/favicon-32.png", 4096],
    ] as const) expect(files.get(path)!.length, path).toBeLessThanOrEqual(limit);
  });

  it("the background, wordmark and orbital lines use the site palette", () => {
    const css = readFileSync(join(ROOT, "site/src/styles/global.css"), "utf8").toLowerCase();
    const hex = (c: readonly number[]) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    const tokens: Record<string, string> = { bg: "--color-paper", line: "--color-line-strong", ink: "--color-ink", soft: "--color-muted", accent: "--color-accent", ok: "--color-good", spent: "--color-spent" };
    for (const [name, token] of Object.entries(tokens)) expect(css, `${name} = ${token}`).toContain(`${token}: ${hex(COLORS[name as keyof typeof COLORS])};`);
    // `path` is not a token: it is the accent over the background, and must sit between the two.
    COLORS.path.forEach((v, i) => { expect(v).toBeGreaterThan(COLORS.bg[i]!); expect(v).toBeLessThan(COLORS.accent[i]!); });
  });

  it("the SVGs carry the same text as the design, with no fonts, scripts or styles", () => {
    const og = new TextDecoder().decode(files.get("site/brand/og.svg")!);
    expect(og).toContain('viewBox="0 0 1200 630"');
    expect(og).toContain("<title>sphincs.review: Ethereum leanSPHINCS review</title>");
    for (const svg of [og, new TextDecoder().decode(files.get("site/public/favicon.svg")!)]) {
      expect(svg).not.toMatch(/<script|<style|style=|<text|font-family|href=/);
    }
  });
});
