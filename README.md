# ![Perfect Jewelers Orb](./renderer/public/images/jeweler.png) Exiled Exchange 2 (Stash Value fork)

A personal fork of [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2) by [Kvan7](https://github.com/Kvan7): the Path of Exile 2 overlay for price checking items and more. Exiled Exchange 2 is itself a fork of [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade).

This fork was made mostly for personal use. It adds a **Stash Value** widget and otherwise follows upstream. It is not affiliated with the upstream project and gets no support from it. Do not report issues from this fork to upstream. Most of this fork's code was written with an AI agent, and thus should not be contributed to upstream as it goes against their (understandable) AI policy.

For the regular app, use the [official releases](https://github.com/Kvan7/Exiled-Exchange-2/releases).

The stash reader began as a port of [poe2-stash-tracker](https://github.com/turlockmike/poe2-stash-tracker) by turlockmike (MIT). See [THIRD_PARTY_NOTICES.md](./main/src/vision/stash/THIRD_PARTY_NOTICES.md) for what came from it.

## What this fork adds

### Stash Value widget

Values fixed-layout stash tabs with a hotkey, without the trade API or a stash API.

- **Reads a stash tab on a hotkey.** Open a supported tab and press the hotkey. The widget finds the tab's cells on screen, reads each stack count and prices it with poe.ninja.
- **Supported tabs:** Currency, Fragments, Abyss, Ritual, Essence, Breach, Expedition, Delirium, and the socketable tabs: Runes, Kalguuran, Augments, Soul Cores and Idols.
- **Names unknown slots.** Price-check the item in an unnamed slot while the tab is open, and the widget learns its name.
- **Keeps snapshots.** Each read is saved per tab type, so you can compare against earlier reads and see net worth across all tabs. You can set how many snapshots to keep for each tab type.
- **Groups reads into sessions.** Every read joins the open session until you end it or reach an idle timeout. A session adds up revenue, cost, net and divines per hour across the tabs you read. Past sessions list their item changes, and you can leave rows or whole tabs out of the totals.

Requirements:

- Windows only.
- 2560x1440 or 1920x1080 game window with the default UI scale.
- The OCR files (see below). The stash reader doesn't work without them.

#### OCR files (one-time setup)

1. Download [cv-ocr.zip](https://github.com/SnosMe/awakened-poe-trade/releases/download/v3.20.10007/cv-ocr.zip) (about 6 MB, from Awakened PoE Trade).
2. Open the config folder: right-click the Exiled Exchange 2 tray icon and choose **Open config folder**, or go to `%APPDATA%\exiled-exchange-2\apt-data`.
3. Extract the `cv-ocr` folder from the zip into it, so you have `apt-data\cv-ocr\`.
4. Restart Exiled Exchange 2.

These are the same files upstream's OCR features use. If you've already set those up, there's nothing to do.

Snapshot history is stored in `%APPDATA%\exiled-exchange-2\apt-data\stash-history.json`, next to `config.json`.

## Upstream features

Everything else is upstream's: price checking, the other widgets, and settings. See the upstream [FAQ](https://kvan7.github.io/Exiled-Exchange-2/faq) and [README](https://github.com/Kvan7/Exiled-Exchange-2#readme).

| Gem                                                | Rare                                                 | Unique                                                   | Currency                                                     |
| -------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------ |
| ![Gem Check](./docs/reference-images/GemCheck.png) | ![Rare Check](./docs/reference-images/RareCheck.png) | ![Unique Check](./docs/reference-images/UniqueCheck.png) | ![Currency Check](./docs/reference-images/CurrencyCheck.png) |

## Development

See [DEVELOPING.md](./DEVELOPING.md). The stash reader's regression suite is in `main/test/stash`, and it checks each sample screenshot against its expected counts.

## Acknowledgments

- [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2) and its contributors
- [awakened-poe-trade](https://github.com/SnosMe/awakened-poe-trade)
- [poe2-stash-tracker](https://github.com/turlockmike/poe2-stash-tracker)
- [libuiohook](https://github.com/kwhat/libuiohook)
- [RePoE](https://github.com/brather1ng/RePoE)
- [poeprices.info](https://www.poeprices.info/)
- [poe.ninja](https://poe.ninja/)
