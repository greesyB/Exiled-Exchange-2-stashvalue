import fs from "fs/promises";
import { existsSync } from "fs";
import type { ImageData } from "./utils";

let tessModule: any;
export let tessApi: any;
export let cv: any;

const langMap = new Map([
  ["en", "eng"],
  ["ru", "rus"],
  // ['cmn-Hant', 'chi_tra'],
]);

function checkPlatform() {
  if (process.platform !== "win32") {
    // so far only tested on Windows with BGRA images
    throw new Error("Unsupported platform");
  }
}

export async function init(binDir: string) {
  await initCv([binDir]);
  await initTesseract(binDir);
}

// Loads opencv.js from the first of `dirs` that has it. The app passes its bundled
// copy first, then apt-data/cv-ocr.
export async function initCv(dirs: string[]) {
  checkPlatform();
  if (cv) return;
  const dir = dirs.find((d) => existsSync(d + "/opencv.js"));
  if (!dir) {
    throw new Error("opencv.js not found in: " + dirs.join(", "));
  }
  const cvPromise = (await import("file://" + dir + "/opencv.js")).default;
  cv = await cvPromise;
}

export async function initTesseract(binDir: string) {
  checkPlatform();
  const tessInstantiate = (
    await import("file://" + binDir + "/tesseract-core-simd.js")
  ).default;
  tessModule = await tessInstantiate();
  tessApi = new tessModule.TessBaseAPI();
}

export async function changeLanguage(lang: string, binDir: string) {
  if (!langMap.has(lang)) {
    throw new Error("Unsupported language");
  }
  lang = langMap.get(lang)!;
  const langData = await fs.readFile(binDir + `/${lang}.traineddata`);
  tessModule.FS.writeFile(`${lang}.traineddata`, langData);
  if (tessApi.Init(null, lang, tessModule.OEM_DEFAULT)) {
    throw new Error("Could not initialize tesseract.");
  }
  tessModule.FS.unlink(`${lang}.traineddata`);
}

export function ocrSetImage(
  data: Uint8Array,
  width: number,
  height: number,
  bpp: number,
) {
  const imgPtr = tessModule._malloc(data.byteLength);
  tessModule.HEAPU8.set(data, imgPtr);
  if (bpp === 0) {
    tessApi.SetImage(imgPtr, width, height, 0, Math.ceil(width / 8));
  } else {
    tessApi.SetImage(imgPtr, width, height, bpp, width * bpp);
  }
  tessModule._free(imgPtr);
}

export function cvMatFromImage(img: ImageData) {
  const mat = new cv.Mat(img.height, img.width, cv.CV_8UC4);
  mat.data.set(img.data);
  return mat;
}
