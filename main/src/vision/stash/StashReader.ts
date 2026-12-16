// Reads PoE 2 fixed-layout stash tabs (Currency, Essence, ...) from a game screenshot.
//
// Ported from poe2-stash-tracker by turlockmike (MIT): https://github.com/turlockmike/poe2-stash-tracker
//  1. Cells are found by template-matching the ornamental frame ring (interior masked, so item
//     icons don't matter).
//  2. The set of cell offsets is the tab's fingerprint; the open tab is the stored layout whose
//     offsets best land on detected cells.
//  3. Stack counts are read from each cell's top-left corner by matching white glyphs against
//     digit templates.
// All constants are for 2560x1440 at the default UI scale.
import { cv } from "../wasm-bindings";
import type { ImageData } from "../utils";
import type {
  StashReadResult,
  StashReadSlot as StashSlot,
} from "../../../../ipc/types";
export type { StashReadResult, StashSlot };
import { STASH_TAB_TYPES } from "../../../../ipc/stash-tab-types";
import framesJson from "./assets/frames.json";
import layoutsJson from "./assets/layouts.json";
import digitsJson from "./assets/digits.json";
import {
  DIGIT_H,
  DIGIT_W,
  extractGlyphs,
  matchDigit,
  type GrayImage,
} from "./glyphs";

const RING = 12; // frame ring thickness used for matching
const CELL_THRESHOLD = 0.85; // TM_CCORR_NORMED score for a frame hit
// Once the layout is known, a slot whose frame was missed is re-checked at its expected
// position with this looser threshold (dim frames at the panel edge score ~0.84). A tooltip
// over a cell wipes out its frame entirely, so covered cells still fail this.
const RECHECK_THRESHOLD = 0.8;
const RECHECK_SLACK = 3; // px
const PANEL_WIDTH = 900; // the stash panel lives at the left of the screen
const LAYOUT_TOLERANCE = 6; // px slack when matching layout offsets
export const MIN_LAYOUT_SCORE = 0.8; // recall needed to trust an unobstructed layout match
// a partly covered tab (tooltip) is accepted with less recall if the match is unambiguous
const MIN_PARTIAL_SCORE = 0.4;
const MIN_PARTIAL_PRECISION = 0.9;
const MIN_PARTIAL_MARGIN = 0.2;

export interface StashLayout {
  name: string;
  resolution: [number, number];
  signature: Array<[number, number]>;
  slots: Record<string, string>;
}

interface FrameTemplate {
  size: number;
  mat: any;
  mask: any;
  /** the ring without its top-left corner, where some tabs draw a category badge */
  maskNoCorner: any;
}

const LAYOUTS = layoutsJson as unknown as StashLayout[];

export class StashReader {
  private constructor(
    private readonly frames: FrameTemplate[],
    private readonly digits: Map<string, Uint8Array>,
  ) {}

  static create(): StashReader {
    const known = new Set<string>(STASH_TAB_TYPES);
    const missing = LAYOUTS.filter((l) => !known.has(l.name)).map(
      (l) => l.name,
    );
    if (missing.length || LAYOUTS.length !== known.size) {
      throw new Error(
        `ipc/stash-tab-types.ts is out of sync with layouts.json (${missing.join(", ")})`,
      );
    }
    const frames = (
      framesJson as Array<{ width: number; height: number; data: string }>
    ).map((f) => {
      const mat = new cv.Mat(f.height, f.width, cv.CV_8UC1);
      mat.data.set(Buffer.from(f.data, "base64"));
      const mask = new cv.Mat(
        f.height,
        f.width,
        cv.CV_8UC1,
        new cv.Scalar(255),
      );
      const inner = mask.roi(
        new cv.Rect(RING, RING, f.width - 2 * RING, f.height - 2 * RING),
      );
      inner.setTo(new cv.Scalar(0));
      inner.delete();
      const maskNoCorner = mask.clone();
      const corner = maskNoCorner.roi(
        new cv.Rect(
          0,
          0,
          Math.round(f.width * 0.4),
          Math.round(f.height * 0.4),
        ),
      );
      corner.setTo(new cv.Scalar(0));
      corner.delete();
      return { size: f.height, mat, mask, maskNoCorner };
    });
    const digits = new Map<string, Uint8Array>();
    for (const [d, b64] of Object.entries(
      digitsJson as Record<string, string>,
    )) {
      digits.set(d, new Uint8Array(Buffer.from(b64, "base64")));
    }
    return new StashReader(frames, digits);
  }

