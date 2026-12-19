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
            {{ t(":vs_previous", [span(view.at - view.prev.at)]) }}
          </div>
          <div
            v-if="unchanged && unchanged.tab === view.tab"
            class="text-gray-400"
          >
            {{ t(":unchanged", [ago(unchanged.at)]) }}
          </div>
          <div v-if="missedSlots.covered" class="text-orange-400">
            {{ t(":hidden", [missedSlots.covered]) }}
          </div>
          <div v-if="missedSlots.unreadable" class="text-orange-400">
            {{ t(":unreadable", [missedSlots.unreadable]) }}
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
                <span :title="row.approx ? t(':approx_title') : undefined"
                  >×{{ row.approx ? "~" : "" }}{{ row.count }}</span
                >
              </span>
              <span
                class="w-20 whitespace-nowrap text-right"
                :title="row.approx ? t(':approx_title') : undefined"
                >{{ row.approx && row.div != null ? "~" : ""
                }}{{ row.div != null ? fmt(row.div) : "—" }}</span
              >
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
import { CLIENT_STRINGS, ITEM_BY_REF } from "@/assets/data";
import { useI18nNs } from "@/web/i18n";
import type {
  StashValueWidget,
  WidgetManager,
  WidgetSpec,
} from "@/web/overlay/interfaces";
import type { StashReadResult } from "@ipc/types";
import { STASH_TAB_TYPES } from "@ipc/stash-tab-types";
import {
  useStashHistory,
  type StashHistoryData,
  type StashSnapshot,
} from "./history";

/** How long a read stays usable for naming slots by price-checking them. */
const LABEL_WINDOW_MS = 10 * 60 * 1000;
export const DEFAULT_HISTORY_LIMIT = 20;
export const DEFAULT_MIN_SNAPSHOT_MINUTES = 2;

