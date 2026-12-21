import { Worker } from "worker_threads";
import * as Comlink from "comlink";
import nodeEndpoint from "comlink/dist/umd/node-adapter";
import type { WorkerAPI } from "./link-worker";
import type { ImageData } from "./utils";
import { app } from "electron";
import path from "path";

export class OcrWorker {
  private binDir = path.join(app.getPath("userData"), "apt-data/cv-ocr");
  // opencv.js ships with the app (main/vendor/opencv, packaged as a resource);
  // apt-data/cv-ocr is the fallback for builds without it.
  private cvDirs = [
    app.isPackaged
      ? path.join(process.resourcesPath, "opencv")
      : path.join(__dirname, "../vendor/opencv"),
    this.binDir,
  ];

  private api: Comlink.Remote<WorkerAPI>;
  private lang = "";

  private constructor() {
    const worker = new Worker(path.join(__dirname, "vision.js"));
    this.api = Comlink.wrap<WorkerAPI>(nodeEndpoint(worker));
  }

  static async create() {
    const worker = new OcrWorker();
    try {
      await worker.api.init(worker.binDir, worker.cvDirs);
    } catch {}
    return worker;
  }

  async updateOptions(lang: string) {
    try {
      if (lang !== this.lang) {
        await this.api.changeLanguage(lang, this.binDir);
      }
    } catch {
    } finally {
      this.lang = lang;
    }
  }

  async findHeistGems(image: ImageData) {
    const result = await this.api.findHeistGems(
      Comlink.transfer(image, [image.data.buffer]),
    );
    return result;
  }

  async readStashTab(image: ImageData) {
    return await this.api.readStashTab(
      Comlink.transfer(image, [image.data.buffer]),
    );
  }
}
