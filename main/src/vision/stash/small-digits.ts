// Stack counts below 1440 px window height. The digits are ~10 px tall there, drawn with
// 1-2 px anti-aliased strokes and a 1 px outline, so cutting them out as white blobs fails:
// strokes break apart and touch the icon art. Instead, grayscale glyph templates captured at
// that size are slid along the count, left to right, as in fixed-font OCR. There is one
// template set per in-game text size; the one that best fits the first glyph is used.
import { cv } from "../wasm-bindings";
import type { ImageData } from "../utils";
import { extractGlyphs, type Box } from "./glyphs";
import smallGlyphsJson from "./assets/digits-1080.json";

export interface SmallGlyphSet {
  /** template rows; templates keep a 1 px margin around the glyph on every side */
  height: number;
  /** range of the first template's left column and bottom row, in the count region; all
   * templates of a set share their rows, from above the tallest glyph to below the deepest
   * descender (3, 4, 5, 7 and 9 drop below the baseline) */
  startX: [number, number];
  baseline: [number, number];
  /** glyph -> template: `w` columns x `height` rows of min(R,G,B), row-major, base64 */
  glyphs: Record<string, { w: number; data: string }>;
}

export interface SmallGlyphSets {
  /** window height / 1440 the templates were captured at */
  scale: number;
  /** by text size: "normal", "large", "verylarge" */
  sets: Record<string, SmallGlyphSet>;
}

interface Template {
  glyph: string;
  w: number;
  t: Float64Array;
}

interface Prepared {
  name: string;
  height: number;
  startX: [number, number];
  baseline: [number, number];
  templates: Template[];
}

/** Lowest match score that counts as a glyph; true matches score 0.75+, misses under 0.6. */
const MIN_SCORE = 0.65;
/** Outline share of an unexplained blob that makes the count unreadable (digits 0.5+). */
const UNREAD_OUTLINE = 0.45;
const MAX_GLYPHS = 7;
/** A first glyph this good, this far ahead of every other text size, settles the text size. */
const DECISIVE_SCORE = 0.85;
const DECISIVE_MARGIN = 0.1;

/**
 * State shared by the reads of one screenshot. The text size is one game setting, so once a
 * count shows it clearly, the other counts are matched against that size's templates only.
 */
export interface SmallReadContext {
  textSize?: string;
}

const cache = new Map<number, Prepared[]>();

/** The bundled template sets, resampled when the window isn't the height they were taken at. */
function prepared(scale: number): Prepared[] {
  const hit = cache.get(scale);
  if (hit) return hit;
  const all = smallGlyphsJson as unknown as SmallGlyphSets;
  const f = scale / all.scale;
  const r = (v: number) => Math.round(v * f);
  const sets = Object.entries(all.sets).map(([name, set]): Prepared => {
    const height = Math.max(4, r(set.height));
    const templates = Object.entries(set.glyphs).map(([glyph, g]) => {
      const raw = Uint8Array.from(Buffer.from(g.data, "base64"));
      if (f === 1) return { glyph, w: g.w, t: Float64Array.from(raw) };
      const w = Math.max(2, r(g.w));
      const src = new cv.Mat(set.height, g.w, cv.CV_8UC1);
      src.data.set(raw);
      const dst = new cv.Mat();
      cv.resize(src, dst, new cv.Size(w, height), 0, 0, cv.INTER_AREA);
      const t = Float64Array.from(dst.data as Uint8Array);
      src.delete();
      dst.delete();
      return { glyph, w, t };
    });
    return {
      name,
      height,
      startX: [r(set.startX[0]), r(set.startX[1])],
      baseline: [r(set.baseline[0]), r(set.baseline[1])],
      templates,
    };
  });
  cache.set(scale, sets);
  return sets;
}

/**
 * Read the stack count whose region (the cell's top-left, as for `extractGlyphs`) starts at
 * rx, ry. Returns the glyphs read ("" when no count is drawn), or null when a glyph-shaped
 * blob is left unexplained: a glyph the templates don't match must not shorten the count.
 */
