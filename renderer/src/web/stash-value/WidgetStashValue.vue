<template>
  <Widget :config="config" move-handles="tl" :inline-edit="false">
    <div
      class="widget-default-style flex flex-col gap-1 p-2"
      style="width: 36rem"
    >
      <div class="flex items-baseline gap-2">
        <span class="font-bold">{{ t(":name") }}</span>
        <span class="text-gray-400">{{ t(":total") }}</span>
        <span>{{ fmt(grandTotal) }}</span>
        <template v-if="recent">
          <span :class="signClass(recent.net)" :title="recent.title">{{
            fmt(recent.net, true)
          }}</span>
          <span
            v-if="recent.perHour != null"
            :class="signClass(recent.perHour)"
            :title="recent.title"
            >({{ fmt(recent.perHour, true) }}{{ t(":per_hour") }})</span
          >
        </template>
      </div>

      <div v-if="error" class="rounded bg-red-900 px-2 py-1">{{ error }}</div>
      <div v-else-if="!view" class="text-gray-400">
        {{ lastRead && !lastRead.tab ? t(":no_tab") : t(":hint") }}
      </div>

      <div v-if="view" class="flex gap-2 border-t border-gray-700 pt-1">
        <!-- stored tabs: click to switch without reading the screen again -->
        <div class="flex w-28 shrink-0 flex-col gap-px">
          <button
            v-for="entry in tabList"
            :key="entry.tab"
            class="flex flex-col rounded px-1.5 py-0.5 text-left"
            :class="
              entry.tab === view.tab
                ? 'bg-gray-700'
                : 'text-gray-400 hover:bg-gray-800'
            "
            @click="selectTab(entry.tab)"
          >
            <span class="truncate">{{ entry.label }}</span>
            <span class="text-xs text-gray-500">{{ fmt(entry.total) }}</span>
          </button>
        </div>

        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <div class="flex items-baseline gap-2">
            <span class="font-bold">{{ tabLabel(view.tab) }}</span>
            <span>{{ fmt(view.total) }}</span>
            <template v-if="view.prev">
              <span :class="signClass(view.net)">{{
                fmt(view.net, true)
              }}</span>
            </template>
            <span class="ml-auto whitespace-nowrap text-gray-500">{{
              ago(view.at)
            }}</span>
          </div>
          <select
            v-if="view.options.length > 1"
            class="rounded bg-gray-800 px-1"
            :value="view.idx"
            :title="t(':snapshot')"
            @change="pickSnapshot(view.tab, $event)"
          >
            <option v-for="opt in view.options" :key="opt.idx" :value="opt.idx">
              {{ optionLabel(opt) }}
            </option>
          </select>
          <div v-if="view.prev" class="text-gray-500">
            {{
              t(":vs_previous", [
                ago(view.prev.at),
                span(view.at - view.prev.at),
              ])
            }}
          </div>
          <div
            v-if="unchanged && unchanged.tab === view.tab"
            class="text-gray-400"
          >
            {{ t(":unchanged", [ago(unchanged.at)]) }}
          </div>
          <div v-if="hiddenSlots" class="text-orange-400">
            {{ t(":hidden", [hiddenSlots]) }}
          </div>
          <div v-if="view.unnamed" class="text-gray-400">
            {{ t(":unnamed", [view.unnamed]) }}
          </div>
          <div class="flex max-h-[50vh] flex-col overflow-y-auto">
            <div
              v-for="row in view.rows"
              :key="row.key"
              class="flex items-center gap-2 py-0.5"
              :class="{ 'opacity-50': row.count === 0 }"
            >
              <div class="h-6 w-6 shrink-0">
                <img
                  v-if="row.icon"
                  :src="row.icon"
                  class="max-h-full max-w-full"
                />
              </div>
              <span
                class="flex-1 truncate"
                :class="{ 'italic text-gray-500': !row.name }"
                >{{ row.name ?? t(":unknown_slot", [row.key]) }}</span
              >
              <span class="w-24 whitespace-nowrap text-right text-gray-400">
                <span v-if="row.countDelta" :class="signClass(row.countDelta)"
                  >({{ row.countDelta > 0 ? "+" : ""
                  }}{{ row.countDelta }})</span
                >
                ×{{ row.count }}
              </span>
              <span class="w-20 whitespace-nowrap text-right">{{
                row.div != null ? fmt(row.div) : "—"
              }}</span>
              <span
                v-if="view.prev"
                class="w-20 whitespace-nowrap text-right"
                :class="signClass(row.delta ?? 0)"
                >{{ row.delta ? fmt(row.delta, true) : "" }}</span
              >
            </div>
          </div>
        </div>
      </div>
    </div>
  </Widget>
