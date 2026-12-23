/*!
 * Stash reader: based on poe2-stash-tracker by Payton (turlockmike), used under the MIT
 * License. https://github.com/turlockmike/poe2-stash-tracker
 * Its frame templates and original tab layouts are included (as frames.json and, since
 * revised, layouts.json); see THIRD_PARTY_NOTICES.md beside this file for details.
 *
 * Copyright (c) 2026 Payton
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this
 * software and associated documentation files (the "Software"), to deal in the Software
 * without restriction, including without limitation the rights to use, copy, modify, merge,
 * publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons
 * to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
 * INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
 * PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
 * FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 * OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
 * DEALINGS IN THE SOFTWARE.
 */

// Reads PoE 2 fixed-layout stash tabs (Currency, Essence, ...) from a game screenshot.
//  1. The stash panel never moves, so each tab's cells are checked where they always are:
//     the frame ring is template-matched at each stored cell position (interior masked, so
//     item icons don't matter), and the tab whose cells are visible is the one open.
//  2. If no tab clearly matches (cells covered by a tooltip, a patch moved things, an
//     unsupported tab), the whole panel is searched for frames instead, and the stored layout
//     whose offsets best land on the found cells is used.
//  3. Stack counts are read from each cell's top-left corner by matching white glyphs against
//     digit templates.
// All constants are for 2560x1440 at the default UI scale. The game scales its UI with the
// window height, so other heights are handled by finding cells on a copy of the panel
// scaled to 1440 px tall, then reading stack counts from the original pixels (digits blur
// too much when resized).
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
  DECIMAL_POINT,
  DIGIT_W,
  extractGlyphs,
  matchDigit,
  MAX_TEXT_SCALE,
  type GrayImage,
} from "./glyphs";
import { readSmallCount, type SmallReadContext } from "./small-digits";

// Frame templates are matched on a ring: from RING px inside the template's edge out to the
// template's `margin`. The margin is the tab's background around the frame, which differs
// between tabs and has changed with a game update, so it isn't matched.
const RING = 12;
const CELL_THRESHOLD = 0.85; // TM_CCORR_NORMED score for a frame hit
// Once the layout is known, a slot whose frame was missed is re-checked at its expected
// position with this looser threshold (dim frames at the panel edge score ~0.84). A tooltip
// over a cell wipes out its frame entirely, so covered cells still fail this.
const RECHECK_THRESHOLD = 0.8;
const RECHECK_SLACK = 3; // px
const PANEL_WIDTH = 900; // the stash panel lives at the left of the screen
const REF_HEIGHT = 1440; // window height all constants are measured at

/** Game window height relative to 1440 px: the factor the UI is drawn at. */
export function screenScale(image: { height: number }): number {
  return image.height / REF_HEIGHT;
}
// The stash panel never moves, so each layout's cells are checked where they always are
// (within FIXED_SLACK px; calibrated cells land exactly, a few old ones a pixel off). A tab is
// first screened on PROBE_CELLS spread-out cells; only plausible ones are checked in full.
// Covered, patched or unknown tabs fall back to searching the whole panel.
const FIXED_SLACK = 1;
const PROBE_CELLS = 8;
// Every layout's cells lie between y=183 and y=997 at 2560x1440; matching only this band
// (with margin) skips the tab bar and the area below the stash.
const GRID_TOP = 150;
const GRID_BOTTOM = 1110;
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
  /** where the layout's (0,0) sits on screen; the stash panel doesn't move */
  origin?: [number, number];
  /** frame size of each signature cell, in signature order */
  sizes?: number[];
}

