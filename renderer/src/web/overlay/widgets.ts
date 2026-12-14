export interface Widget {
  wmId: number;
  wmType: string;
  wmTitle: string;
  wmWants: "show" | "hide";
  wmZorder: number | "exclusive" | null;
  wmFlags: Array<WellKnownFlag | string>;
}

export interface WidgetSpec {
  type: string;
  instances: "single" | "multi";
  trNameKey?: string;
  initInstance?: () => Widget;
  defaultInstances?: () => Widget[];
}

export type WellKnownFlag =
  | "uninitialized"
  | "menu::skip"
  | "has-browser"
  | "invisible-on-blur"
  | "hide-on-blur"
  | "hide-on-focus"
  | "ignore-ui-visibility";

export interface Anchor {
  pos: string;
  x: number;
  y: number;
}

export interface WidgetMenu extends Widget {
  anchor: Anchor;
  alwaysShow: boolean;
}

export interface PriceCheckWidget extends Widget {
  hotkey: string | null;
  hotkeyHold: string;
  hotkeyLocked: string | null;
  showSeller: false | "account" | "ign";
  searchStatRange: number;
  showRateLimitState: boolean;
  apiLatencySeconds: number;
  collapseListings: "api" | "app";
  smartInitialSearch: boolean;
  lockedInitialSearch: boolean;
  activateStockFilter: boolean;
  showCursor: boolean;
  requestPricePrediction: boolean;
  builtinBrowser: boolean;
  defaultAllSelected: boolean;
  itemHoverTooltip: "off" | "keybind" | "always";
  alwaysShowTier: boolean;
  coreCurrency: "exalted" | "chaos";
  currencyVolume: "none" | "value" | "item" | "both";
  defaultCurrency: string | null;
  listingType: "online" | "any" | "available" | "securable" | "onlineleague";
  initialDelay: number;
  savedAugments: {
    [key: string]: Array<string | null>;
  };
}

export interface StashValueTab {
  /** layout slot key ("x,y") -> last known stack and its item name */
  slots: Record<string, { name: string | null; count: number }>;
  /** epoch ms of the last read that saw this tab */
  readAt: number;
}

export interface StashValueSnapshot {
  /** epoch ms of the read */
  at: number;
  slots: StashValueTab["slots"];
}

export interface StashValueWidget extends Widget {
  anchor: Anchor;
  readKey: string | null;
  /** layout name ("currency", ...) -> last known contents */
  tabs: Record<string, StashValueTab>;
  /** names learned by price-checking items in unnamed slots: tab -> slot key -> name */
  slotNames: Record<string, Record<string, string>>;
  /** layout name -> past snapshots, oldest first (the last one is the current state) */
  history: Record<string, StashValueSnapshot[]>;
  /** layout name -> how many snapshots to keep (default 20) */
  historyLimit: Record<string, number>;
  /** a read with no changes within this many minutes of the latest snapshot is not saved */
  minSnapshotMinutes: number;
}

export interface StopwatchWidget extends Widget {
  anchor: Anchor;
  toggleKey: string | null;
  resetKey: string | null;
}

export interface DelveGridWidget extends Widget {
  toggleKey: string | null;
}

export interface ImageStripWidget extends Widget {
  anchor: Anchor;
  images: Array<{
    id: number;
    url: string;
  }>;
}

export interface NotepadWidget extends Widget {
  anchor: Anchor;
  notepadBody: string;
  notepadSize: 0 | 1 | 2;
}