</template>

<script lang="ts">
import {
  computed,
  defineComponent,
  inject,
  onUnmounted,
  PropType,
  ref,
  shallowRef,
  watch,
} from "vue";
import { DateTime } from "luxon";
import Widget from "@/web/overlay/Widget.vue";
import { MainProcess } from "@/web/background/IPC";
import { usePoeninja, displayRounding } from "@/web/background/Prices";
import { ITEM_BY_REF } from "@/assets/data";
import { useI18nNs } from "@/web/i18n";
import type {
  StashValueSnapshot,
  StashValueWidget,
  WidgetManager,
  WidgetSpec,
} from "@/web/overlay/interfaces";
import type { StashReadResult } from "@ipc/types";
import { STASH_TAB_TYPES } from "@ipc/stash-tab-types";

/** How long a read stays usable for naming slots by price-checking them. */
const LABEL_WINDOW_MS = 10 * 60 * 1000;
export const DEFAULT_HISTORY_LIMIT = 20;
export const DEFAULT_MIN_SNAPSHOT_MINUTES = 2;

interface Row {
  key: string;
  name: string | null;
  icon: string | null;
  count: number;
  /** count change vs the preceding snapshot */
  countDelta: number;
  /** value in divines at current prices, null if unpriced */
  div: number | null;
  /** value change vs the preceding snapshot at current prices, null if unpriced */
  delta: number | null;
}

type Slots = StashValueSnapshot["slots"];