interface FrameTemplate {
  size: number;
  /** px of tab background around the frame, left out of the ring */
  margin: number;
  mat: any;
  mask: any;
  /** the ring without its top-left corner, where some tabs draw a category badge */
  maskNoCorner: any;
  /** float template with its masked-out middle zeroed, for unmasked correlation */
  ring: any;
  /** sum of squared template values over the ring */
  ringEnergy: number;
  width: number;
  /** ring pixels for direct scoring at one position: offsets, values, in-corner flags */
  ringDx: Int16Array;
  ringDy: Int16Array;
  ringT: Float64Array;
  ringCorner: Uint8Array;
  /** sums of squared template values over the full ring and the ring minus its corner */
  ringTT: number;
  ringTTNoCorner: number;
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
      framesJson as Array<{
        width: number;
        height: number;
        margin: number;
        data: string;
      }>
    ).map((f) => {
      const mat = new cv.Mat(f.height, f.width, cv.CV_8UC1);
      mat.data.set(Buffer.from(f.data, "base64"));
      const mask = new cv.Mat(f.height, f.width, cv.CV_8UC1, new cv.Scalar(0));
      const outer = mask.roi(
        new cv.Rect(
          f.margin,
          f.margin,
          f.width - 2 * f.margin,
          f.height - 2 * f.margin,
        ),
      );
      outer.setTo(new cv.Scalar(255));
      outer.delete();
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
      const ring = new cv.Mat();
      mat.convertTo(ring, cv.CV_32F);
      const unit = new cv.Mat();
      mask.convertTo(unit, cv.CV_32F, 1 / 255);
      cv.multiply(ring, unit, ring);
      unit.delete();
      let ringEnergy = 0;
      const rd = ring.data32F as Float32Array;
      for (const v of rd) ringEnergy += v * v;
      // the same ring as a pixel list, for scoring single positions without OpenCV
      const cw = Math.round(f.width * 0.4);
      const ch = Math.round(f.height * 0.4);
      const tpl = Buffer.from(f.data, "base64");
      const dxs: number[] = [];
      const dys: number[] = [];
      const ts: number[] = [];
      const inCorner: number[] = [];
      let ringTT = 0;
      let ringTTNoCorner = 0;
      for (let y = f.margin; y < f.height - f.margin; y++) {
        for (let x = f.margin; x < f.width - f.margin; x++) {
          const inner =
            x >= RING && x < f.width - RING && y >= RING && y < f.height - RING;
          if (inner) continue;
          const t = tpl[y * f.width + x];
          const c = x < cw && y < ch ? 1 : 0;
          dxs.push(x);
          dys.push(y);
          ts.push(t);
          inCorner.push(c);
          ringTT += t * t;
          if (!c) ringTTNoCorner += t * t;
        }
      }
      return {
        size: f.height,
        margin: f.margin,
        width: f.width,
        mat,
        mask,
        maskNoCorner,
        ring,
        ringEnergy,
        ringDx: Int16Array.from(dxs),
        ringDy: Int16Array.from(dys),
        ringT: Float64Array.from(ts),
        ringCorner: Uint8Array.from(inCorner),
        ringTT,
        ringTTNoCorner,
      };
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
    const scale = screenScale(image);
    const gray = toGray(image);
    // layout coordinates (at 1440 px) to game window coordinates
    const px = (v: number) => Math.round(v * scale);
    const small: SmallReadContext = {}; // the text size, once a count shows it
    const fixed = this.readFixed(gray);
    if (fixed) {
      const { layout, seen, hits } = fixed;
      const [dx, dy] = layout.origin!;
      const slots = layout.signature.map(([rx, ry], i): StashSlot => {
        const key = `${rx},${ry}`;
        const x = rx + dx;
        const y = ry + dy;
        // a slot whose frame wasn't seen is covered (tooltip, cursor item): don't guess
        const read = seen[i] ? this.readCount(image, x, y, scale, small) : null;
        return {
          key,
          name: layout.slots[key] ?? null,
          count: read ? read.count : null,
          ...(read && read.count === null ? { unreadable: true } : {}),
          ...(read?.approx ? { approx: true } : {}),
          x: px(x),
          y: px(y),
        };
      });
      return {
        tab: layout.name,
        score: hits / layout.signature.length,
        precision: 1,
        cellsDetected: hits,
        method: "fixed",
        scale,
        slots,
        elapsed: performance.now() - started,
      };
    }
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
        // a slot whose frame wasn't seen is covered (tooltip, cursor item): don't guess
        const read = seen ? this.readCount(image, x, y, scale, small) : null;
        slots.push({
          key,
          name: layout.slots[key] ?? null,
          count: read ? read.count : null,
          ...(read && read.count === null ? { unreadable: true } : {}),
          ...(read?.approx ? { approx: true } : {}),
          x: px(x),
          y: px(y),
        });
      }
    }
    src?.delete();
    return {
      tab: match ? match.layout.name : null,
      score: match ? match.recall : 0,
      precision: match ? match.precision : 0,
      cellsDetected: cells.length,
      method: "search",
      scale,
      slots,
      elapsed: performance.now() - started,
    };
  }

  /**
   * Identify the tab by checking layouts at their fixed screen positions. Returns the
   * layout and which of its cells are visible, or null when no layout is clearly on screen.
   */
  readFixed(
    gray: GrayImage,
  ): { layout: StashLayout; seen: boolean[]; hits: number } | null {
    const visible = (layout: StashLayout, i: number) => {
      const [rx, ry] = layout.signature[i];
      const x = rx + layout.origin![0];
      const y = ry + layout.origin![1];
      return (
        this.cellScore(gray, x, y, layout.sizes![i], FIXED_SLACK) >=
          RECHECK_THRESHOLD && hasDarkMargin(gray, x, y)
      );
    };
    const results: Array<{
      layout: StashLayout;
      seen: boolean[];
      hits: number;
    }> = [];
    for (const layout of LAYOUTS) {
      if (!layout.origin || !layout.sizes) continue;
      const n = layout.signature.length;
      const seen = new Array<boolean | undefined>(n);
      // screen on a few spread-out cells before checking them all
      const probe = Math.min(PROBE_CELLS, n);
      let probeHits = 0;
      for (let k = 0; k < probe; k++) {
        const i = Math.floor((k * n) / probe);
        seen[i] = visible(layout, i);
        if (seen[i]) probeHits++;
      }
      if (probeHits * 2 < probe) continue;
      let hits = 0;
      for (let i = 0; i < n; i++) {
        seen[i] ??= visible(layout, i);
        if (seen[i]) hits++;
      }
      if (hits / n >= MIN_LAYOUT_SCORE) {
        results.push({ layout, seen: seen as boolean[], hits });
      }
    }
    // most visible cells wins: a smaller layout whose cells all lie inside a bigger one
    // shown on screen matches fully too, but the bigger one has more; ties go to the
    // layout with fewer cells unaccounted for
    results.sort(
      (a, b) =>
        b.hits - a.hits ||
        b.hits / b.layout.signature.length - a.hits / a.layout.signature.length,
    );
    return results[0] ?? null;
  }

  /**
   * Masked TM_CCORR_NORMED of one frame style at one cell, computed directly over the ring's
   * pixels: the best of the full ring and the ring without its top-left corner (where some
   * tabs draw a badge), over every position within `slack` px.
   */
  cellScore(
    gray: GrayImage,
    x: number,
    y: number,
    size: number,
    slack: number,
  ) {
    const t = this.frames.find((f) => f.size === size)!;
    let best = 0;
    if (
      x - slack < 0 ||
      y - slack < 0 ||
      x + slack + t.width > gray.width ||
      y + slack + t.size > gray.height
    ) {
      return best;
    }
    const n = t.ringT.length;
    const off = new Int32Array(n);
    for (let k = 0; k < n; k++) off[k] = t.ringDy[k] * gray.width + t.ringDx[k];
    const d = gray.data;
    for (let py = y - slack; py <= y + slack; py++) {
      for (let px = x - slack; px <= x + slack; px++) {
        const base = py * gray.width + px;
        let num = 0;
        let ii = 0;
        let numC = 0;
        let iiC = 0;
        for (let k = 0; k < n; k++) {
          const v = d[base + off[k]];
          const tv = t.ringT[k];
          num += v * tv;
          ii += v * v;
          if (t.ringCorner[k]) {
            numC += v * tv;
            iiC += v * v;
          }
        }
        if (ii > 0) best = Math.max(best, num / Math.sqrt(ii * t.ringTT));
        const iiN = ii - iiC;
        if (iiN > 0) {
          best = Math.max(
            best,
            (num - numC) / Math.sqrt(iiN * t.ringTTNoCorner),
          );
        }
      }
    }
    return best;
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

  /**
   * Top-left corners of every cell frame in the stash panel, sorted row-major.
   *
   * Scores are OpenCV's masked TM_CCORR_NORMED, computed in two fast parts instead of one slow
   * masked call (masked matching can't use OpenCV's fast path): the correlation with the
   * template's masked-out middle set to zero, divided by the image energy under the ring,
   * which an integral image of squared pixels gives in O(1) per position.
   */
  detectCells(gray: GrayImage): Array<[number, number]> {
    const panelW = Math.min(PANEL_WIDTH, gray.width);
    const top = Math.min(GRID_TOP, gray.height);
    const bandH = Math.min(GRID_BOTTOM, gray.height) - top;
    if (bandH <= 0) return [];
    const src = grayMat(gray);
    const band = src.roi(new cv.Rect(0, top, panelW, bandH));
    const bandF = new cv.Mat();
    band.convertTo(bandF, cv.CV_32F);
    band.delete();
    src.delete();

    // integral image of squared pixels: sq[(y)*(W+1)+x] = sum over [0,x) x [0,y)
    const W1 = panelW + 1;
    const sq = new Float64Array(W1 * (bandH + 1));
    for (let y = 0; y < bandH; y++) {
      let row = 0;
      const g = (y + top) * gray.width;
      for (let x = 0; x < panelW; x++) {
        const v = gray.data[g + x];
        row += v * v;
        sq[(y + 1) * W1 + x + 1] = sq[y * W1 + x + 1] + row;
      }
    }
    // best score per position across all frame styles, and the frame size that produced it
    const resW = panelW;
    const best = new Float32Array(resW * bandH);
    const bestSize = new Int32Array(resW * bandH);
    const res = new cv.Mat();
    for (const t of this.frames) {
      cv.matchTemplate(bandF, t.ring, res, cv.TM_CCORR);
      // read the Mat's size once: each property access crosses into wasm
      const rows: number = res.rows;
      const cols: number = res.cols;
      const r = res.data32F as Float32Array;
      // ring energy = outer box - inner box, from the four corners of each
      const ow = t.width - 2 * t.margin;
      const oh = (t.size - 2 * t.margin) * W1;
      const oo = t.margin * W1 + t.margin;
      const iw = t.width - 2 * RING;
      const ih = (t.size - 2 * RING) * W1;
      const io = RING * W1 + RING;
      for (let y = 0; y < rows; y++) {
        const rowR = y * cols;
        const rowB = y * resW;
        for (let x = 0, k = y * W1; x < cols; x++, k++) {
          const num = r[rowR + x];
          if (num <= 0) continue;
          const o = k + oo;
          const j = k + io;
          const energy =
            sq[o + oh + ow] -
            sq[o + ow] -
            sq[o + oh] +
            sq[o] -
            (sq[j + ih + iw] - sq[j + iw] - sq[j + ih] + sq[j]);
          if (energy <= 0) continue;
          const v = num / Math.sqrt(energy * t.ringEnergy);
          if (v > best[rowB + x]) {
            best[rowB + x] = v;
            bestSize[rowB + x] = t.size;
          }
        }
      }
    }
    res.delete();
    bandF.delete();

    const cands: Array<[number, number, number, number]> = [];
    for (let y = 0; y < bandH; y++) {
      for (let x = 0; x < resW; x++) {
        const v = best[y * resW + x];
        if (v >= CELL_THRESHOLD) {
          cands.push([v, x, y + top, bestSize[y * resW + x]]);
        }
      }
    }
    return selectCells(gray, cands).map(([x, y]) => [x, y]);
  }

  /** Stack count drawn in a cell: 0 if none, null if the digits can't be read. */
  /** `x`, `y`: cell origin in layout coordinates (at 1440 px). */
  readCount(
    image: ImageData,
    x: number,
    y: number,
    scale = 1,
    small: SmallReadContext = {},
  ): { count: number | null; approx: boolean } {
    const rx = Math.round((x + 8) * scale);
    const ry = Math.round((y + 8) * scale);
    const rw = Math.round(64 * scale);
    // tall enough for counts at the largest text size
    const rh = Math.round(34 * MAX_TEXT_SCALE * scale);
    if (scale < 1) {
      // digits are too small to cut out cleanly: match templates in place
      const text = readSmallCount(image, rx, ry, rw, rh, scale, small);
      return text === null ? { count: null, approx: false } : parseCount(text);
    }
    const glyphs = extractGlyphs(image, rx, ry, rw, rh, undefined, scale);
    if (!glyphs.length) return { count: 0, approx: false };
    let text = "";
    for (const g of glyphs) {
      if (g === DECIMAL_POINT) {
        text += ".";
        continue;
      }
      const m = matchDigit(g, this.digits);
      if (!m || m.score < 0.5) return { count: null, approx: false };
      text += m.digit;
    }
    return parseCount(text);
  }
}

