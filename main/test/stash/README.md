# Stash reader regression suite

Reads every screenshot in `samples/` and compares the result with `expected/`.

```
npm run test:stash                 # check every sample
npm run test:stash -- runes        # only samples whose path contains "runes"
npm run test:stash -- --update     # rewrite expectations from the current reader
```

It needs the cv-ocr files (see `docs/ocr-guide.md`). They are taken from the installed
app's data folder, or from `EE2_CV_OCR_DIR` if set. Exit code: 0 pass, 1 a sample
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

`currency_text_large` and `currency_text_verylarge` (2560x1440 with the in-game text size
raised) were written by hand from the screenshots, not recorded.
