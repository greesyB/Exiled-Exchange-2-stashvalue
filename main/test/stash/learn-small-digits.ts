// Learns the grayscale glyph templates used below 1440 px (src/vision/stash/small-digits.ts)
// from the 1920x1080 samples and their expectations:
//
//   npm run learn:small-digits              learn from every 1920x1080 sample
//   npm run learn:small-digits -- a,b       only samples named a and b (to test the rest)
//
// Samples named *_text_large / *_text_verylarge (the in-game text size) train their own set.
// The font has old-style figures: 3, 4, 5, 7 and 9 drop below the baseline, so each glyph's
// drop is measured first and every count aligned on its true baseline. Each glyph of every
// cleanly segmented count is then cut out on one shared band of rows (tallest ascender to
// deepest descender, plus a 1 px margin), with a 1 px margin left and right, and averaged. The decimal point is too small to segment:
// it is cut from the gap between the digits either side of it. Glyphs no sample shows are
// missing from the set: the reader then reports those counts as unreadable.
import fs from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import * as Bindings from "../../src/vision/wasm-bindings";
import {
  extractGlyphs,
  MAX_TEXT_SCALE,
  type Box,
} from "../../src/vision/stash/glyphs";
import type {
  SmallGlyphSet,
  SmallGlyphSets,
} from "../../src/vision/stash/small-digits";
import layouts from "../../src/vision/stash/assets/layouts.json";

// run.mjs bundles this file to dist/test/
const HERE = path.join(__dirname, "../../test/stash");
const RES = "1920x1080";
const OUT = path.join(
  __dirname,
  "../../src/vision/stash/assets/digits-1080.json",
);

/** The text drawn for a count: thousands abbreviated and truncated to the hundred. */
function shown(want: number | string): string {
  if (typeof want === "number") return String(want);
  const n = Number(want.slice(1)); // "~30900"
  const k = Math.floor(n / 100) / 10;
  return `${k}K`;
}

function setOf(name: string): string {
  return /_text_verylarge$/.test(name)
    ? "verylarge"
    : /_text_large$/.test(name)
      ? "large"
      : "normal";
}

interface Cut {
  glyph: string;
  /** glyph columns from left edge `x` (image coordinates) */
  x: number;
  w: number;
  /** the count's baseline row (image coordinates) */
  base: number;
  lo: (x: number, y: number) => number;
}

/** A segmented count: its glyph boxes, in image coordinates. */
interface Seen {
  text: string;
  boxes: Box[];
  rx: number;
  ry: number;
  lo: (x: number, y: number) => number;
}

/** Glyphs that sit on the baseline (no descender) and so define it. */
const ON_BASELINE = new Set(["0", "1", "2", "6", "8", "K"]);

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