/** Count from the glyphs read; "" is an empty cell. */
function parseCount(text: string): { count: number | null; approx: boolean } {
  if (!text) return { count: 0, approx: false };
  // no count is drawn as "0" or with a leading zero: a misread
  if (text.startsWith("0")) return { count: null, approx: false };
  // large stacks are drawn truncated to the hundred, e.g. "21.6K" for 21,600-21,699, or
  // "19K" when the hundreds digit is zero; any other decimal point makes it unreadable
  const k = /^(\d+(?:\.\d)?)K$/.exec(text);
  if (k) return { count: Math.round(Number(k[1]) * 1000), approx: true };
  return { count: /^\d+$/.test(text) ? Number(text) : null, approx: false };
}

export { DIGIT_W, DIGIT_H };

/**
 * Pick cells from [score, x, y, frame size] candidates: strongest first, skipping anything
 * closer than 60% of the smaller frame to a kept cell (cell pitch is never under 72 px), and
 * keeping only positions with a dark margin inside the frame.
 */
function selectCells(
  gray: GrayImage,
  cands: Array<[number, number, number, number]>,
): Array<[number, number, number]> {
  cands.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
  const keep: Array<[number, number, number]> = [];
  for (const [, x, y, s] of cands) {
    const clear = keep.every(
      ([kx, ky, ks]) =>
        Math.max(Math.abs(x - kx), Math.abs(y - ky)) >
        Math.floor(Math.min(s, ks) * 0.6),
    );
    if (clear && hasDarkMargin(gray, x, y)) keep.push([x, y, s]);
  }
  keep.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  return keep;
}

