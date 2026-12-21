# OpenCV (WebAssembly build)

`opencv.js` and `opencv_js.wasm` are OpenCV 4.7.0 compiled to WebAssembly. They're the
same files as in Awakened PoE Trade's `cv-ocr.zip`
(https://github.com/SnosMe/awakened-poe-trade/releases/download/v3.20.10007/cv-ocr.zip),
unchanged. The build info inside the wasm says OpenCV 4.7.0, built 2023-01-18.

The stash reader uses them for all its image work. They ship with the app (see the fork's
electron-builder config, `extraResources`), so users don't need to download `cv-ocr.zip`
for Stash Value. Upstream's Heist gem OCR still needs the Tesseract files from that zip in
`apt-data/cv-ocr`.

OpenCV is licensed under the Apache License 2.0; see `LICENSE.txt`.
Project: https://opencv.org, source: https://github.com/opencv/opencv

SHA-256:

```
0bddd12eb70f762a8a4b1d10480728163c1f0f40e6cbdb014db345a497823dca  opencv.js
89c7be7efc9ff043af2ba519beb339e2fcdae48b44b667a117f357035286ed41  opencv_js.wasm
```
