import { parentPort } from "worker_threads";
import * as Comlink from "comlink";
import nodeEndpoint from "comlink/dist/umd/node-adapter";
import * as Bindings from "./wasm-bindings";
import { HeistGemFinder } from "./HeistGemFinder";
import { ImageData } from "./utils";
import { StashReader } from "./stash/StashReader";

let _heistGems: HeistGemFinder;
let _stashReader: StashReader | undefined;
let _changeLangPromise = Promise.resolve();

const WorkerBody = {
  // OpenCV comes from the first of `cvDirs` that has it (the app's bundled copy, then
  // binDir). Tesseract and the Heist gem finder are optional: they need the cv-ocr
  // files in binDir, and the stash reader works without them.
  async init(binDir: string, cvDirs: string[] = [binDir]) {
    await Bindings.initCv(cvDirs);
    await Bindings.initTesseract(binDir);
    _heistGems = await HeistGemFinder.create(binDir);
  },
  async changeLanguage(lang: string, binDir: string) {
    await _changeLangPromise;
    _changeLangPromise = Bindings.changeLanguage(lang, binDir);
    await _changeLangPromise;
  },
  async findHeistGems(screenshot: ImageData) {
    await _changeLangPromise;
    return _heistGems.ocrScreenshot(screenshot);
  },
  async readStashTab(screenshot: ImageData) {
    if (!Bindings.cv) {
      throw new Error(
        "OpenCV is not loaded: the app's opencv files are missing or failed to load.",
      );
    }
    _stashReader ??= StashReader.create();
    return _stashReader.read(screenshot);
  },
};
Comlink.expose(WorkerBody, nodeEndpoint(parentPort!));

export type WorkerAPI = Comlink.Remote<typeof WorkerBody>;