function grayMat(gray: GrayImage): any {
  const src = new cv.Mat(gray.height, gray.width, cv.CV_8UC1);
  src.data.set(gray.data);
  return src;
}

/**
 * Grayscale copy of the stash panel (the left PANEL_WIDTH px at 1440 px), scaled to 1440 px
 * tall so layout coordinates apply at any window height.
 */
export function toGray(image: ImageData): GrayImage {
  const scale = screenScale(image);
  const width = Math.min(Math.round(PANEL_WIDTH * scale), image.width);
  const out = new Uint8Array(width * image.height);
  const d = image.data;
  for (let y = 0; y < image.height; y++) {
    let i = y * width;
    let j = y * image.width * 4;
    for (let x = 0; x < width; x++, i++, j += 4) {
      // BGRA; same weights as OpenCV's BGR2GRAY
      out[i] = Math.round(0.114 * d[j] + 0.587 * d[j + 1] + 0.299 * d[j + 2]);
    }
  }
  const gray = { width, height: image.height, data: out };
  if (scale === 1) return gray;
  const src = grayMat(gray);
  const dst = new cv.Mat();
  const size = new cv.Size(Math.round(width / scale), REF_HEIGHT);
  // linear when enlarging: cubic and Lanczos overshoot thin frame edges and pull faint
  // frames under the threshold; area averaging when shrinking
  const interp = scale < 1 ? cv.INTER_LINEAR : cv.INTER_AREA;
  cv.resize(src, dst, size, 0, 0, interp);
  const scaled = {
    width: dst.cols,
    height: dst.rows,
    data: new Uint8Array(dst.data),
  };
  src.delete();
  dst.delete();
  return scaled;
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
  // 25th percentile of the margin band (numpy-style linear interpolation), via a histogram:
  // this runs for hundreds of candidate positions per read, so avoid building and sorting arrays
  const hist = HIST;
  hist.fill(0);
  let n = 0;
  for (let cy = 0; cy < h; cy++) {
    const row = (y0 + cy) * gray.width + x0;
    if (cy < 5 || cy >= h - 5) {
      for (let cx = 0; cx < w; cx++) hist[gray.data[row + cx]]++;
      n += w;
    }
    // left and right bands (the corners are counted twice, as before)
    for (let cx = 0; cx < 5; cx++) hist[gray.data[row + cx]]++;
    for (let cx = w - 5; cx < w; cx++) hist[gray.data[row + cx]]++;
    n += 10;
  }
  const idx = ((n - 1) * 25) / 100;
  const lo = valueAtRank(hist, Math.floor(idx));
  const hi = valueAtRank(hist, Math.ceil(idx));
  return lo + (hi - lo) * (idx - Math.floor(idx)) <= limit;
}

const HIST = new Uint32Array(256);

/** The value at 0-based position `rank` in the sorted pixels a histogram counts. */
function valueAtRank(hist: Uint32Array, rank: number): number {
  let seen = 0;
  for (let v = 0; v < 256; v++) {
    seen += hist[v];
    if (seen > rank) return v;
  }
  return 255;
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
    // the anchor that won may itself be a few px off (any offset within the tolerance
    // scores the same): centre the layout on the median residual of the cells it matches
    const rdx: number[] = [];
    const rdy: number[] = [];
    for (const [rx, ry] of sig) {
      const c = cells.find(
        ([cx, cy]) =>
          Math.abs(rx + best.dx - cx) <= tol &&
          Math.abs(ry + best.dy - cy) <= tol,
      );
      if (c) {
        rdx.push(c[0] - rx - best.dx);
        rdy.push(c[1] - ry - best.dy);
      }
    }
    best.dx += median(rdx);
    best.dy += median(rdy);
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

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
