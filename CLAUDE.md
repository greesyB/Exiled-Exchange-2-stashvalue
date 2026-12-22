# CLAUDE.md

A personal fork of [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2), the Path
of Exile 2 price-check overlay. It adds **Stash Value**: on a hotkey it screen-reads the open
fixed-layout stash tab, prices it with the app's poe.ninja data and keeps a history. PoE 2
has no stash API, so screen reading is the next best option for fixed layouts.

## Rules

- **Nothing here goes upstream.** Most of the fork was written with an AI agent, which
  upstream's policy rules out. Don't open issues or pull requests there.
- **Wrong is worse than missing.** When the reader is unsure of a count, it reports the slot
  as unreadable. Never make it guess.
- **A failed history load is never empty history.** Only a missing file is. On any other
  failure nothing is recorded or saved, or the next save would erase the user's data.
- **`apt-data/stash-history*.json` is real user data**, in the dev build too. Never write to
  it, or to the `/stash-history` route, from tests or scripts. Use a temporary folder.
- **Prices come only from the app's price bundle.** Don't call poe.ninja directly: it asks
  apps to go through their own backend.
- **Keep fork code in its own files** where possible.
- Line endings are LF. `npm install` can rewrite `package*.json` with CRLF: convert them back.

## Where things are

- `main/src/vision/stash/`: the reader, run in a worker. `StashReader.ts` finds the tab and
  its cells, `glyphs.ts` reads digits at 1440p and up, `small-digits.ts` below that.
  `assets/layouts.json` holds every tab's cells, item names and screen position.
- `main/src/host-files/stash-history-file.ts`: loading, saving and backing up the history.
- `main/src/shortcuts/Shortcuts.ts`: the `stash-read` hotkey action.
- `renderer/src/web/stash-value/`: the widget, sessions, slot names and settings. Strings are
  in `renderer/public/data/en/app_i18n.json` under `stash_value`.
- `ipc/`: types shared by both. `stash-tab-types.ts` must list exactly the layouts in
  `layouts.json`. Raise `stash-history-version.ts` when the history format changes.
- History is kept per league (`AppConfig().leagueId`). Prices are only for `pricesLeague`; never
  store a value priced with another league's prices.
- `main/test/stash/`: screenshot regression suite, history tests and the `probe` diagnostic
  tool. Its README covers samples, calibration and digit templates.

## Reader facts that aren't obvious

- All positions and constants are for 2560x1440. The game scales its UI with window height,
  so cells are found on a copy scaled to 1440p, but digits are read from the original pixels
  because resizing blurs them.
- Cells are checked at their known screen position first; searching the whole panel is the
  fallback. Both must give the same reads. A layout without calibrated `origin` and `sizes`
  only ever uses the search, and the suite fails it.
- A slot named in `layouts.json` holds only that item, and nothing overrides the name. A slot
  without a name can hold anything (Currency's two bottom rows), so name every fixed slot.
- Large stacks are shown truncated ("21.6K"). They're stored as the lower bound and marked
  approximate.

## Running and checking

Dev mode needs `npm run dev` in both `renderer` and `main`. Changes to the vision worker need
a restart of `main`'s.

Before calling a change done, run whichever apply:

```
cd main && npx tsc --noemit && npm run lint && npm run test:stash && npm run test:history
cd renderer && npx vue-tsc --noEmit && npm run lint && npx vitest run
```

- `npm run test:stash -- --update` records whatever the reader does now, mistakes included.
  Check every changed expectation against its screenshot by eye.
- Run Prettier from inside each package, on the files you changed: the configs differ.

## Releases

After `npm run build` in `renderer`, then in `main`, run from `main`:

```
npx electron-builder build --win --publish never --config electron-builder.fork.yml "-c.extraMetadata.version=<upstream version>-stash.<N>"
```

Before that command, `npm run test:worker` checks that the built stash worker starts and
reads. After it, `npm run test:worker -- --packaged` checks the one in the packaged app.
Don't release if either fails.

Always use the fork's config: the default one points auto-updates at upstream.
