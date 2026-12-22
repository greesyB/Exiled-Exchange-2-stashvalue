// Diagnostics for the stash reader on one screenshot, for building and checking layouts and
// digit templates. Regression checks belong in the suite (stash-reader.test.ts).
//
//   npm run probe -- <image> [mode]        (from main/; see USAGE below)
import fs from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import * as Bindings from "../../src/vision/wasm-bindings";
import {
  matchLayout,
  rankLayouts,
  StashReader,
  toGray,
  type StashLayout,
} from "../../src/vision/stash/StashReader";
import {
  DECIMAL_POINT,
  DIGIT_H,
  DIGIT_W,
  extractGlyphs,
  type GrayImage,
} from "../../src/vision/stash/glyphs";
import type { ImageData } from "../../src/vision/utils";

const USAGE = `npm run probe -- <image> [mode]

  (no mode)                 the tab and every slot that isn't empty
  --rank                    how well each layout fits the detected cells
  --audit [layout]          layout slots not detected, and detected cells not in the layout
  --raw [layout ox oy]      detected cells by row; with a layout, its cells placed at ox,oy
  --at <x> <y>              frame scores and margin darkness at one cell origin
  --icons <dir>             best two item icons for each detected cell
  --names <layout> <dir>    slots whose best icon isn't the item the layout names
  --glyphs [x,y ...]        glyph boxes of the given slots (default: all with a count)
  --calibrate               find the layout's screen origin and frame sizes. Repeat with more
                            screenshots of the tab to fill in covered cells
  --learn-digits <truth> <out>   digit templates from a JSON of { "x,y": count }
  --add-glyph <x,y> <n> <char>   add the slot's nth glyph (from 0) to digits.json

npm run probe -- --apply-calibration   write the calibrated layouts to layouts.json

Coordinates are for 2560x1440. Icon folders hold PNGs named after items, e.g. Iron_Rune.png.`;

// run.mjs bundles this file to dist/test/
const MAIN = path.join(__dirname, "../..");
const ASSETS = path.join(MAIN, "src/vision/stash/assets");
const LAYOUTS = path.join(ASSETS, "layouts.json");
const DIGITS = path.join(ASSETS, "digits.json");
const CALIBRATION = path.join(__dirname, "calibration.json");

type Calibration = Record<
  string,
  { origin: [number, number]; sizes: Array<number | null> }
>;

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));

function writeJson(file: string, data: unknown) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
  console.log(`wrote ${file}`);
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function loadBGRA(file: string): ImageData {
  const buf = fs.readFileSync(file);
  const img = /\.png$/i.test(file)
    ? PNG.sync.read(buf)
    : jpeg.decode(buf, {
        useTArray: true,
        formatAsRGBA: true,
        maxMemoryUsageInMB: 1024,
      });
  const d = new Uint8Array(img.data);
  for (let i = 0; i < d.length; i += 4) [d[i], d[i + 2]] = [d[i + 2], d[i]];
  return { width: img.width, height: img.height, data: d };
}

// ---- layouts ----

function audit(reader: StashReader, gray: GrayImage, name?: string) {
  const cells = reader.detectCells(gray);
  const ranked = rankLayouts(cells);
  const m = name ? ranked.find((r) => r.layout.name === name) : ranked[0];
  if (!m) fail(name ? `no layout "${name}"` : "no cells detected");
  const { layout, dx, dy } = m;
  console.log(
    `${layout.name} recall ${m.recall.toFixed(2)} precision ${m.precision.toFixed(2)} @${dx},${dy}; detected ${cells.length}, layout ${layout.signature.length}`,
  );
  const near = (ax: number, ay: number, bx: number, by: number) =>
    Math.abs(ax - bx) <= 6 && Math.abs(ay - by) <= 6;
  const src = grayMat(gray);
  for (const [rx, ry] of layout.signature) {
    const x = rx + dx;
    const y = ry + dy;
    if (cells.some(([cx, cy]) => near(cx, cy, x, y))) continue;
    const s = reader.frameScoreAt(src, x, y);
    console.log(
      `  layout slot not detected: ${rx},${ry} @${x},${y} frame ${s.toFixed(3)} ${s >= 0.8 ? "(recheck ok)" : "MISSING"}  ${layout.slots[`${rx},${ry}`] ?? "-"}`,
    );
  }
  src.delete();
  for (const [x, y] of cells) {
    if (!layout.signature.some(([rx, ry]) => near(rx + dx, ry + dy, x, y))) {
      console.log(`  EXTRA cell on screen not in layout: @${x},${y}`);
    }
  }
}

