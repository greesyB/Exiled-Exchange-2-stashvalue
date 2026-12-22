<template>
  <Widget
    :config="config"
    move-handles="tl"
    :inline-edit="false"
    :removable="false"
  >
    <div
      class="widget-default-style flex flex-col gap-1 p-2"
      style="width: 48rem"
    >
      <div class="flex items-baseline gap-2">
        <span class="font-bold">{{ t(":name") }}</span>
        <span class="text-gray-400">{{ t(":net_worth") }}</span>
        <span>{{ fmt(grandTotal) }}</span>
        <span class="truncate text-gray-500" :title="t(':league_title')">{{
          league
        }}</span>
        <div class="ml-auto flex gap-px rounded bg-gray-800 p-px">
          <button
            v-for="m in modes"
            :key="m"
            class="rounded px-2"
            :class="mode === m ? 'bg-gray-600' : 'text-gray-400'"
            @click="mode = m"
          >
            {{ t(`:mode_${m}`) }}
          </button>
        </div>
      </div>

      <div v-if="problem" class="rounded bg-red-900 px-2 py-1">
        {{ t(`:history_${problem}`) }}
      </div>
      <div v-if="saveFailed" class="rounded bg-red-900 px-2 py-1">
        {{ t(":save_failed") }}
      </div>
      <div v-if="restoredFrom != null" class="text-orange-400">
        {{ t(":history_restored", [dateTime(restoredFrom)]) }}
      </div>
      <div v-if="backupFailed" class="text-orange-400">
        {{ t(":backup_failed") }}
      </div>
      <div v-if="error" class="rounded bg-red-900 px-2 py-1">{{ error }}</div>
      <div v-else-if="!tabList.length && !problem" class="text-gray-400">
        {{ lastRead && !lastRead.tab ? t(":no_tab") : t(":hint") }}
      </div>

      <!-- the session picked in the list, else the latest -->
      <div
        v-if="card"
        class="flex flex-col gap-0.5 rounded border border-gray-700 px-2 py-1"
      >
        <div class="flex items-center gap-2">
          <span class="font-bold">{{ t(":session") }}</span>
          <span
            v-if="card.open"
            class="rounded bg-green-900 px-1 text-xs text-green-300"
            >{{ t(":session_open") }}</span
          >
          <span v-else class="text-gray-500">{{
            dateTime(card.session.openedAt)
          }}</span>
          <span
            v-if="card.perHour != null"
            class="ml-auto text-lg"
            :class="signClass(card.perHour)"
            >{{ fmt(card.perHour, true) }}{{ t(":per_hour") }}</span
          >
          <button
            v-if="card.open"
            class="btn"
            :class="{ 'ml-auto': card.perHour == null }"
            @click="endCard"
          >
            {{ t(":end_session") }}
          </button>
        </div>
        <div class="flex items-baseline gap-3">
          <span v-if="card.start != null" class="text-gray-400">
            {{ clockTime(card.start) }} → {{ clockTime(card.end) }} ·
            {{ span(card.end - card.start) }}
          </span>
          <span v-else class="text-gray-400">{{ t(":no_clock") }}</span>
          <span class="ml-auto text-gray-400">{{ t(":revenue") }}</span>
          <span class="text-green-400">{{ fmt(card.revenue) }}</span>
          <span class="text-gray-400">{{ t(":cost") }}</span>
          <span class="text-red-400">{{ fmt(card.cost) }}</span>
          <span class="text-gray-400">{{ t(":net") }}</span>
          <span :class="signClass(card.net)">{{ fmt(card.net, true) }}</span>
        </div>
        <div
          v-if="card.session.clockTab && card.start != null"
          class="text-gray-500"
        >
          {{
            t(":timed_from", [
              tabLabel(card.session.clockTab),
              clockTime(card.start),
            ])
          }}
        </div>
        <div class="flex flex-wrap gap-1">
          <div
            v-for="tb in card.tabs"
            :key="tb.tab"
            class="flex items-center gap-1.5 rounded bg-gray-800 px-1.5"
          >
            <span :class="{ 'text-gray-500 line-through': tb.excluded }">{{
              tabLabel(tb.tab)
            }}</span>
            <span
              v-if="tb.isNew"
              class="text-gray-400"
              :title="t(':tab_new_title')"
              >{{ t(":tab_new") }}</span
            >
            <span v-else-if="tb.missing" class="text-orange-400">{{
              t(":tab_missing")
            }}</span>
            <span
              v-else
              :class="tb.excluded ? 'text-gray-500' : signClass(tb.net)"
              >{{ fmt(tb.net, true) }}</span
            >
            <span
              v-if="tb.stale && tb.since != null"
              class="text-orange-400"
              :title="t(':tab_stale_title')"
              >{{ t(":tab_stale", [ago(tb.since)]) }}</span
            >
            <i
              v-if="tb.tab === card.session.clockTab"
              class="fas fa-stopwatch text-gray-300"
              :title="t(':clock_tab')"
            ></i>
            <button
              v-else-if="tb.since != null"
              class="text-gray-600 hover:text-gray-200"
              :title="t(':time_from_tab')"
              @click="setClock(tb.tab)"
            >
              <i class="fas fa-stopwatch"></i>
            </button>
            <button
              v-if="!tb.isNew"
              class="text-gray-600 hover:text-gray-200"
              :title="t(tb.excluded ? ':include_tab' : ':exclude_tab')"
              @click="toggleTab(tb.tab)"
            >
              <i :class="tb.excluded ? 'fas fa-eye' : 'fas fa-eye-slash'"></i>
            </button>
          </div>
        </div>
        <div v-if="card.notRead.length" class="text-gray-400">
          {{ t(":not_read", [card.notRead.map(tabLabel).join(", ")]) }}
        </div>
      </div>

      <!-- Sessions: every session, and the changes of the one picked -->
      <div
        v-if="mode === 'sessions' && card"
        class="flex gap-2 border-t border-gray-700 pt-1"
      >
        <div
          class="flex max-h-[50vh] w-40 shrink-0 flex-col gap-px overflow-y-auto"
        >
          <button
            v-for="item in sessionList"
            :key="item.idx"
            class="flex shrink-0 flex-wrap items-baseline gap-x-1 rounded px-1.5 py-0.5 text-left"
            :class="
              item.idx === card.idx
                ? 'bg-gray-700'
                : 'text-gray-400 hover:bg-gray-800'
            "
            @click="selectedSession = item.idx"
          >
            <span class="truncate">{{ dateTime(item.at) }}</span>
            <span
              class="ml-auto whitespace-nowrap text-xs"
              :class="signClass(item.net)"
              >{{ fmt(item.net, true) }}</span
            >
            <span
              v-if="item.worth != null"
              class="w-full truncate text-xs text-gray-500"
              :title="t(':session_worth_title')"
              >{{ t(":net_worth") }} {{ fmt(item.worth) }}</span
            >
          </button>
        </div>
        <div class="flex max-h-[50vh] min-w-0 flex-1 flex-col overflow-y-auto">
          <div class="flex gap-2 pb-0.5 text-xs text-gray-500">
            <span class="w-6 shrink-0"></span>
            <span class="flex-1">{{ t(":col_item") }}</span>
            <span class="w-24">{{ t(":col_tab") }}</span>
            <span class="w-16 text-right">{{ t(":col_count") }}</span>
            <span class="w-16 text-right">{{ t(":col_price") }}</span>
            <span class="w-20 text-right">{{ t(":col_change") }}</span>
            <span class="w-5"></span>
          </div>
          <div v-if="!card.rows.length" class="text-gray-500">
            {{ t(":no_changes") }}
          </div>
          <div
            v-for="row in card.rows"
            :key="`${row.tab}|${row.key}`"
            class="flex items-center gap-2 py-0.5"
            :class="{
              'opacity-40': row.excluded || card.excludedTabs.has(row.tab),
            }"
          >
            <div class="h-6 w-6 shrink-0">
              <img
                v-if="iconOf(row.name)"
                :src="iconOf(row.name)!"
                class="max-h-full max-w-full"
              />
            </div>
            <span
              class="flex-1 truncate"
              :class="{
                'italic text-gray-500': !row.name,
                'line-through': row.excluded,
              }"
              >{{ row.name ?? t(":unknown_slot", [row.key]) }}</span
            >
            <span class="w-24 truncate text-gray-400">{{
              tabLabel(row.tab)
            }}</span>
            <span
              class="w-16 whitespace-nowrap text-right"
              :class="signClass(row.n)"
              :title="row.approx ? t(':approx_title') : undefined"
              >{{ row.approx ? "~" : "" }}{{ row.n > 0 ? "+" : ""
              }}{{ row.n }}</span
            >
            <span class="w-16 whitespace-nowrap text-right text-gray-400">{{
              row.price != null ? fmt(row.price) : "—"
            }}</span>
            <span
              class="w-20 whitespace-nowrap text-right"
              :class="signClass(row.change ?? 0)"
              >{{ row.change != null ? fmt(row.change, true) : "—" }}</span
            >
            <button
              class="w-5 text-gray-600 hover:text-gray-200"
              :title="t(row.excluded ? ':include_row' : ':exclude_row')"
              @click="toggleRow(row.tab, row.key)"
            >
              <i :class="row.excluded ? 'fas fa-undo' : 'fas fa-times'"></i>
            </button>
          </div>
        </div>
      </div>

      <!-- Tabs: stored tabs, and every item in them or one tab's snapshots -->
      <div
        v-if="mode === 'tabs' && tabList.length"
        class="flex gap-2 border-t border-gray-700 pt-1"
      >
        <div class="flex w-32 shrink-0 flex-col gap-px">
          <button
            class="flex flex-col rounded px-1.5 py-0.5 text-left"
            :class="showAll ? 'bg-gray-700' : 'text-gray-400 hover:bg-gray-800'"
            @click="showAll = true"
          >
            <span class="truncate">{{ t(":all_tabs") }}</span>
            <span class="text-xs text-gray-500">{{ fmt(grandTotal) }}</span>
          </button>
          <button
            v-for="entry in tabList"
            :key="entry.tab"
            class="flex flex-col rounded px-1.5 py-0.5 text-left"
            :class="
              !showAll && view && entry.tab === view.tab
                ? 'bg-gray-700'
                : 'text-gray-400 hover:bg-gray-800'
            "
            @click="selectTab(entry.tab)"
          >
            <span class="flex items-center gap-1 truncate"
              >{{ entry.label
              }}<span
                v-if="entry.inSession"
                class="h-1.5 w-1.5 shrink-0 rounded-full bg-green-400"
                :title="t(':in_session')"
              ></span
            ></span>
            <span class="text-xs text-gray-500">{{ fmt(entry.total) }}</span>
          </button>
        </div>

        <!-- every item across the stored tabs, at their latest snapshots -->
        <div
          v-if="showAll"
          class="flex max-h-[50vh] min-w-0 flex-1 flex-col overflow-y-auto"
        >
          <div
            v-for="row in allRows"
            :key="`${row.tab}|${row.key}`"
            class="flex items-center gap-2 py-0.5"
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
            <span class="w-24 truncate text-gray-400">{{
              tabLabel(row.tab)
            }}</span>
            <span
              class="w-20 whitespace-nowrap text-right text-gray-400"
              :title="row.approx ? t(':approx_title') : undefined"
              >×{{ row.approx ? "~" : "" }}{{ row.count }}</span
            >
            <span
              class="w-20 whitespace-nowrap text-right"
              :title="row.approx ? t(':approx_title') : undefined"
              >{{ row.approx && row.div != null ? "~" : ""
              }}{{ row.div != null ? fmt(row.div) : "—" }}</span
            >
          </div>
        </div>

        <div v-else-if="view" class="flex min-w-0 flex-1 flex-col gap-1">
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
import { until } from "@vueuse/core";
import { DateTime } from "luxon";
import Widget from "@/web/overlay/Widget.vue";
import {
  DEFAULT_SESSION_IDLE_MINUTES,
  stashValueInstance,
} from "./widget-config";
import { MainProcess } from "@/web/background/IPC";
import {
  compareSnapshots,
  keptNames,
  nameItem,
  updateLayoutNames,
} from "./slot-names";
import { useLeagues } from "@/web/background/Leagues";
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
  type StashSession,
  type StashSnapshot,
} from "./history";
import {
  buildSessions,
  closeExpired,
  endSession,
  priceOpenSession,
  priceSessions,
  recordRead,
  sessionWorth,
  snapshotValue,
  rowId,
  summarize,
} from "./sessions";

