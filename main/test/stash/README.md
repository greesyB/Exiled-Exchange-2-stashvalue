# Stash reader regression suite

Reads every screenshot in `samples/` and compares the result with `expected/`.

```
npm run test:stash                 # check every sample
npm run test:stash -- runes        # only samples whose path contains "runes"
npm run test:stash -- --update     # rewrite expectations from the current reader
```

It uses the bundled OpenCV in `main/vendor/opencv`, or the folder in `EE2_CV_OCR_DIR` if
set. Exit code: 0 pass, 1 a sample
failed, 2 setup problem.

## What each sample checks

- the tab identified
- that it was read at the fixed position (`method: "fixed"`); a sample that falls back
  to the slower search is a regression. The tooltip sample is expected to use the search
- every slot: a number is an exact count, `"~N"` an approximate (thousands) count,
  `"unreadable"` a seen frame with unreadable digits, `null` a frame not seen (covered)
- for fixed reads, that the search fallback gives the same result

Timings are printed but not checked, since they vary by machine.

## Layout

Samples are grouped by resolution (`samples/2560x1440/…`), with expectations at the same
path under `expected/`. Add other resolutions as sibling folders.

## Adding or changing a sample

1. Put the screenshot (full screen, JPEG) in the folder for its resolution.
2. Run with `--update` and the sample's name.
3. Check the new or changed expectation by eye against the screenshot before committing.
   `--update` records whatever the reader currently does, mistakes included.

The 2560x1440 expectations were recorded at commit 46097b76. `stash_clean` and
`stash_with_item_tooltip` also match hand-counted totals; the other tabs were checked
by eye while their layouts were built. `augment.jpg` is an empty tab.

`currency_text_large`, `currency_text_verylarge` (2560x1440 with the in-game text size
raised), `currency_new_art` and `currency_new_art_2` (the Currency tab's background after the
December 2026 art update), `expedition_decimal` and everything under `1920x1080/` were checked by hand
against the screenshots.

## The built worker

The suite calls the reader directly. `test:worker` starts the built worker the way the app
does, reads two samples through it, and checks that a missing OpenCV is reported.

```
npm run test:worker                    # dist/vision.js, after npm run build
npm run test:worker -- --packaged      # the app in dist/win-unpacked, after electron-builder
```

It fails if the worker was built from other sources than the current ones.

## Diagnosing one screenshot

```
npm run probe -- <image>               # the tab and every slot that isn't empty
npm run probe -- <image> --audit       # layout slots and screen cells that don't match up
npm run probe                          # every mode
```

`--icons` and `--names` compare cells with a folder of item icons. The icons are the game's
art, so they aren't in the repo.

To calibrate a new or rebuilt layout, run `--calibrate` on one or more 2560x1440 screenshots
of the tab, then `npm run probe -- --apply-calibration`, then Prettier on `layouts.json`.

## Digit templates below 1440 px

Below 1440 px window height the reader matches grayscale glyph templates instead of cutting
digits out (see `src/vision/stash/small-digits.ts`). There is one template set per in-game
text size, learned from the 1920x1080 samples and their expectations. Samples named
`*_text_large` and `*_text_verylarge` train those sets; the rest train the normal set.

```
npm run learn:small-digits             # from every 1920x1080 sample
npm run learn:small-digits -- a,b      # only from samples a and b
```

Re-learn after adding 1920x1080 samples. To check the templates honestly, learn from all
samples but one and run the suite: the one left out must read correctly or as unreadable,
never wrong. Glyphs that no sample of a set shows are missing from it, and counts using
them read as unreadable, so the large and very large sets (three samples each so far) leave
more counts unreadable when one of their samples is held out.

`1904x1041/` is a windowed game at 1080p (the window's client area): the 1080p templates
are resampled for it.