function raw(reader: StashReader, gray: GrayImage, args: string[]) {
  const cells = reader.detectCells(gray);
  const rows = new Map<number, number[]>();
  for (const [x, y] of cells) {
    const row = [...rows.keys()].find((r) => Math.abs(r - y) <= 6) ?? y;
    rows.set(row, [...(rows.get(row) ?? []), x]);
  }
  console.log(`detected ${cells.length}`);
  for (const [y, xs] of rows) console.log(`  y=${y}\t${xs.join(" ")}`);

  const [name, ox = "0", oy = "0"] = args;
  if (!name) return;
  const layout = (readJson(LAYOUTS) as StashLayout[]).find(
    (l) => l.name === name,
  );
  if (!layout) fail(`no layout "${name}"`);
  const named = new Map<number, string[]>();
  for (const [x, y] of layout.signature) {
    const row = y + Number(oy);
    const slot = `${x + Number(ox)}:${layout.slots[`${x},${y}`] ?? "-"}`;
    named.set(row, [...(named.get(row) ?? []), slot]);
  }
  console.log(`layout ${name}`);
  for (const [y, xs] of [...named].sort((a, b) => a[0] - b[0])) {
    console.log(`  y=${y}\t${xs.join(" | ")}`);
  }
}

function at(reader: StashReader, gray: GrayImage, x: number, y: number) {
  const { cv } = Bindings;
  const src = grayMat(gray);
  for (const t of framesOf(reader)) {
    const roi = src.roi(new cv.Rect(x - 10, y - 10, t.size + 20, t.size + 20));
    const res = new cv.Mat();
    cv.matchTemplate(roi, t.mat, res, cv.TM_CCORR_NORMED, t.mask);
    const { maxVal, maxLoc } = cv.minMaxLoc(res);
    console.log(
      `frame ${t.size}: best ${maxVal.toFixed(3)} at ${x - 10 + maxLoc.x},${y - 10 + maxLoc.y}`,
    );
    res.delete();
    roi.delete();
  }
  const score = reader.frameScoreAt(src, x, y);
  console.log(`recheck score (incl. corner mask): ${score.toFixed(3)}`);
  src.delete();
  const margin: number[] = [];
  for (let my = y + 12; my < y + 73; my++) {
    for (let mx = x + 12; mx < x + 73; mx++) {
      const edge = my < y + 17 || my >= y + 68 || mx < x + 17 || mx >= x + 68;
      if (edge) margin.push(gray.data[my * gray.width + mx]);
    }
  }
  margin.sort((a, b) => a - b);
  console.log(`margin p25 ${margin[Math.floor(margin.length / 4)]}`);
}