interface Row {
  key: string;
  name: string | null;
  icon: string | null;
  count: number;
  /** count shown abbreviated in game ("19K"): a lower bound */
  approx: boolean;
  /** count change vs the preceding snapshot */
  countDelta: number;
  /** value in divines at current prices, null if unpriced */
  div: number | null;
  /** value change vs the preceding snapshot at current prices, null if unpriced */
  delta: number | null;
}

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
    const store = useStashHistory();

    if (props.config.wmFlags[0] === "uninitialized") {
      // Centre-top: clear of the stash panel (left) so the widget never ends up in the
      // screenshot that is being read.
      props.config.anchor = { pos: "tc", x: 50, y: 12 };
      props.config.readKey = null;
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
    props.config.historyLimit ??= {};
    props.config.minSnapshotMinutes ??= DEFAULT_MIN_SNAPSHOT_MINUTES;
    store.load().then((data) => migrateLegacy(data));
    // apply lowered snapshot limits once settings are saved (the config is replaced then)
    watch(
      () => props.config.historyLimit,
      (limits) => {
        for (const [tab, limit] of Object.entries(limits ?? {})) {
          store.trim(tab, limit);
        }
      },
      { immediate: true },
    );

    /** Move snapshots kept in the config by earlier versions into the history file. */
    function migrateLegacy(data: StashHistoryData) {
      const cfg = props.config;
      if (!cfg.history && !cfg.tabs && !cfg.slotNames) return;
      const legacy = { ...cfg.history };
      for (const [tab, state] of Object.entries(cfg.tabs ?? {})) {
        // configs from before history existed: the stored state is the only snapshot
        legacy[tab] ??= [{ at: state.readAt, slots: state.slots }];
      }
      for (const [tab, snaps] of Object.entries(legacy)) {
        const names = (data.names[tab] ??= {});
        const known = new Set((data.history[tab] ?? []).map((s) => s.at));
        const added: StashSnapshot[] = [];
        for (const snap of snaps) {
          const counts: Record<string, number> = {};
          for (const [key, slot] of Object.entries(snap.slots)) {
            counts[key] = slot.count;
            if (slot.name) names[key] ??= slot.name;
          }
          if (!known.has(snap.at)) added.push({ at: snap.at, counts });
        }
        data.history[tab] = [...(data.history[tab] ?? []), ...added].sort(
          (a, b) => a.at - b.at,
        );
      }
      for (const [tab, learned] of Object.entries(cfg.slotNames ?? {})) {
        data.learned[tab] = { ...learned, ...data.learned[tab] };
      }
      // drop the config copy only once the history file has it
      store.save().then((ok) => {
        if (!ok) return;
        delete props.config.history;
        delete props.config.tabs;
        delete props.config.slotNames;
      });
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

    const readHandler = MainProcess.onEvent(
      "MAIN->CLIENT::stash-read",
      async (e) => {
        const data = await store.load();
        now.value = Date.now();
        error.value = e.error;
        lastRead.value = e.result ? { ...e.result, at: Date.now() } : null;
        unchanged.value = null;
        if (e.result?.tab) {
          const tab = e.result.tab;
          selectedTab.value = tab;
          if (mergeRead(data, e.result)) {
            queuePricesFetch();
          } else {
            const history = data.history[tab];
            unchanged.value = { tab, at: history[history.length - 1].at };
          }
          // back to viewing the latest snapshot
          viewIdx.value = Object.fromEntries(
            Object.entries(viewIdx.value).filter(([k]) => k !== tab),
          );
        }
        wm.show(props.config.wmId);
        wm.bringToTop(props.config.wmId);
      },
    );

    // Price-checking an item while its stash tab is open names the slot under the cursor.
    const itemHandler = MainProcess.onEvent("MAIN->CLIENT::item-text", (e) => {
      const read = lastRead.value;
      const data = store.data.value;
      if (!data || !read?.tab || Date.now() - read.at > LABEL_WINDOW_MS) return;
      const name = itemNameFromClipboard(e.clipboard);
      if (!name) return;
      const ratio = window.devicePixelRatio || 1;
      const px = (e.position.x - window.screenX) * ratio;
      const py = (e.position.y - window.screenY) * ratio;
      const k = read.scale ?? 1; // cell size scales with the game window height
      const slot = read.slots.find(
        (s) =>
          px >= s.x + 4 * k &&
          px < s.x + 78 * k &&
          py >= s.y + 4 * k &&
          py < s.y + 78 * k,
      );
      if (!slot) return;
      // The tab read last may no longer be open: an item checked on another tab lands over
      // one of its slots all the same. Only learn the name of a stack whose size matches
      // the count read in that slot.
      const stack = stackSizeFromClipboard(e.clipboard);
      if (stack === null || !slot.count) return;
      const fits = slot.approx
        ? stack >= slot.count && stack < slot.count + 100
        : stack === slot.count;
      if (!fits) return;
      const learned = (data.learned[read.tab] ??= {});
      if (learned[slot.key] === name) return;
      learned[slot.key] = name;
      store.save();
    });

    onUnmounted(() => {
      readHandler.abort();
      itemHandler.abort();
      clearTimeout(tickTimer);
    });

    /**
     * Fold a read into the tab's history as a new snapshot. Returns false (and changes
     * nothing) when no count changed and the latest snapshot is younger than
     * `minSnapshotMinutes`.
     */
    function mergeRead(data: StashHistoryData, read: StashReadResult): boolean {
      const cfg = props.config;
      const tab = read.tab!;
      const history = (data.history[tab] ??= []);
      const latest = history[history.length - 1] as StashSnapshot | undefined;
      const merged: Record<string, number> = { ...latest?.counts };
      const approx = new Set(latest?.approx);
      const names = (data.names[tab] ??= {});
      for (const s of read.slots) {
        if (s.name && names[s.key] !== s.name) names[s.key] = s.name;
        // unreadable slots (covered or unrecognised digits) keep their previous count
        if (s.count === null) continue;
        merged[s.key] = s.count;
        if (s.approx) approx.add(s.key);
        else approx.delete(s.key);
      }
      // empty slots are left out
      const counts = Object.fromEntries(
        Object.entries(merged).filter(([, n]) => n > 0),
      );
      for (const key of approx) if (!counts[key]) approx.delete(key);

      const minMs =
        (cfg.minSnapshotMinutes ?? DEFAULT_MIN_SNAPSHOT_MINUTES) * 60_000;
      if (
        latest &&
        Date.now() - latest.at < minMs &&
        sameCounts(latest.counts, counts)
      ) {
        // no new snapshot, but keep what is known about the counts current (e.g. a stack
        // first read as "19K" by a reader that didn't flag abbreviations)
        const known = [...approx].sort();
        if (known.join() !== [...(latest.approx ?? [])].sort().join()) {
          if (known.length) latest.approx = known;
          else delete latest.approx;
          store.save();
        }
        return false;
      }

      const snapshot: StashSnapshot = { at: Date.now(), counts };
      if (approx.size) snapshot.approx = [...approx];
      history.push(snapshot);
      const limit = cfg.historyLimit[tab] ?? DEFAULT_HISTORY_LIMIT;
      if (history.length > limit) history.splice(0, history.length - limit);
      store.save();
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

    function valueOf(tab: string, snap: StashSnapshot): number {
      let sum = 0;
      for (const [key, count] of Object.entries(snap.counts)) {
        const p = unitPrice(store.nameOf(tab, key));
        if (p != null) sum += p * count;
      }
      return sum;
    }

    /** tab -> its snapshots, oldest first; only tabs with at least one */
    const histories = computed(() => {
      const history = store.data.value?.history ?? {};
      return STASH_TAB_TYPES.filter((tab) => history[tab]?.length).map(
        (tab) => [tab, history[tab]] as const,
      );
    });

    /** Stored tabs in stash-type order, with their latest value. */
    const tabList = computed(() =>
      histories.value.map(([tab, snaps]) => ({
        tab,
        label: tabLabel(tab),
        total: valueOf(tab, snaps[snaps.length - 1]),
      })),
    );

    const grandTotal = computed(() =>
      tabList.value.reduce((a, entry) => a + entry.total, 0),
    );

    /**
     * Change across every tab snapshotted within the snapshot window of the most recent
     * snapshot (any tab), each vs its own preceding snapshot. The rate is the sum of the
     * per-tab rates, so tabs whose preceding snapshots are of different ages combine
     * correctly.
     */
    const recent = computed(() => {
      const windowMs =
        (props.config.minSnapshotMinutes ?? DEFAULT_MIN_SNAPSHOT_MINUTES) *
        60_000;
      let newest = 0;
      for (const [, snaps] of histories.value) {
        newest = Math.max(newest, snaps[snaps.length - 1].at);
      }
      let net = 0;
      let perHour: number | null = null;
      const tabs: string[] = [];
      for (const [tab, snaps] of histories.value) {
        if (snaps.length < 2) continue;
        const cur = snaps[snaps.length - 1];
        const prev = snaps[snaps.length - 2];
        if (newest - cur.at > windowMs) continue;
        const change = valueOf(tab, cur) - valueOf(tab, prev);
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
      if (picked && histories.value.some(([tab]) => tab === picked))
        return picked;
      let best: string | null = null;
      let bestAt = -1;
      for (const [tab, snaps] of histories.value) {
        const at = snaps[snaps.length - 1].at;
        if (at > bestAt) {
          best = tab;
          bestAt = at;
        }
      }
      return best;
    });

    /**
     * Value and change of every kept snapshot of the viewed tab, newest first. Depends only
     * on history and prices: picking a snapshot or the clock advancing reuses it.
     */
    const snapshotSummaries = computed(() => {
      const tab = viewTab.value;
      const snapshots = tab ? (store.data.value?.history[tab] ?? []) : [];
      const totals = snapshots.map((s) => valueOf(tab!, s));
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
      const snapshots = tab ? (store.data.value?.history[tab] ?? []) : [];
      if (!tab || !snapshots.length) return null;
      const latest = snapshots.length - 1;
      const idx = Math.min(viewIdx.value[tab] ?? latest, latest);
      // each snapshot is compared with the one just before it
      const cur = snapshots[idx];
      const prev = idx > 0 ? snapshots[idx - 1] : null;
      const approx = new Set(cur.approx);

      const keys = new Set([
        ...Object.keys(cur.counts),
        ...Object.keys(prev?.counts ?? {}),
      ]);
      const rows: Row[] = [...keys].map((key) => {
        const name = store.nameOf(tab, key);
        const count = cur.counts[key] ?? 0;
        const countDelta = prev ? count - (prev.counts[key] ?? 0) : 0;
        const p = unitPrice(name);
        return {
          key,
          name,
          icon: name ? (ITEM_BY_REF("ITEM", name)?.[0]?.icon ?? null) : null,
          count,
          approx: approx.has(key),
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
      for (const at of shownTimes.value) {
        next = Math.min(next, nextLabelChange(at, t0));
      }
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

    /** Slots of the last read that kept their previous count, by reason. */
    const missedSlots = computed(() => {
      const read = lastRead.value;
      const v = view.value;
      const none = { covered: 0, unreadable: 0 };
      // only meaningful while looking at the snapshot that read was merged into
      if (!read || !v || read.tab !== v.tab) return none;
      if (v.idx !== v.options.length - 1) return none;
      for (const s of read.slots) {
        if (s.count !== null) continue;
        if (s.unreadable) none.unreadable++;
        else none.covered++;
      }
      return none;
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
      missedSlots,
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

function sameCounts(
  a: Record<string, number>,
  b: Record<string, number>,
): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => b[k] === a[k]);
}

/** "socketables_soulcores" -> "Soulcores", "currency" -> "Currency" */
function tabLabel(tab: string): string {
  const name = tab.replace(/^socketables_/, "").replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function itemNameFromClipboard(text: string): string | null {
  const lines = text.split(/\r?\n/);
  const rarity = lines.findIndex((l) => l.startsWith("Rarity:"));
  if (rarity === -1 || rarity + 1 >= lines.length) return null;
  const name = lines[rarity + 1].trim();
  return name && !name.startsWith("--") ? name : null;
}

/** "Stack Size: 1,575/5,000" -> 1575; null for items that don't stack */
function stackSizeFromClipboard(text: string): number | null {
  const prefix = CLIENT_STRINGS.STACK_SIZE;
  const line = text.split(/\r?\n/).find((l) => l.startsWith(prefix));
  if (!line) return null;
  // the thousands separator depends on the client's language
  const value = parseInt(line.slice(prefix.length).replace(/[^\d/]/g, ""), 10);
  return Number.isNaN(value) ? null : value;
}
</script>