export default defineComponent({
  widget: {
    type: "stash-value",
    instances: "multi",
    trNameKey: "stash_value.name",
  } satisfies WidgetSpec,
  components: { Widget },
  props: {
    config: {
      type: Object as PropType<StashValueWidget>,
      required: true,
    },
  },
  setup(props) {
    // NOTE: always go through `props.config`. Every config save replaces the whole config
    // with a fresh copy, so a reference kept from setup goes stale.
    const wm = inject<WidgetManager>("wm")!;
    const { t } = useI18nNs("stash_value");
    const { findPriceByQuery, autoCurrency, queuePricesFetch, pricesVersion } =
      usePoeninja();

    if (props.config.wmFlags[0] === "uninitialized") {
      // Centre-top: clear of the stash panel (left) so the widget never ends up in the
      // screenshot that is being read.
      props.config.anchor = { pos: "tc", x: 50, y: 12 };
      props.config.readKey = null;
      props.config.tabs = {};
      props.config.slotNames = {};
      wm.show(props.config.wmId);
    }
    // Stays open (alongside other widgets) until closed with ×, but is only drawn while the
    // overlay is active: clicking back into the game makes it vanish with the overlay, and
    // opening the overlay brings it back. Nothing is shown or hidden on focus changes, so
    // the config save that runs when the overlay loses focus can't undo anything.
    props.config.wmFlags = ["invisible-on-blur"];
    if (props.config.wmZorder === "exclusive") {
      props.config.wmZorder = null; // from an earlier version; bringToTop assigns one
    }
    props.config.wmTitle ||= "Stash Value";
    props.config.history ??= {};
    props.config.historyLimit ??= {};
    props.config.minSnapshotMinutes ??= DEFAULT_MIN_SNAPSHOT_MINUTES;
    for (const [tab, state] of Object.entries(props.config.tabs)) {
      // configs from before history existed: seed it with the stored state
      props.config.history[tab] ??= [
        { at: state.readAt, slots: clone(state.slots) },
      ];
    }

    const lastRead = shallowRef<(StashReadResult & { at: number }) | null>(
      null,
    );
    const error = shallowRef<string | null>(null);
    /** set when the last read changed nothing and was not saved; `at` = latest snapshot */
    const unchanged = shallowRef<{ tab: string; at: number } | null>(null);
    /** tab picked in the sidebar; a new read switches to the tab that was read */
    const selectedTab = shallowRef<string | null>(null);
    /** per tab: index of the snapshot being viewed (default: the latest) */
    const viewIdx = ref<Record<string, number>>({});
    /** clock for the "ago" labels; advanced only when a visible label would change */
    const now = shallowRef(Date.now());

    const readHandler = MainProcess.onEvent("MAIN->CLIENT::stash-read", (e) => {
      now.value = Date.now();
      error.value = e.error;
      lastRead.value = e.result ? { ...e.result, at: Date.now() } : null;
      unchanged.value = null;
      if (e.result?.tab) {
        const tab = e.result.tab;
        selectedTab.value = tab;
        if (mergeRead(e.result)) {
          queuePricesFetch();
        } else {
          const history = props.config.history[tab];
          unchanged.value = { tab, at: history[history.length - 1].at };
        }
        // back to viewing the latest snapshot
        viewIdx.value = Object.fromEntries(
          Object.entries(viewIdx.value).filter(([k]) => k !== tab),
        );
      }
      wm.show(props.config.wmId);
      wm.bringToTop(props.config.wmId);
    });

    // Price-checking an item while its stash tab is open names the slot under the cursor.
    const itemHandler = MainProcess.onEvent("MAIN->CLIENT::item-text", (e) => {
      const read = lastRead.value;
      if (!read?.tab || Date.now() - read.at > LABEL_WINDOW_MS) return;
      const name = itemNameFromClipboard(e.clipboard);
      if (!name) return;
      const ratio = window.devicePixelRatio || 1;
      const px = (e.position.x - window.screenX) * ratio;
      const py = (e.position.y - window.screenY) * ratio;
      const slot = read.slots.find(
        (s) => px >= s.x + 4 && px < s.x + 78 && py >= s.y + 4 && py < s.y + 78,
      );
      if (!slot) return;
      const cfg = props.config;
      const names = (cfg.slotNames[read.tab] ??= {});
      if (names[slot.key] === name) return;
      names[slot.key] = name;
      // apply to the current state and every kept snapshot of this tab
      for (const snap of [
        cfg.tabs[read.tab],
        ...(cfg.history[read.tab] ?? []),
      ]) {
        const stored = snap?.slots[slot.key];
        if (stored) stored.name = name;
      }
    });

    onUnmounted(() => {
      readHandler.abort();
      itemHandler.abort();
      clearTimeout(tickTimer);
    });

    /**
     * Fold a read into the tab's state and save it as a snapshot. Returns false (and
     * changes nothing) when no count changed and the latest snapshot is younger than
     * `minSnapshotMinutes`.
     */
    function mergeRead(read: StashReadResult): boolean {
      const cfg = props.config;
      const tabName = read.tab!;
      const prevSlots = cfg.tabs[tabName]?.slots ?? {};
      const learned = cfg.slotNames[tabName] ?? {};
      const merged = { ...prevSlots };
      for (const s of read.slots) {
        const name = learned[s.key] ?? s.name;
        // unreadable slots (covered by a tooltip) keep their previous count
        if (s.count === null) {
          if (merged[s.key]) merged[s.key] = { ...merged[s.key], name };
          continue;
        }
        merged[s.key] = { name, count: s.count };
      }
      const slots = Object.fromEntries(
        Object.entries(merged).filter(([, v]) => v.count > 0),
      );

      const history = (cfg.history[tabName] ??= []);
      const latest = history[history.length - 1];
      const minMs =
        (cfg.minSnapshotMinutes ?? DEFAULT_MIN_SNAPSHOT_MINUTES) * 60_000;
      if (
        latest &&
        Date.now() - latest.at < minMs &&
        sameCounts(latest.slots, slots)
      ) {
        return false;
      }

      const tab = (cfg.tabs[tabName] ??= { slots: {}, readAt: 0 });
      tab.slots = slots;
      tab.readAt = Date.now();
      history.push({ at: tab.readAt, slots: clone(slots) });
      const limit = cfg.historyLimit[tabName] ?? DEFAULT_HISTORY_LIMIT;
      if (history.length > limit) history.splice(0, history.length - limit);
      return true;
    }

    // findPriceByQuery scans the whole price database text, so remember unit prices until
    // the next price download. Reading pricesVersion also makes every computed that prices
    // anything recompute when new prices arrive.
    let priceMemo = new Map<string, number | null>();
    let memoVersion = -1;
    function unitPrice(name: string | null): number | null {
      if (!name) return null;
      if (memoVersion !== pricesVersion.value) {
        priceMemo = new Map();
        memoVersion = pricesVersion.value;
      }
      let p = priceMemo.get(name);
      if (p === undefined) {
        p = findPriceByQuery({ ns: "ITEM", name })?.primaryValue ?? null;
        priceMemo.set(name, p);
      }
      return p;
    }

    function valueOf(slots: Slots): number {
      let sum = 0;
      for (const { name, count } of Object.values(slots)) {
        const p = unitPrice(name);
        if (p != null) sum += p * count;
      }
      return sum;
    }

    /** Value change of `cur` over `prev`, at current prices. */
    function netChange(cur: Slots, prev: Slots): number {
      return valueOf(cur) - valueOf(prev);
    }

    const grandTotal = computed(() =>
      Object.values(props.config.tabs).reduce(
        (a, t) => a + valueOf(t.slots),
        0,
      ),
    );

    /**
     * Change across every tab snapshotted within the snapshot window of the most recent
     * snapshot (any tab), each vs its own preceding snapshot. The rate is the sum of the
     * per-tab rates, so tabs whose preceding snapshots are of different ages combine
     * correctly.
     */
    const recent = computed(() => {
      const cfg = props.config;
      const windowMs =
        (cfg.minSnapshotMinutes ?? DEFAULT_MIN_SNAPSHOT_MINUTES) * 60_000;
      let newest = 0;
      for (const snaps of Object.values(cfg.history)) {
        newest = Math.max(newest, snaps[snaps.length - 1]?.at ?? 0);
      }
      let net = 0;
      let perHour: number | null = null;
      const tabs: string[] = [];
      for (const tab of STASH_TAB_TYPES) {
        const snaps = cfg.history[tab] ?? [];
        if (snaps.length < 2) continue;
        const cur = snaps[snaps.length - 1];
        const prev = snaps[snaps.length - 2];
        if (newest - cur.at > windowMs) continue;
        const change = netChange(cur.slots, prev.slots);
        net += change;
        tabs.push(tabLabel(tab));
        const hours = (cur.at - prev.at) / 3.6e6;
        // too short an interval makes the rate meaningless
        if (hours >= 1 / 60) perHour = (perHour ?? 0) + change / hours;
      }
      if (!tabs.length) return null;
      return {
        net,
        perHour,
        title: t(":per_hour_title", [tabs.join(", ")]),
      };
    });

    /** The tab picked in the sidebar (or last read), else the most recently read stored tab. */
    const viewTab = computed(() => {
      const picked = selectedTab.value;
      if (picked && props.config.history[picked]?.length) return picked;
      let best: string | null = null;
      for (const [tab, state] of Object.entries(props.config.tabs)) {
        if (!best || state.readAt > props.config.tabs[best].readAt) best = tab;
      }
      return best;
    });

    /**
     * Value and change of every kept snapshot of the viewed tab, newest first. Depends only
     * on history and prices: picking a snapshot or the clock advancing reuses it.
     */
    const snapshotSummaries = computed(() => {
      const tab = viewTab.value;
      const snapshots = tab ? (props.config.history[tab] ?? []) : [];
      const totals = snapshots.map((s) => valueOf(s.slots));
      return snapshots
        .map((s, i) => ({
          idx: i,
          at: s.at,
          total: totals[i],
          net: i > 0 ? totals[i] - totals[i - 1] : null,
        }))
        .reverse();
    });

    const view = computed(() => {
      const tab = viewTab.value;
      const snapshots = tab ? (props.config.history[tab] ?? []) : [];
      if (!tab || !snapshots.length) return null;
      const latest = snapshots.length - 1;
      const idx = Math.min(viewIdx.value[tab] ?? latest, latest);
      // each snapshot is compared with the one just before it
      const cur = snapshots[idx];
      const prev = idx > 0 ? snapshots[idx - 1] : null;

      const keys = new Set([
        ...Object.keys(cur.slots),
        ...Object.keys(prev?.slots ?? {}),
      ]);
      const rows: Row[] = [...keys].map((key) => {
        const a = cur.slots[key];
        const b = prev?.slots[key];
        const name = a?.name ?? b?.name ?? null;
        const count = a?.count ?? 0;
        const countDelta = prev ? count - (b?.count ?? 0) : 0;
        const p = unitPrice(name);
        return {
          key,
          name,
          icon: name ? (ITEM_BY_REF("ITEM", name)?.[0]?.icon ?? null) : null,
          count,
          countDelta,
          div: p != null ? p * count : null,
          delta: p != null ? p * countDelta : null,
        };
      });
      rows.sort(
        (a, b) =>
          (b.div ?? -1) - (a.div ?? -1) ||
          Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0) ||
          b.count - a.count,
      );

      const summary = snapshotSummaries.value.find((s) => s.idx === idx)!;
      return {
        tab,
        idx,
        at: cur.at,
        prev,
        total: summary.total,
        rows,
        unnamed: rows.filter((r) => !r.name && r.count > 0).length,
        net: summary.net ?? 0,
        options: snapshotSummaries.value,
      };
    });

    type Summary = (typeof snapshotSummaries.value)[number];
    function optionLabel(s: Summary): string {
      const parts = [clockTime(s.at), ago(s.at), fmt(s.total)];
      if (s.net != null) parts.push(fmt(s.net, true));
      return parts.join(" · ");
    }

    // Advance the clock only at the moment a visible "ago" label changes (each second
    // while something is under a minute old, else at the next minute or hour), and only
    // while the overlay is shown.
    const shownTimes = computed(() => {
      if (!view.value) return [];
      const times = view.value.options.map((s) => s.at);
      if (unchanged.value) times.push(unchanged.value.at);
      return times;
    });
    let tickTimer: ReturnType<typeof setTimeout> | undefined;
    function scheduleTick() {
      clearTimeout(tickTimer);
      if (!wm.active.value) return;
      const t0 = Date.now();
      let next = Infinity;
      for (const at of shownTimes.value)
        next = Math.min(next, nextLabelChange(at, t0));
      if (next === Infinity) return;
      tickTimer = setTimeout(() => {
        now.value = Date.now();
        scheduleTick();
      }, next - t0);
    }
    watch(wm.active, (active) => {
      if (active) now.value = Date.now();
      scheduleTick();
    });
    watch(shownTimes, scheduleTick);
    scheduleTick();

    const hiddenSlots = computed(() => {
      const read = lastRead.value;
      const v = view.value;
      // only meaningful while looking at the snapshot that read was merged into
      if (!read || !v || read.tab !== v.tab) return 0;
      if (v.idx !== (props.config.history[v.tab]?.length ?? 0) - 1) return 0;
      return read.slots.filter((s) => s.count === null).length;
    });

    /** Stored tabs in stash-type order, with their latest value. */
    const tabList = computed(() => {
      return STASH_TAB_TYPES.filter((tab) => props.config.tabs[tab]).map(
        (tab) => ({
          tab,
          label: tabLabel(tab),
          total: valueOf(props.config.tabs[tab].slots),
        }),
      );
    });

    function selectTab(tab: string) {
      selectedTab.value = tab;
    }

    function pickSnapshot(tab: string, e: Event) {
      viewIdx.value = {
        ...viewIdx.value,
        [tab]: Number((e.target as HTMLSelectElement).value),
      };
    }

    /** Format a divine amount in div or the core currency; `signed` adds +/-. */
    function fmt(div: number, signed = false): string {
      const v = autoCurrency(Math.abs(div));
      const sign = signed ? (div < 0 ? "−" : div > 0 ? "+" : "") : "";
      return `${sign}${displayRounding(v.min)} ${v.currency}`;
    }

    function signClass(v: number) {
      return v > 0
        ? "text-green-400"
        : v < 0
          ? "text-red-400"
          : "text-gray-500";
    }

    function ago(at: number): string {
      const sec = Math.floor((Math.max(now.value, at) - at) / 1000);
      if (sec < 5) return t(":just_now");
      if (sec < 60) return t(":seconds_ago", [sec]);
      const min = Math.floor(sec / 60);
      if (min < 120) return t(":minutes_ago", [min]);
      return t(":hours_ago", [Math.floor(min / 60)]);
    }

    /** Human duration, e.g. "40 s", "45 min" or "2.5 h". */
    function span(ms: number): string {
      const sec = Math.round(ms / 1000);
      if (sec < 60) return `${sec} s`;
      const min = ms / 60000;
      return min < 120
        ? `${Math.round(min)} min`
        : `${(min / 60).toFixed(1)} h`;
    }

    return {
      t,
      error,
      unchanged,
      lastRead,
      view,
      grandTotal,
      recent,
      hiddenSlots,
      pickSnapshot,
      tabList,
      selectTab,
      tabLabel,
      fmt,
      signClass,
      ago,
      span,
      optionLabel,
    };
  },
});

function clockTime(at: number): string {
  return DateTime.fromMillis(at).toFormat("HH:mm:ss");
}

/** When the "ago" label for `at` next changes (see `ago`), as an epoch time. */
function nextLabelChange(at: number, t: number): number {
  const age = Math.max(0, t - at);
  if (age < 5000) return at + 5000;
  if (age < 60_000) return at + (Math.floor(age / 1000) + 1) * 1000;
  if (age < 120 * 60_000) return at + (Math.floor(age / 60_000) + 1) * 60_000;
  return at + (Math.floor(age / 3_600_000) + 1) * 3_600_000;
}

function sameCounts(a: Slots, b: Slots): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => b[k]?.count === a[k].count);
}

/** "socketables_soulcores" -> "Soulcores", "currency" -> "Currency" */
function tabLabel(tab: string): string {
  const name = tab.replace(/^socketables_/, "").replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

function itemNameFromClipboard(text: string): string | null {
  const lines = text.split(/\r?\n/);
  const rarity = lines.findIndex((l) => l.startsWith("Rarity:"));
  if (rarity === -1 || rarity + 1 >= lines.length) return null;
  const name = lines[rarity + 1].trim();
  return name && !name.startsWith("--") ? name : null;
}
</script>