function calibrate(reader: StashReader, gray: GrayImage) {
  const m = rankLayouts(reader.detectCells(gray))[0];
  if (!m) fail("no cells detected");
  const { layout, dx, dy } = m;
  const hits = [0, 0, 0, 0]; // by slack: how exact the fixed positions are
  const sizes = layout.signature.map(([rx, ry]) => {
    const x = rx + dx;
    const y = ry + dy;
    let best = 0;
    let size: number | null = null;
    for (const f of framesOf(reader)) {
      const score = reader.cellScore(gray, x, y, f.size, 3);
      if (score > best) [best, size] = [score, f.size];
    }
    if (size === null || best < 0.8) return null;
    for (const slack of hits.keys()) {
      if (reader.cellScore(gray, x, y, size, slack) >= 0.8) hits[slack]++;
    }
    return size;
  });
  const found = [...new Set(sizes.filter(Boolean))].join("/");
  console.log(
    `${layout.name} @${dx},${dy} recall ${m.recall.toFixed(2)} | cells ${sizes.length}, sized ${sizes.filter(Boolean).length} (${found}) | hits by slack 0..3: ${hits.join(" ")}`,
  );

  const all: Calibration = fs.existsSync(CALIBRATION)
    ? readJson(CALIBRATION)
    : {};
  const prev = all[layout.name];
  if (prev && prev.origin.join() !== `${dx},${dy}`) {
    fail(
      `origin differs from an earlier screenshot (${prev.origin.join()}); nothing written. Delete ${CALIBRATION} to start over.`,
    );
  }
  // cells are matched by index, so an earlier run of a since changed layout is dropped
  const same = prev?.sizes.length === sizes.length;
  all[layout.name] = {
    origin: [dx, dy],
    sizes: sizes.map((s, i) => s ?? (same ? prev.sizes[i] : null)),
  };
  writeJson(CALIBRATION, all);
}

function applyCalibration() {
  if (!fs.existsSync(CALIBRATION)) fail("nothing calibrated yet");
  const all: Calibration = readJson(CALIBRATION);
  const layouts: StashLayout[] = readJson(LAYOUTS);
  for (const [name, { origin, sizes }] of Object.entries(all)) {
    const layout = layouts.find((l) => l.name === name);
    if (layout?.signature.length !== sizes.length) {
      fail(`${name} changed since it was calibrated: calibrate it again`);
    }
    const counts = new Map<number, number>();
    for (const s of sizes) if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
    const [common] = [...counts].sort((a, b) => b[1] - a[1])[0];
    layout.origin = origin;
    layout.sizes = sizes.map((s) => s ?? common);
    const unsized = sizes.filter((s) => !s).length;
    console.log(
      `${name}: origin ${origin.join()}, sizes ${[...counts.keys()].join("/")}${unsized ? `, ${unsized} never seen, set to ${common}` : ""}`,
    );
  }
  writeJson(LAYOUTS, layouts);
  fs.rmSync(CALIBRATION); // applied: it must not be applied again to a changed layout
  console.log("Now run Prettier on layouts.json, then npm run test:stash.");
}

// ---- item icons ----

const ICON_N = 32;
const CELL_ART = 64; // the part of a cell compared with icons, centred on ART_CENTRE
const ART_CENTRE = 45;

/** Box-filter a w x h image to ICON_N x ICON_N. */
function shrink(w: number, h: number, px: (x: number, y: number) => number) {
  const out = new Float64Array(ICON_N * ICON_N);
  const span = (i: number, size: number) => {
    const from = Math.floor((i * size) / ICON_N);
    return [from, Math.max(from + 1, Math.floor(((i + 1) * size) / ICON_N))];
  };
  for (let y = 0; y < ICON_N; y++) {
    const [y0, y1] = span(y, h);
    for (let x = 0; x < ICON_N; x++) {
      const [x0, x1] = span(x, w);
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) sum += px(xx, yy);
      }
      out[y * ICON_N + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/** Pearson correlation, skipping the top-left corner where the stack count is drawn. */
function similarity(a: Float64Array, b: Float64Array) {
  const idx = [...a.keys()].filter(
    (i) => i % ICON_N >= 12 || Math.floor(i / ICON_N) >= 10,
  );
  const mean = (v: Float64Array) =>
    idx.reduce((sum, i) => sum + v[i], 0) / idx.length;
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (const i of idx) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return num / Math.sqrt(da * db + 1e-9);
}

/** Ranks the icons in `dir` by how well they match the art of the cell at x, y. */
function iconMatcher(image: ImageData, dir: string | undefined) {
  if (!dir) fail("which icon folder?");
  const luma = (r: number, g: number, b: number) =>
    0.299 * r + 0.587 * g + 0.114 * b;
  const icons = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".png"))
    .map((f) => {
      const { width, height, data } = PNG.sync.read(
        fs.readFileSync(path.join(dir, f)),
      );
      const art = shrink(width, height, (x, y) => {
        const i = (y * width + x) * 4;
        return luma(data[i], data[i + 1], data[i + 2]) * (data[i + 3] / 255);
      });
      return { name: f.slice(0, -4).replaceAll("_", " "), art };
    });
  if (icons.length < 2) fail(`no icons in ${dir}`);
  return (x: number, y: number) => {
    const ox = x + ART_CENTRE - CELL_ART / 2;
    const oy = y + ART_CENTRE - CELL_ART / 2;
    const d = image.data;
    const cell = shrink(CELL_ART, CELL_ART, (cx, cy) => {
      const i = ((oy + cy) * image.width + ox + cx) * 4;
      return luma(d[i + 2], d[i + 1], d[i]);
    });
    return icons
      .map(({ name, art }) => ({ name, score: similarity(cell, art) }))
      .sort((a, b) => b.score - a.score);
  };
}