async function main() {
  const binDir =
    process.env.EE2_CV_OCR_DIR ??
    path.join(process.env.APPDATA ?? "", "exiled-exchange-2/apt-data/cv-ocr");
  await Bindings.init(binDir);

  const only = process.argv[2]?.split(",");
  const perSet = new Map<string, Seen[]>();
  let used = 0;
  let skipped = 0;
  for (const file of fs.readdirSync(path.join(HERE, "samples", RES))) {
    const name = file.replace(/\.jpe?g$/i, "");
    if (only && !only.includes(name)) continue;
    const exp = JSON.parse(
      fs.readFileSync(path.join(HERE, "expected", RES, name + ".json"), "utf8"),
    ) as { tab: string; slots: Record<string, unknown> };
    const layout = (layouts as Array<{ name: string; origin?: number[] }>).find(
      (l) => l.name === exp.tab,
    );
    if (!layout?.origin) continue;
    const m = jpeg.decode(
      fs.readFileSync(path.join(HERE, "samples", RES, file)),
      { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 },
    );
    const d = new Uint8Array(m.data);
    for (let i = 0; i < d.length; i += 4) [d[i], d[i + 2]] = [d[i + 2], d[i]];
    const image = { width: m.width, height: m.height, data: d };
    const scale = m.height / 1440;
    const lo = (x: number, y: number) => {
      const j = (y * m.width + x) * 4;
      return Math.min(d[j], d[j + 1], d[j + 2]);
    };
    const set = setOf(name);
    const seen = perSet.get(set) ?? [];
    perSet.set(set, seen);

    for (const [key, want] of Object.entries(exp.slots)) {
      if (!want || (typeof want !== "number" && typeof want !== "string")) {
        continue;
      }
      const text = shown(want);
      const solid = text.replace(".", "");
      const [kx, ky] = key.split(",").map(Number);
      const rx = Math.round((kx + layout.origin[0] + 8) * scale);
      const ry = Math.round((ky + layout.origin[1] + 8) * scale);
      const boxes: Box[] = [];
      extractGlyphs(
        image,
        rx,
        ry,
        Math.round(64 * scale),
        Math.round(34 * MAX_TEXT_SCALE * scale),
        boxes,
        scale,
      );
      const run = boxes
        .filter((b) => b.outline! >= 0.35 && b.h >= 8 && b.w <= b.h)
        .sort((a, b) => a.x - b.x)
        .slice(0, solid.length);
      if (
        run.length !== solid.length ||
        run.some((b, i) => i && b.x < run[i - 1].x + run[i - 1].w)
      ) {
        skipped++; // broken or merged glyphs: the reason these templates exist
        continue;
      }
      seen.push({
        text,
        boxes: run.map((b) => ({ ...b, x: rx + b.x, y: ry + b.y })),
        rx,
        ry,
        lo,
      });
    }
  }

  const sets: SmallGlyphSets["sets"] = {};
  for (const [set, seen] of [...perSet].sort()) {
    // each glyph's drop below the baseline, from counts that also hold a baseline glyph
    const drops = new Map<string, number[]>();
    for (const s of seen) {
      const solid = s.text.replace(".", "");
      const ref = s.boxes.filter((_, i) => ON_BASELINE.has(solid[i]));
      if (!ref.length) continue;
      const base = median(ref.map((b) => b.y + b.h - 1));
      s.boxes.forEach((b, i) => {
        drops.set(solid[i], [
          ...(drops.get(solid[i]) ?? []),
          b.y + b.h - 1 - base,
        ]);
      });
    }
    const drop = (g: string) => median(drops.get(g) ?? [0]);
    const cuts: Cut[] = [];
    const lefts: number[] = [];
    let ascent = 0; // rows above the baseline
    let descent = 0; // rows below it
    for (const s of seen) {
      const solid = s.text.replace(".", "");
      const base = median(
        s.boxes.map((b, i) => b.y + b.h - 1 - drop(solid[i])),
      );
      if (
        s.boxes.some(
          (b, i) => Math.abs(b.y + b.h - 1 - drop(solid[i]) - base) > 1,
        )
      ) {
        skipped++;
        continue;
      }
      used++;
      lefts.push(s.boxes[0].x - 1 - s.rx);
      const dot = s.text.indexOf(".");
      s.boxes.forEach((b, i) => {
        ascent = Math.max(ascent, base - b.y);
        descent = Math.max(descent, b.y + b.h - 1 - base);
        cuts.push({ glyph: solid[i], x: b.x - 1, w: b.w + 2, base, lo: s.lo });
        if (dot >= 0 && i === dot - 1) {
          // the point fills the gap up to the next digit's box
          const x = b.x + b.w;
          const w = s.boxes[i + 1].x - x;
          if (w >= 2) cuts.push({ glyph: ".", x, w, base, lo: s.lo });
        }
      });
    }
    // template rows: 1 px margin above the tallest glyph and below the deepest descender
    const above = ascent + 1;
    const height = above + 1 + descent + 1;
    const bottoms = seen.length ? ([] as number[]) : [];
    for (const s of seen) {
      const solid = s.text.replace(".", "");
      const base = median(
        s.boxes.map((b, i) => b.y + b.h - 1 - drop(solid[i])),
      );
      bottoms.push(base + descent + 1 - s.ry);
    }
    const sums = new Map<
      string,
      Map<number, { sum: Float64Array; n: number }>
    >();
    for (const c of cuts) {
      const t = new Float64Array(c.w * height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < c.w; x++) {
          t[y * c.w + x] = c.lo(c.x + x, c.base - above + y);
        }
      }
      const byWidth = sums.get(c.glyph) ?? new Map();
      sums.set(c.glyph, byWidth);
      const a = byWidth.get(c.w);
      if (!a) byWidth.set(c.w, { sum: t, n: 1 });
      else {
        for (let j = 0; j < t.length; j++) a.sum[j] += t[j];
        a.n++;
      }
    }
    const glyphs: SmallGlyphSet["glyphs"] = {};
    const counts: string[] = [];
    for (const [glyph, byWidth] of [...sums].sort()) {
      // the most common width; others are segmentation noise
      const [w, a] = [...byWidth].sort((p, q) => q[1].n - p[1].n)[0];
      const mean = Uint8Array.from(a.sum, (v) => Math.round(v / a.n));
      glyphs[glyph] = { w, data: Buffer.from(mean).toString("base64") };
      counts.push(`${glyph}:${a.n}`);
    }
    sets[set] = {
      height,
      startX: [Math.min(...lefts), Math.max(...lefts)],
      baseline: [Math.min(...bottoms), Math.max(...bottoms)],
      glyphs,
    };
    const dropText = [...drops.keys()]
      .sort()
      .map((g) => g + drop(g))
      .join(" ");
    console.log(
      `${set}: height ${height}, start x ${sets[set].startX}, bottom row ${sets[set].baseline}; drops ${dropText}; examples ${counts.join(" ")}`,
    );
  }
  const out: SmallGlyphSets = { scale: 1080 / 1440, sets };
  // number pairs on one line, as prettier formats them
  const json = JSON.stringify(out, null, 2).replace(
    /\[\s+(\d+),\s+(\d+)\s+\]/g,
    "[$1, $2]",
  );
  fs.writeFileSync(OUT, json + "\n");
  console.log(`${used} counts used, ${skipped} skipped -> ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