  /** `image` is BGRA, as returned by OverlayController.screenshot(). */
  read(image: ImageData): StashReadResult {
    const started = performance.now();
    const gray = toGray(image);
    const cells = this.detectCells(gray);
    const match = identifyLayout(cells);
    const slots: StashSlot[] = [];
    let src: any = null;
    if (match) {
      const { layout, dx, dy } = match;
      for (const [rx, ry] of layout.signature) {
        const key = `${rx},${ry}`;
        const x = rx + dx;
        const y = ry + dy;
        let seen = isDetected(cells, x, y);
        if (!seen) {
          src ??= grayMat(gray);
          seen =
            this.frameScoreAt(src, x, y) >= RECHECK_THRESHOLD &&
            hasDarkMargin(gray, x, y);
        }
        slots.push({
          key,
          name: layout.slots[key] ?? null,
          // a slot whose frame wasn't seen is covered (tooltip, cursor item): don't guess
          count: seen ? this.readCount(image, x, y) : null,
          x,
          y,
        });
      }
    }
    src?.delete();
    return {
      tab: match ? match.layout.name : null,
      score: match ? match.recall : 0,
      precision: match ? match.precision : 0,
      cellsDetected: cells.length,
      slots,
      elapsed: performance.now() - started,
    };
  }

  /** Best frame score (any frame style) within RECHECK_SLACK px of a cell origin. */
  frameScoreAt(src: any, x: number, y: number): number {
    let best = 0;
    for (const t of this.frames) {
      const x0 = x - RECHECK_SLACK;
      const y0 = y - RECHECK_SLACK;
      const w = t.size + 2 * RECHECK_SLACK;
      if (x0 < 0 || y0 < 0 || x0 + w > src.cols || y0 + w > src.rows) continue;
      const roi = src.roi(new cv.Rect(x0, y0, w, w));
      const res = new cv.Mat();
      for (const mask of [t.mask, t.maskNoCorner]) {
        cv.matchTemplate(roi, t.mat, res, cv.TM_CCORR_NORMED, mask);
        best = Math.max(best, cv.minMaxLoc(res).maxVal as number);
      }
      res.delete();
      roi.delete();
    }
    return best;
  }

  /** Top-left corners of every cell frame in the stash panel, sorted row-major. */
  detectCells(gray: GrayImage): Array<[number, number]> {
    const panelW = Math.min(PANEL_WIDTH, gray.width);
    const src = new cv.Mat(gray.height, gray.width, cv.CV_8UC1);
    src.data.set(gray.data);
    const panel = src.roi(new cv.Rect(0, 0, panelW, gray.height));

    // best score per position across all frame styles, and the frame size that produced it
    let best: Float32Array | null = null;
    let bestSize: Int32Array | null = null;
    let resW = 0;
    let resH = 0;
    const res = new cv.Mat();
    for (const t of this.frames) {
      cv.matchTemplate(panel, t.mat, res, cv.TM_CCORR_NORMED, t.mask);
      if (!best) {
        // the smallest template gives the largest result; size buffers to the first result
        // and only compare inside each result's bounds
        resW = panelW;
        resH = gray.height;
        best = new Float32Array(resW * resH);
        bestSize = new Int32Array(resW * resH);
      }
      const r = res.data32F as Float32Array;
      for (let y = 0; y < res.rows; y++) {
        for (let x = 0; x < res.cols; x++) {
          const v = r[y * res.cols + x];
          const i = y * resW + x;
          if (v > best[i]) {
            best[i] = v;
            bestSize![i] = t.size;
          }
        }
      }
    }
    res.delete();
    panel.delete();
    src.delete();
    if (!best) return [];

    const cands: Array<[number, number, number, number]> = [];
    for (let y = 0; y < resH; y++) {
      for (let x = 0; x < resW; x++) {
        const v = best[y * resW + x];
        if (v >= CELL_THRESHOLD) cands.push([v, x, y, bestSize![y * resW + x]]);
      }
    }
    cands.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);

    const keep: Array<[number, number, number]> = [];
    for (const [, x, y, s] of cands) {
      // suppress anything closer than 60% of the smaller frame (cell pitch is never under 72 px)
      const clear = keep.every(
        ([kx, ky, ks]) =>
          Math.max(Math.abs(x - kx), Math.abs(y - ky)) >
          Math.floor(Math.min(s, ks) * 0.6),
      );
      if (clear && hasDarkMargin(gray, x, y)) keep.push([x, y, s]);
    }
    keep.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    return keep.map(([x, y]) => [x, y]);
  }

  readCount(image: ImageData, x: number, y: number): number | null {
    const glyphs = extractGlyphs(image, x + 8, y + 8, 64, 34);
    if (!glyphs.length) return 0;
    let text = "";
    for (const g of glyphs) {
      const m = matchDigit(g, this.digits);
      if (!m || m.score < 0.5) return null;
      text += m.digit;
    }
    // large stacks are drawn abbreviated, e.g. "19K" for 19,000-19,999: count the thousands
    const k = /^(\d+)K$/.exec(text);
    if (k) return Number(k[1]) * 1000;
    return /^\d+$/.test(text) ? Number(text) : null;
  }
}

export { DIGIT_W, DIGIT_H };

function grayMat(gray: GrayImage): any {
  const src = new cv.Mat(gray.height, gray.width, cv.CV_8UC1);
  src.data.set(gray.data);
  return src;
}

export function toGray(image: ImageData): GrayImage {
  const out = new Uint8Array(image.width * image.height);
  const d = image.data;
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    // BGRA; same weights as OpenCV's BGR2GRAY
    out[i] = Math.round(0.114 * d[j] + 0.587 * d[j + 1] + 0.299 * d[j + 2]);
  }
  return { width: image.width, height: image.height, data: out };
}