export function readSmallCount(
  image: ImageData,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  scale: number,
  ctx: SmallReadContext = {},
): string | null {
  const all = prepared(scale);
  const known = all.find((p) => p.name === ctx.textSize);
  const sets = known ? [known] : all;
  const patch = new Float64Array(64 * 64);
  const lo = (x: number, y: number) => {
    const j = ((ry + y) * image.width + rx + x) * 4;
    const d = image.data;
    return Math.min(d[j], d[j + 1], d[j + 2]);
  };
  // best template of `p` at left edges x0..x1 and bottom rows b0..b1 (region coordinates)
  const best = (
    p: Prepared,
    x0: number,
    x1: number,
    b0: number,
    b1: number,
  ) => {
    const h = p.height;
    let r = { glyph: "", x: 0, b: 0, w: 0, score: -1 };
    for (let b = b0; b <= b1; b++) {
      const top = b - h + 1;
      if (ry + top < 0 || ry + b >= image.height) continue;
      for (let x = x0; x <= x1; x++) {
        for (const t of p.templates) {
          if (rx + x < 0 || rx + x + t.w > image.width) continue;
          for (let y = 0; y < h; y++) {
            for (let k = 0; k < t.w; k++) {
              patch[y * t.w + k] = lo(x + k, top + y);
            }
          }
          const score = correlation(patch, t.t, t.w * h);
          if (score > r.score) r = { glyph: t.glyph, x, b, w: t.w, score };
        }
      }
    }
    return r;
  };
  const first = (p: Prepared) =>
    best(
      p,
      p.startX[0] - 1,
      p.startX[1] + 1,
      p.baseline[0] - 1,
      p.baseline[1] + 1,
    );

  // the text size whose templates fit the first glyph best
  const firsts = sets
    .map((p) => ({ p, c: first(p) }))
    .sort((a, b) => b.c.score - a.c.score);
  const set = firsts[0].p;
  let cur = firsts[0].c;
  if (
    !known &&
    cur.score >= DECISIVE_SCORE &&
    cur.score - (firsts[1]?.c.score ?? 0) >= DECISIVE_MARGIN
  ) {
    ctx.textSize = set.name;
  }

  const gapSlack = Math.max(3, Math.round(set.height / 4));
  let text = "";
  const spans: Array<{ x: number; w: number; b: number }> = [];
  const startX = Math.min(...sets.map((p) => p.startX[0])) - 1;
  let nextX = startX;
  let baseline = set.baseline[1];
  while (cur.score >= MIN_SCORE && text.length < MAX_GLYPHS) {
    text += cur.glyph;
    spans.push({ x: cur.x, w: cur.w, b: cur.b });
    // templates carry a 1 px margin on each side; glyphs sit ~1 px apart
    nextX = cur.x + cur.w - 2;
    baseline = cur.b;
    // gaps widen with the text size, and after a "1" (up to 4 px at very large text)
    cur = best(set, nextX, nextX + gapSlack, baseline - 1, baseline + 1);
  }

  // Every outlined, digit-sized blob on the count's line, from its start to just past what
  // was read, must lie within a glyph read, inside its rows. Otherwise a glyph was
  // missed (a digit after art broke the match, a "K" or decimal point the set lacks) or
  // misread (the stem of a "K" taken for a "1", a large digit matched by a smaller text
  // size's template), and the count would come out short or wrong.
  const sizes = text ? [set] : sets;
  const digitH = Math.max(...sizes.map((p) => p.height - 2));
  const minH = Math.min(...sizes.map((p) => p.height - 2)) * 0.5;
  const boxes: Box[] = [];
  extractGlyphs(image, rx, ry, rw, rh, boxes, scale);
  const unread = boxes.some(
    (b) =>
      b.x >= (spans[0]?.x ?? startX) - 1 &&
      // a missed glyph starts where the next one was looked for; with none read, anywhere a
      // count could start
      b.x <= (text ? nextX + gapSlack + 3 : nextX + digitH) &&
      // centred on the rows of the glyphs read (templates span ascenders to descenders)
      (!text ||
        Math.abs(b.y + b.h / 2 - (baseline - set.height / 2)) <=
          set.height / 2) &&
      b.h >= minH &&
      b.h <= digitH * 1.4 &&
      b.w <= digitH &&
      b.outline! >= UNREAD_OUTLINE &&
      !spans.some(
        (sp) =>
          b.x >= sp.x - 1 &&
          b.x + b.w <= sp.x + sp.w + 1 &&
          // within the template's rows (1 px slack), and no taller than a glyph of its size
          b.y >= sp.b - set.height &&
          b.y + b.h - 1 <= sp.b + 1 &&
          b.h <= set.height - 2,
      ),
  );
  return unread ? null : text;
}

/** Pearson correlation of the first n values. */
function correlation(a: Float64Array, b: Float64Array, n: number): number {
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}