const showIcon = (m: { name: string; score: number }) =>
  `${m.name} (${m.score.toFixed(2)})`;

function names(
  reader: StashReader,
  image: ImageData,
  name: string,
  dir: string,
) {
  const rank = iconMatcher(image, dir);
  const m = rankLayouts(reader.detectCells(toGray(image))).find(
    (r) => r.layout.name === name,
  );
  if (!m) fail(`no layout "${name}"`);
  // icon file names can't hold every character
  const norm = (s: string) => s.replace(/[^A-Za-z0-9]+/g, " ").toLowerCase();
  let agree = 0;
  for (const [rx, ry] of m.layout.signature) {
    const stored = m.layout.slots[`${rx},${ry}`];
    const ranked = rank(rx + m.dx, ry + m.dy);
    if (stored && norm(ranked[0].name) === norm(stored)) {
      agree++;
      continue;
    }
    const own = stored && ranked.find((r) => norm(r.name) === norm(stored));
    const score = own ? own.score.toFixed(2) : "no icon";
    console.log(
      `  ${rx},${ry}\tstored: ${stored ? `${stored} (${score})` : "-"}\tbest: ${showIcon(ranked[0])}, ${showIcon(ranked[1])}`,
    );
  }
  console.log(`${name}: ${agree}/${m.layout.signature.length} slots agree`);
}

// ---- digits ----

/** Reads the glyphs of a slot, by its key in the open tab's layout. */
function glyphReader(reader: StashReader, image: ImageData) {
  // below 1440p counts are read by small-digits.ts instead (npm run learn:small-digits)
  if (image.height !== 1440) fail("glyph modes need a 1440p screenshot");
  const { layout, dx, dy } = matchLayout(reader.detectCells(toGray(image)));
  if (!layout) fail("no cells detected");
  const read = (key: string, boxes?: Parameters<typeof extractGlyphs>[5]) => {
    const [rx, ry] = key.split(",").map(Number);
    return extractGlyphs(image, rx + dx + 8, ry + dy + 8, 64, 34, boxes);
  };
  return { layout, read };
}

function learnDigits(
  reader: StashReader,
  image: ImageData,
  truthFile: string,
  outFile: string,
) {
  // slots missing from the truth file are expected to be empty
  const truth: Record<string, number> = readJson(truthFile);
  const { layout, read } = glyphReader(reader, image);
  const samples = new Map<string, Uint8Array[]>();
  for (const [rx, ry] of layout.signature) {
    const key = `${rx},${ry}`;
    const want = truth[key] ? String(truth[key]) : "";
    const glyphs = read(key);
    if (glyphs.length !== want.length) {
      console.log(
        `  skipped ${key}: expected "${want}", got ${glyphs.length} glyph(s)`,
      );
      continue;
    }
    [...want].forEach((d, i) => {
      const g = glyphs[i];
      if (g === DECIMAL_POINT) return;
      samples.set(d, [...(samples.get(d) ?? []), g]);
    });
  }
  const out: Record<string, string> = {};
  for (const [d, list] of [...samples].sort()) {
    const mean = new Uint8Array(DIGIT_W * DIGIT_H).map((_, i) =>
      Math.floor(list.reduce((sum, g) => sum + g[i], 0) / list.length),
    );
    out[d] = Buffer.from(mean).toString("base64");
    console.log(`  "${d}" from ${list.length} sample(s)`);
  }
  writeJson(outFile, out);
}