/** Real cells have a near-black margin just inside the frame; frame-like background art
 * does not. Uses the 25th percentile so icons spilling into the margin don't disqualify. */
function hasDarkMargin(
  gray: GrayImage,
  x: number,
  y: number,
  limit = 20,
): boolean {
  const x0 = x + RING;
  const y0 = y + RING;
  const x1 = Math.min(x + 73, gray.width);
  const y1 = Math.min(y + 73, gray.height);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 20 || h < 20) return false;
  const px: number[] = [];
  const at = (cx: number, cy: number) =>
    gray.data[(y0 + cy) * gray.width + x0 + cx];
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < w; cx++) {
      if (cy < 5 || cy >= h - 5) px.push(at(cx, cy));
    }
  }
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < 5; cx++) px.push(at(cx, cy));
    for (let cx = w - 5; cx < w; cx++) px.push(at(cx, cy));
  }
  px.sort((a, b) => a - b);
  return percentile(px, 25) <= limit;
}

function percentile(sorted: number[], p: number): number {
  // numpy's default (linear interpolation)
  const idx = ((sorted.length - 1) * p) / 100;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export interface LayoutMatch {
  layout: StashLayout;
  /** share of the layout's cells that were detected */
  recall: number;
  /** share of detected cells that the layout explains */
  precision: number;
  dx: number;
  dy: number;
}

/** Best placement of every stored layout on the detected cells, best recall first. */
export function rankLayouts(cells: Array<[number, number]>): LayoutMatch[] {
  if (!cells.length) return [];
  const tol = LAYOUT_TOLERANCE;
  const pad = tol + 1;
  const W = Math.max(...cells.map((c) => c[0])) + pad * 2 + 1;
  const H = Math.max(...cells.map((c) => c[1])) + pad * 2 + 1;
  const present = new Uint8Array(W * H);
  for (const [x, y] of cells) {
    for (let yy = y + pad - tol; yy <= y + pad + tol; yy++) {
      present.fill(1, yy * W + x + pad - tol, yy * W + x + pad + tol + 1);
    }
  }
  const ranked: LayoutMatch[] = [];
  for (const layout of LAYOUTS) {
    const sig = layout.signature;
    let best = { hit: -1, dx: 0, dy: 0 };
    const tried = new Set<number>();
    // Anchor every reference cell on every detection, so the match survives any part of the
    // grid (including the top-left cell) being hidden by a tooltip.
    for (const [ax, ay] of cells) {
      for (const [ox, oy] of sig) {
        const dx = ax - ox;
        const dy = ay - oy;
        const id = (dx + 4096) * 8192 + dy + 4096;
        if (tried.has(id)) continue;
        tried.add(id);
        let hit = 0;
        for (const [rx, ry] of sig) {
          const sx = rx + dx + pad;
          const sy = ry + dy + pad;
          if (sx >= 0 && sx < W && sy >= 0 && sy < H)
            hit += present[sy * W + sx];
        }
        if (hit > best.hit) best = { hit, dx, dy };
      }
    }
    const explained = cells.filter(([cx, cy]) =>
      sig.some(
        ([rx, ry]) =>
          Math.abs(rx + best.dx - cx) <= tol &&
          Math.abs(ry + best.dy - cy) <= tol,
      ),
    ).length;
    ranked.push({
      layout,
      recall: best.hit / sig.length,
      precision: explained / cells.length,
      dx: best.dx,
      dy: best.dy,
    });
  }
  return ranked.sort((a, b) => b.recall - a.recall);
}

/**
 * Pick the open tab. A clear view needs MIN_LAYOUT_SCORE recall. A partly covered view
 * (tooltip) is still accepted when the layout explains nearly every visible cell and clearly
 * beats every other layout.
 */
export function identifyLayout(
  cells: Array<[number, number]>,
): LayoutMatch | null {
  const [best, second] = rankLayouts(cells);
  if (!best) return null;
  if (best.recall >= MIN_LAYOUT_SCORE) return best;
  const margin = best.recall - (second?.recall ?? 0);
  if (
    best.recall >= MIN_PARTIAL_SCORE &&
    best.precision >= MIN_PARTIAL_PRECISION &&
    margin >= MIN_PARTIAL_MARGIN
  ) {
    return best;
  }
  return null;
}

/** Convenience for tools: the best-ranked layout regardless of acceptance. */
export function matchLayout(cells: Array<[number, number]>) {
  const best = rankLayouts(cells)[0];
  return best
    ? { layout: best.layout, score: best.recall, dx: best.dx, dy: best.dy }
    : { layout: null, score: 0, dx: 0, dy: 0 };
}

/** Whether a detected cell lies within the layout tolerance of (x, y). */
function isDetected(
  cells: Array<[number, number]>,
  x: number,
  y: number,
): boolean {
  return cells.some(
    ([cx, cy]) =>
      Math.abs(cx - x) <= LAYOUT_TOLERANCE &&
      Math.abs(cy - y) <= LAYOUT_TOLERANCE,
  );
}
