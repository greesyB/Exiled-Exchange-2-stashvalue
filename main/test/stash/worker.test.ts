// Checks the built stash worker, started and called the way the app does (link-main.ts).
// A broken bundle or missing OpenCV would otherwise only show once someone presses the hotkey.
//
//   npm run test:worker                 dist/vision.js, with main/vendor/opencv
//   npm run test:worker -- --packaged   the app in dist/win-unpacked, with its own OpenCV
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { Worker } from "node:worker_threads";
import * as Comlink from "comlink";
import nodeEndpoint from "comlink/dist/umd/node-adapter";
import esbuild from "esbuild";
import type { WorkerAPI } from "../../src/vision/link-worker";
import { describe, diff, loadBGRA } from "./samples";

const TIMEOUT_MS = 30_000;
// one for each way of reading digits
const SAMPLES = ["2560x1440/currency_text_large", "1920x1080/currency"];

// run.mjs bundles this file to dist/test/
const MAIN = path.join(__dirname, "../..");
const HERE = path.join(MAIN, "test/stash");
const packaged = process.argv.includes("--packaged");
const resources = path.join(MAIN, "dist/win-unpacked/resources");
const workerFile = packaged
  ? path.join(resources, "app.asar/vision.js")
  : path.join(MAIN, "dist/vision.js");
const openCvDir = packaged
  ? path.join(resources, "opencv")
  : path.join(MAIN, "vendor/opencv");
// most users don't have the optional Heist OCR files
const NO_OCR_DIR = path.join(MAIN, "dist/test/no-cv-ocr");

const workers: Worker[] = [];
after(async () => {
  await Promise.all(workers.map(async (w) => await w.terminate()));
});

/** Start a worker as OcrWorker does, ignoring a failed init like it does. */
async function start(cvDirs: string[]) {
  const worker = new Worker(workerFile);
  workers.push(worker);
  // Comlink calls to a dead worker never settle
  const died = new Promise<never>((_resolve, reject) => {
    worker.once("error", reject);
    worker.once("exit", (code) => {
      reject(new Error(`the worker exited with code ${code}`));
    });
  });
  died.catch(() => {});
  const api = Comlink.wrap<WorkerAPI>(nodeEndpoint(worker));
  const alive = async <T>(call: Promise<T>) => await Promise.race([call, died]);

  const initError = await alive(
    api.init(NO_OCR_DIR, cvDirs).then(
      () => null,
      (e: Error) => e,
    ),
  );
  return {
    initError,
    read: async (sample: string) => {
      const image = loadBGRA(path.join(HERE, "samples", `${sample}.jpg`));
      return await alive(
        api.readStashTab(Comlink.transfer(image, [image.data.buffer])),
      );
    },
  };
}

test("the worker is built from the current sources", async () => {
  assert.ok(fs.existsSync(workerFile), `${workerFile} not found: build first`);
  // the same options as the vision build in build/script.mjs
  const { outputFiles } = await esbuild.build({
    absWorkingDir: MAIN,
    entryPoints: ["src/vision/link-worker.ts"],
    bundle: true,
    platform: "node",
    outfile: "dist/vision.js",
    write: false,
  });
  assert.ok(
    fs.readFileSync(workerFile, "utf8") === outputFiles[0].text,
    `${workerFile} is out of date: build again`,
  );
});

test(
  "reads tabs without the optional OCR files",
  { timeout: TIMEOUT_MS },
  async () => {
    const worker = await start([openCvDir, NO_OCR_DIR]);
    // OpenCV loads first, so this is the only thing that may be missing
    assert.match(String(worker.initError), /tesseract/);
    for (const sample of SAMPLES) {
      const want = JSON.parse(
        fs.readFileSync(path.join(HERE, "expected", `${sample}.json`), "utf8"),
      );
      const got = describe(await worker.read(sample));
      assert.deepEqual(diff(want, got), [], sample);
    }
  },
);

test(
  "a missing OpenCV is reported, not a hang",
  { timeout: TIMEOUT_MS },
  async () => {
    const worker = await start([NO_OCR_DIR]);
    await assert.rejects(worker.read(SAMPLES[0]), /OpenCV is not loaded/);
  },
);
