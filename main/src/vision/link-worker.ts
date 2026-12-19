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
  async init(binDir: string) {
    await Bindings.init(binDir);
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
        "OpenCV is not loaded: install the cv-ocr files (see docs/ocr-guide.md).",
      );
    }
    _stashReader ??= StashReader.create();
    return _stashReader.read(screenshot);
  },
};
Comlink.expose(WorkerBody, nodeEndpoint(parentPort!));

export type WorkerAPI = Comlink.Remote<typeof WorkerBody>;
