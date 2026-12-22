// Regression suite for the stash reader: reads every sample screenshot and compares
// the result with the recorded expectation in expected/<resolution>/<sample>.json.
//
//   npm run test:stash             check every sample
//   npm run test:stash -- --update rewrite the expectations from the current reader
//   npm run test:stash -- runes    only samples whose path contains "runes"
//
// Uses the bundled OpenCV in main/vendor/opencv, or the folder in EE2_CV_OCR_DIR if set.
import fs from "node:fs";
import path from "node:path";
import * as Bindings from "../../src/vision/wasm-bindings";
import { StashReader } from "../../src/vision/stash/StashReader";
import { describe, diff, loadBGRA, type Expectation } from "./samples";

// run.mjs bundles this file to dist/test/
const HERE = path.join(__dirname, "../../test/stash");
const SAMPLES = path.join(HERE, "samples");
const VENDOR_CV = path.join(HERE, "../../vendor/opencv");
const EXPECTED = path.join(HERE, "expected");

function findSamples(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory()
        ? findSamples(path.join(dir, e.name))
        : /\.jpe?g$/i.test(e.name)
          ? [path.join(dir, e.name)]
          : [],
    )
    .sort();
}

async function main() {
  const args = process.argv.slice(2);
  const update = args.includes("--update");
  const filters = args.filter((a) => !a.startsWith("--"));

  const cvDir = process.env.EE2_CV_OCR_DIR || VENDOR_CV;
  if (!fs.existsSync(path.join(cvDir, "opencv.js"))) {
    console.error(`opencv.js not found in ${cvDir}`);
    process.exit(2);
  }
  await Bindings.initCv([cvDir]);
  const reader = StashReader.create();
  const readFixed = reader.readFixed.bind(reader);

  const samples = findSamples(SAMPLES).filter(
    (f) => !filters.length || filters.some((p) => f.includes(p)),
  );
  if (!samples.length) {
    console.error("no samples matched");
    process.exit(2);
  }

  let failed = 0;
  for (const file of samples) {
    const rel = path.relative(SAMPLES, file).replaceAll("\\", "/");
    const expectedFile = path.join(EXPECTED, rel.replace(/\.jpe?g$/i, ".json"));
    const image = loadBGRA(file);

    const result = reader.read(image);
    const got = describe(result);
    // the search must agree with the fixed-position read: it is the fallback
    // for every frame the fixed read can't place
    let searchElapsed = 0;
    const problems: string[] = [];
    if (result.method === "fixed") {
      reader.readFixed = () => null;
      const search = reader.read(image);
      reader.readFixed = readFixed;
      searchElapsed = search.elapsed;
      const s = describe(search);
      problems.push(
        ...diff({ ...got, method: "search" }, s).map((d) => `search ${d}`),
      );
    }

    const timing =
      `${result.elapsed.toFixed(0)} ms` +
      (searchElapsed ? `, search ${searchElapsed.toFixed(0)} ms` : "");
    const covered = Object.values(got.slots).filter(
      (v) => v === null || v === "unreadable",
    ).length;
    const summary = `${got.tab ?? "no tab"} via ${got.method}, ${result.slots.length} slots${covered ? ` (${covered} not read)` : ""}, ${timing}`;

    if (update) {
      fs.mkdirSync(path.dirname(expectedFile), { recursive: true });
      fs.writeFileSync(expectedFile, JSON.stringify(got, null, 2) + "\n");
    } else if (!fs.existsSync(expectedFile)) {
      problems.push("no expectation recorded (run with --update)");
    } else {
      const want: Expectation = JSON.parse(
        fs.readFileSync(expectedFile, "utf8"),
      );
      problems.unshift(...diff(want, got));
    }

    if (problems.length) failed++;
    console.log(
      `${problems.length ? "FAIL" : update ? "SAVE" : "ok  "} ${rel}: ${summary}`,
    );
    for (const p of problems.slice(0, 20)) console.log(`       ${p}`);
    if (problems.length > 20) {
      console.log(`       ... ${problems.length - 20} more`);
    }
  }

  console.log(
    `\n${samples.length - failed}/${samples.length} samples passed${update ? " (expectations updated)" : ""}`,
  );
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
