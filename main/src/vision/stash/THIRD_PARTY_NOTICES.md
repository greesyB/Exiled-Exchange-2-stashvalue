# Third-party notices: stash reader

The stash reader in this folder began as a port of **poe2-stash-tracker** by Payton
([turlockmike](https://github.com/turlockmike)):
https://github.com/turlockmike/poe2-stash-tracker

## What came from poe2-stash-tracker

- **The approach**: finding stash cells by template-matching the ornamental frame ring with
  the cell interior masked out, recognising the open tab from the arrangement of cell frames,
  and reading stack counts by matching the white digit glyphs in each cell's top-left corner.
- **`assets/frames.json`**: the frame templates, converted from its frame images.
- **`assets/layouts.json`**: the tab layouts were first converted from its layout files and
  slot-name overrides. Several have since been rebuilt or corrected from new screenshots
  (Runes, Kalguuran, Expedition, Fragments, Ritual, Soulcores, Augments, and names elsewhere),
  and screen origins and per-cell frame sizes were added.
- **`glyphs.ts`**: digit segmentation follows its method (8-connected white components,
  normalised and matched by correlation), with added filters for icon highlights and the
  digits' dark outline.

## What is not from poe2-stash-tracker

- `assets/digits.json` was learned from this project's own screenshots; the original's digit
  file was not used.
- The fixed-position reading, the exact fast form of the masked frame score, the half-panel
  search band, covered and unreadable slot handling, approximate (thousands) counts and the Exiled
  Exchange 2 integration were written for this project.

## License

```
MIT License

Copyright (c) 2026 Payton

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## OpenCV

The reader uses OpenCV 4.7.0 compiled to WebAssembly (`main/vendor/opencv`, shipped with
the app in `resources/opencv`), licensed under the Apache License 2.0. The license text is
in `main/vendor/opencv/LICENSE.txt` and travels with the files. https://opencv.org