function addGlyph(
  reader: StashReader,
  image: ImageData,
  [key, index, char]: string[],
) {
  const glyph = glyphReader(reader, image).read(key)[Number(index)];
  if (!glyph || glyph === DECIMAL_POINT) fail(`no glyph ${index} in ${key}`);
  if (char?.length !== 1) fail("which character is it?");
  writeJson(DIGITS, {
    ...readJson(DIGITS),
    [char]: Buffer.from(glyph).toString("base64"),
  });
}

// ---- OpenCV helpers ----

function grayMat(gray: GrayImage) {
  const { cv } = Bindings;
  const src = new cv.Mat(gray.height, gray.width, cv.CV_8UC1);
  src.data.set(gray.data);
  return src;
}

/** The reader's frame templates, which it keeps private. */
function framesOf(reader: StashReader) {
  return (
    reader as unknown as {
      frames: Array<{ size: number; mat: any; mask: any }>;
    }
  ).frames;
}

async function main() {
  const [file, mode, ...args] = process.argv.slice(2);
  if (file === "--apply-calibration") return applyCalibration();
  if (!file || file.startsWith("--")) fail(USAGE);

  await Bindings.initCv([
    process.env.EE2_CV_OCR_DIR || path.join(MAIN, "vendor/opencv"),
  ]);
  const image = loadBGRA(file);
  const reader = StashReader.create();
  const gray = toGray(image);

  switch (mode) {
    case undefined: {
      const r = reader.read(image);
      console.log(
        `tab ${r.tab} via ${r.method} score ${r.score.toFixed(2)} cells ${r.cellsDetected} read ${r.elapsed.toFixed(0)} ms`,
      );
      for (const s of r.slots) {
        if (s.count === 0) continue;
        const count = `${s.approx ? "~" : ""}${s.count ?? (s.unreadable ? "unreadable" : "covered")}`;
        console.log(`${s.key}\t${count}\t${s.name ?? ""}`);
      }
      return;
    }
    case "--rank":
      for (const m of rankLayouts(reader.detectCells(gray))) {
        console.log(
          `${m.layout.name.padEnd(24)} recall ${m.recall.toFixed(2)} precision ${m.precision.toFixed(2)} @${m.dx},${m.dy}`,
        );
      }
      return;
    case "--audit":
      return audit(reader, gray, args[0]);
    case "--raw":
      return raw(reader, gray, args);
    case "--at":
      return at(reader, gray, Number(args[0]), Number(args[1]));
    case "--icons": {
      const rank = iconMatcher(image, args[0]);
      for (const [x, y] of reader.detectCells(gray)) {
        const [a, b] = rank(x, y);
        console.log(`${x},${y}\t${showIcon(a)}\t${showIcon(b)}`);
      }
      return;
    }
    case "--names":
      return names(reader, image, args[0], args[1]);
    case "--glyphs": {
      const { layout, read } = glyphReader(reader, image);
      const keys = args.length ? args : layout.signature.map((s) => s.join());
      for (const key of keys) {
        const boxes: NonNullable<Parameters<typeof extractGlyphs>[5]> = [];
        read(key, boxes);
        if (args.length || boxes.length) {
          console.log(`${key}\t${JSON.stringify(boxes)}`);
        }
      }
      return;
    }
    case "--calibrate":
      return calibrate(reader, gray);
    case "--learn-digits":
      return learnDigits(reader, image, args[0], args[1]);
    case "--add-glyph":
      return addGlyph(reader, image, args);
    default:
      fail(`unknown mode ${mode}\n\n${USAGE}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