/** How long a read stays usable for naming slots by price-checking them. */
const LABEL_WINDOW_MS = 10 * 60 * 1000;
/** How long a read waits for the league list, which only loads when the app starts. */
const LEAGUES_WAIT_MS = 5000;
export const DEFAULT_HISTORY_LIMIT = 20;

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
    // one widget: every copy would handle every read, and copies sharing a hotkey make
    // EE2 drop it (see keepOneStashValueWidget)
    instances: "single",
    initInstance: stashValueInstance,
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
    const {
      findPriceByQuery,
      autoCurrency,
      queuePricesFetch,
      pricesVersion,
      pricesLeague,
    } = usePoeninja();
    const store = useStashHistory();
    const { isLoading: leaguesLoading } = useLeagues();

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
    props.config.sessionIdleMinutes ??= DEFAULT_SESSION_IDLE_MINUTES;
    delete props.config.minSnapshotMinutes; // replaced by sessions

    function idleMs() {
      return (
        (props.config.sessionIdleMinutes ?? DEFAULT_SESSION_IDLE_MINUTES) *
        60_000
      );
    }

    const preparedLeagues = new Set<string>();
    /**
     * The selected league's history, brought up to date the first time it is used; null if it
     * can't be loaded.
     */
    async function loadHistory(): Promise<StashHistoryData | null> {
      const data = await store.load();
      const league = store.league.value;
      if (data && league && !preparedLeagues.has(league)) {
        preparedLeagues.add(league);
        prepareHistory(data);
        trimAll();
      }
      return data;
    }

    function prepareHistory(data: StashHistoryData) {
      migrateLegacy(data);
      const hasHistory = Object.values(data.history).some((s) => s.length);
      if (!data.sessions.length && hasHistory) {
        // history from before sessions existed
        buildSessions(data, Date.now(), idleMs(), store.nameOf);
        store.save();
      } else if (closeExpired(data, Date.now(), idleMs(), store.nameOf)) {
        store.save();
      }
    }
    loadHistory();
    const resetView = () => {
      // what is on screen belongs to the league before
      lastRead.value = null;
      error.value = null;
      unchanged.value = null;
      selectedTab.value = null;
      showAll.value = false;
      selectedSession.value = null;
      viewIdx.value = {};
      now.value = Date.now();
      loadHistory();
    };
    // sync: a read that was waiting for the league list must not be cleared after it's in
    watch(store.league, resetView, { flush: "sync" });
    // sessions keep the prices of their reads, so have them ready
    queuePricesFetch();
    // apply lowered snapshot limits once settings are saved (the config is replaced then)
    watch(() => props.config.historyLimit, trimAll);
    function trimAll() {
      for (const [tab, limit] of Object.entries(
        props.config.historyLimit ?? {},
      )) {
        store.trim(tab, limit);
      }
    }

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
        data.learned ??= {};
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
    /** set when the last read changed nothing; `at` = the tab's latest snapshot */
    const unchanged = shallowRef<{ tab: string; at: number } | null>(null);
    const mode = shallowRef<"tabs" | "sessions">("tabs");
    /** tab picked in the sidebar; a new read switches to the tab that was read */
    const selectedTab = shallowRef<string | null>(null);
    /** "All tabs" is picked in the sidebar */
    const showAll = shallowRef(false);
    /** index of the session picked in the list; null = the latest */
    const selectedSession = shallowRef<number | null>(null);
    /** per tab: index of the snapshot being viewed (default: the latest) */
    const viewIdx = ref<Record<string, number>>({});
    /** clock for the "ago" labels and session expiry; advanced only when something changes */
    const now = shallowRef(Date.now());

    const readHandler = MainProcess.onEvent(
      "MAIN->CLIENT::stash-read",
      async (e) => {
        // a league that has ended is replaced once the league list is in: don't record for
        // it. If the list doesn't come, the selected league is still the best guess.
        await until(leaguesLoading).toBe(false, { timeout: LEAGUES_WAIT_MS });
        const data = await loadHistory();
        now.value = Date.now();
        error.value = e.error;
        // without the history a read can't be recorded: the widget says why
        lastRead.value =
          data && e.result ? { ...e.result, at: Date.now() } : null;
        unchanged.value = null;
        if (data && e.result?.tab) {
          const tab = e.result.tab;
          selectedTab.value = tab;
          showAll.value = false;
          selectedSession.value = null;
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

    // Price-checking an item while its stash tab is open names it, if it is in a slot that
    // can hold any item. The layout names every other slot, and nothing overrides that.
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
      if (!slot || slot.name) return;
      // The tab read last may no longer be open: an item checked on another tab lands over
      // one of its slots all the same. Only learn the name of a stack whose size matches
      // the count read in that slot.
      const stack = stackSizeFromClipboard(e.clipboard);
      if (stack === null || !slot.count) return;
      const fits = slot.approx
        ? stack >= slot.count && stack < slot.count + 100
        : stack === slot.count;
      if (!fits) return;
      if (nameItem(data, read.tab, slot.key, name)) {
        updatePrices(data);
        store.save();
      }
    });

    onUnmounted(() => {
      readHandler.abort();
      itemHandler.abort();
      clearTimeout(tickTimer);
    });

    /**
     * Fold a read into the tab's history and the open session. Unreadable slots keep their
     * previous counts. Returns false when no count changed.
     */
    function mergeRead(data: StashHistoryData, read: StashReadResult): boolean {
      const tab = read.tab!;
      updateLayoutNames(data, tab, read.slots);
      const latest = data.history[tab]?.at(-1);
      const merged: Record<string, number> = {};
      const approx = new Set(latest?.approx);
      for (const s of read.slots) {
        // unreadable slots (covered or unrecognised digits) keep their previous count
        if (s.count === null) {
          merged[s.key] = latest?.counts[s.key] ?? 0;
          continue;
        }
        merged[s.key] = s.count;
        if (s.approx) approx.add(s.key);
        else approx.delete(s.key);
      }
      // empty slots are left out
      const counts = Object.fromEntries(
        Object.entries(merged).filter(([, n]) => n > 0),
      );
      const changed = recordRead(
        data,
        tab,
        counts,
        [...approx],
        keptNames(latest, counts, data.names[tab]),
        Date.now(),
        idleMs(),
        store.nameOf,
      );
      updatePrices(data);
      store.trim(tab, props.config.historyLimit[tab] ?? DEFAULT_HISTORY_LIMIT);
      store.save();
      return changed;
    }

    /**
     * Once this league's prices are loaded: note them for the open session, and fill in what
     * ended ones are missing. Returns true if there is anything to save.
     */
    function updatePrices(data: StashHistoryData): boolean {
      if (!pricesLeague.value || pricesLeague.value !== store.league.value) {
        return false;
      }
      const open = priceOpenSession(
        data,
        Date.now(),
        idleMs(),
        store.nameOf,
        unitPrice,
      );
      return priceSessions(data, store.nameOf, unitPrice) || open;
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

    function iconOf(name: string | null): string | null {
      return name ? (ITEM_BY_REF("ITEM", name)?.[0]?.icon ?? null) : null;
    }

    function valueOf(tab: string, snap: StashSnapshot): number {
      return snapshotValue(tab, snap, store.nameOf, unitPrice) ?? 0;
    }

    /** tab -> its snapshots, oldest first; only tabs with at least one */
    const histories = computed(() => {
      const history = store.data.value?.history ?? {};
      return STASH_TAB_TYPES.filter((tab) => history[tab]?.length).map(
        (tab) => [tab, history[tab]] as const,
      );
    });

    const sessions = computed(() => store.data.value?.sessions ?? []);

    /** The session reads still join, if any (as of the last clock tick). */
    const openSession = computed(() => {
      const s = sessions.value.at(-1);
      if (!s || s.endedAt != null || now.value - s.lastAt >= idleMs())
        return null;
      return s;
    });

    /** Stored tabs in stash-type order, with their latest value. */
    const tabList = computed(() =>
      histories.value.map(([tab, snaps]) => ({
        tab,
        label: tabLabel(tab),
        total: valueOf(tab, snaps[snaps.length - 1]),
        inSession: !!openSession.value?.tabs[tab],
      })),
    );

    const grandTotal = computed(() =>
      tabList.value.reduce((a, entry) => a + entry.total, 0),
    );

    /** Every item across the stored tabs at their latest snapshots, most valuable first. */
    const allRows = computed(() => {
      const rows = histories.value.flatMap(([tab, snaps]) => {
        const latest = snaps[snaps.length - 1];
        const approx = new Set(latest.approx);
        return Object.entries(latest.counts).map(([key, count]) => {
          const name = store.nameOf(tab, key, latest);
          const p = unitPrice(name);
          return {
            tab,
            key,
            name,
            icon: iconOf(name),
            count,
            approx: approx.has(key),
            div: p != null ? p * count : null,
          };
        });
      });
      return rows.sort(
        (a, b) => (b.div ?? -1) - (a.div ?? -1) || b.count - a.count,
      );
    });

    /** The session picked in the list, else the latest, with its value. */
    const card = computed(() => {
      const data = store.data.value;
      const list = sessions.value;
      if (!data || !list.length) return null;
      const idx = Math.min(
        selectedSession.value ?? list.length - 1,
        list.length - 1,
      );
      const session = list[idx];
      const summary = summarize(
        data,
        session,
        now.value,
        idleMs(),
        store.nameOf,
        unitPrice,
      );
      // tabs of the session before that this one hasn't read yet
      const prev = list[idx - 1] as StashSession | undefined;
      const notRead =
        summary.open && prev
          ? Object.keys(prev.tabs).filter((tab) => !session.tabs[tab])
          : [];
      return {
        ...summary,
        idx,
        session,
        notRead,
        excludedTabs: new Set(session.excludedTabs),
      };
    });

    /** Every session, newest first, with its net (independent of the clock). */
    const sessionList = computed(() => {
      const data = store.data.value;
      if (!data) return [];
      return sessions.value
        .map((s, idx) => ({
          idx,
          at: s.openedAt,
          net: summarize(data, s, 0, idleMs(), store.nameOf, unitPrice).net,
          worth: sessionWorth(s),
        }))
        .reverse();
    });

    function endCard() {
      const data = store.data.value;
      const s = card.value?.session;
      if (!data || !s || s.endedAt != null) return;
      endSession(data, s, store.nameOf);
      updatePrices(data);
      store.save();
    }

    function setClock(tab: string) {
      const s = card.value?.session;
      if (!s) return;
      s.clockTab = tab;
      store.save();
    }

    function toggleTab(tab: string) {
      const s = card.value?.session;
      if (!s) return;
      s.excludedTabs = toggled(s.excludedTabs, tab);
      if (!s.excludedTabs.length) delete s.excludedTabs;
      store.save();
    }

    function toggleRow(tab: string, key: string) {
      const s = card.value?.session;
      if (!s) return;
      s.excluded = toggled(s.excluded, rowId(tab, key));
      if (!s.excluded.length) delete s.excluded;
      store.save();
    }

    // end a session once it has been idle long enough, and update prices when new ones
    // arrive: a read may have used old ones, and only then asked for a download
    watch(now, (t) => {
      const data = store.data.value;
      if (data && closeExpired(data, t, idleMs(), store.nameOf)) {
        updatePrices(data);
        store.save();
      }
    });
    watch(pricesVersion, () => {
      const data = store.data.value;
      if (data && updatePrices(data)) store.save();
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

      const changes = compareSnapshots(tab, prev, cur, store.nameOf);
      const rows: Row[] = changes.map(({ key, name, count, n }) => {
        const countDelta = prev ? n : 0;
        const p = unitPrice(name);
        return {
          key,
          name,
          icon: iconOf(name),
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
    // while something is under a minute old, else at the next minute or hour) or the open
    // session ends, and only while the overlay is shown.
    const shownTimes = computed(() => {
      const times: number[] = [];
      if (view.value) times.push(...view.value.options.map((s) => s.at));
      if (unchanged.value) times.push(unchanged.value.at);
      for (const tb of card.value?.tabs ?? []) {
        if (tb.stale && tb.since != null) times.push(tb.since);
      }
      return times;
    });
    /** when the last session stops taking reads, if it still does */
    const sessionExpiry = computed(() => {
      const s = sessions.value.at(-1);
      return s && s.endedAt == null ? s.lastAt + idleMs() : null;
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
      const expiry = sessionExpiry.value;
      if (expiry != null) next = Math.min(next, Math.max(expiry, t0 + 1000));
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
    watch([shownTimes, sessionExpiry], scheduleTick);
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
      showAll.value = false;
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
      const hours = Math.floor(min / 60);
      if (hours < 48) return t(":hours_ago", [hours]);
      return t(":days_ago", [Math.floor(hours / 24)]);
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
      league: store.league,
      problem: store.problem,
      restoredFrom: store.restoredFrom,
      saveFailed: store.saveFailed,
      backupFailed: store.backupFailed,
      unchanged,
      lastRead,
      mode,
      modes: ["tabs", "sessions"] as const,
      view,
      showAll,
      allRows,
      grandTotal,
      card,
      sessionList,
      selectedSession,
      endCard,
      setClock,
      toggleTab,
      toggleRow,
      missedSlots,
      pickSnapshot,
      tabList,
      selectTab,
      tabLabel,
      iconOf,
      fmt,
      signClass,
      ago,
      span,
      clockTime,
      dateTime,
      optionLabel,
    };
  },
});

function clockTime(at: number): string {
  return DateTime.fromMillis(at).toFormat("HH:mm:ss");
}

/** "14:02" today, else "Dec 18 14:02" */
function dateTime(at: number): string {
  const d = DateTime.fromMillis(at);
  return d.hasSame(DateTime.now(), "day")
    ? d.toFormat("HH:mm")
    : d.toFormat("LLL d HH:mm");
}

/** When the "ago" label for `at` next changes (see `ago`), as an epoch time. */
function nextLabelChange(at: number, t: number): number {
  const age = Math.max(0, t - at);
  if (age < 5000) return at + 5000;
  if (age < 60_000) return at + (Math.floor(age / 1000) + 1) * 1000;
  if (age < 120 * 60_000) return at + (Math.floor(age / 60_000) + 1) * 60_000;
  return at + (Math.floor(age / 3_600_000) + 1) * 3_600_000;
}

function toggled(list: string[] | undefined, item: string): string[] {
  const set = new Set(list);
  if (set.has(item)) set.delete(item);
  else set.add(item);
  return [...set];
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
