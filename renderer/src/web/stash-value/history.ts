// Stash Value snapshot history, stored by the host in apt-data/stash-history.json (next to
// config.json) rather than in the config: the config is copied, compared and broadcast on
// every save, and the settings window writes back a copy taken when it opened, which would
// drop snapshots taken meanwhile.
import { computed, readonly, ref, shallowRef } from "vue";
import { createGlobalState } from "@vueuse/core";
import { STASH_HISTORY_VERSION } from "@ipc/stash-history-version";
import { AppConfig } from "@/web/Config";
import { slotName } from "./slot-names";

export interface StashSnapshot {
  at: number;
  /** slot key -> stack count; empty slots are left out */
  counts: Record<string, number>;
  /** slot keys whose count was shown abbreviated ("19K"), so is a lower bound */
  approx?: string[];
  /** slot key -> item, for slots that can hold any item: known from price-checking it */
  names?: Record<string, string>;
  /** last time a read found these same counts (later than `at`) */
  seen?: number;
}

/** One tab's part in a session. */
export interface SessionTab {
  /** `at` of the tab's snapshot before the session (its baseline); null: no earlier snapshot */
  from: number | null;
  /** when the baseline was last confirmed by a read: the time its change is measured from */
  since: number | null;
  /** `at` of the tab's snapshot that ends the session; equal to `from` while unchanged */
  to: number;
}

/** A slot's change over a closed session. */
export interface FrozenRow {
  /** count change */
  n: number;
  /** a count on either side was abbreviated in game, so the change is approximate */
  a?: true;
  name?: string;
  /** unit price in divines when the session's prices were frozen */
  price?: number;
}

/**
 * Tab reads taken together: the change of each tab read in it, vs that tab's snapshot from
 * before the session. Timed from the baseline of `clockTab` (the first tab read that had
 * one) to the last read.
 */
export interface StashSession {
  /** tab -> its part, in the order the tabs were first read */
  tabs: Record<string, SessionTab>;
  clockTab: string | null;
  /** time of the first read */
  openedAt: number;
  /** time of the latest read */
  lastAt: number;
  /**
   * item name -> unit price in divines, kept up to date while the session is open. It may be
   * closed much later (the app was closed, or another league selected), at other prices.
   */
  prices?: Record<string, number>;
  /**
   * tab -> value in divines of every stored tab, read in the session or not, as of its last
   * read. Adds up to the net worth at the time. Missing if no prices were loaded.
   */
  worth?: Record<string, number>;
  /** set once the session has ended (equal to `lastAt`) */
  endedAt?: number;
  /** tab -> slot key -> change, frozen when the session ends, so trimming snapshots can't alter it */
  rows?: Record<string, Record<string, FrozenRow>>;
  /** the frozen rows have had their prices filled in */
  priced?: boolean;
  /** "tab|key" rows left out of the totals */
  excluded?: string[];
  /** tabs left out of the totals */
  excludedTabs?: string[];
}

/** Everything kept for one league. Leagues have separate stashes and prices. */
export interface StashHistoryData {
  /**
   * tab -> slot key -> item name, as the reader's layout knows it. Kept per league because a
   * new league can bring new tab layouts, which must not rename the slots of an old one.
   */
  names: Record<string, Record<string, string>>;
  /** tab -> slot key -> item name, from version 2; moved to the snapshots at the tab's next read */
  learned?: Record<string, Record<string, string>>;
  /** tab -> snapshots, oldest first; the last one is the tab's current state */
  history: Record<string, StashSnapshot[]>;
  /** oldest first; the last one may still be open */
  sessions: StashSession[];
}

/** The history file. Up to version 3 it was a single StashHistoryData, league unknown. */
interface StashHistoryFile {
  version: number;
  /** league id, as in EE2's league setting -> its history */
  leagues: Record<string, StashHistoryData>;
}

const SAVE_DELAY_MS = 500;

/**
 * Why the history can't be used. no_league: none is selected yet. The rest come from the host
 * (see main's stash-history-file.ts).
 */
export type HistoryProblem = "unreadable" | "damaged" | "newer" | "no_league";

export const useStashHistory = createGlobalState(() => {
  const file = ref<StashHistoryFile | null>(null);
  /** the league selected in EE2's settings, which reads are recorded for */
  const league = computed(() => AppConfig().leagueId || null);
  // Once the league list loads, EE2 replaces a league that has ended. History from before
  // leagues were stored belongs to the one selected until then.
  const leagueAtStart = league.value;
  /** the selected league's history; null until loaded */
  const data = computed(() =>
    file.value && league.value
      ? (file.value.leagues[league.value] ?? null)
      : null,
  );
  /** set while the history can't be loaded; nothing is recorded or saved until it is */
  const loadProblem = shallowRef<HistoryProblem | null>(null);
  /** the file was damaged, and replaced by the backup made at this time */
  const restoredFrom = shallowRef<number | null>(null);
  /** the latest save failed: changes since the last good one are only in memory */
  const saveFailed = shallowRef(false);
  const backupFailed = shallowRef(false);
  let loading: Promise<void> | null = null;
  /** ask for a backup with the next save, until one succeeds */
  let backupReason: string | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingSave: Promise<boolean> | null = null;
  let resolvePending: ((ok: boolean) => void) | null = null;

  /**
   * The selected league's history; the file is loaded once. Null if it can't be loaded: that
   * must never be taken for empty history, which the next save would write over the real one.
   * The next call tries again.
   */
  async function load(): Promise<StashHistoryData | null> {
    loading ??= fetchHistory().then((problem) => {
      loadProblem.value = problem;
      if (problem) loading = null;
    });
    await loading;
    if (!file.value || !league.value) return null;
    file.value.leagues[league.value] ??= leagueHistory(null);
    return data.value;
  }

  function leagueHistory(
    stored: Partial<StashHistoryData> | null,
  ): StashHistoryData {
    return {
      names: stored?.names ?? {},
      ...(stored?.learned ? { learned: stored.learned } : {}),
      history: stored?.history ?? {},
      sessions: stored?.sessions ?? [],
    };
  }

  async function fetchHistory(): Promise<HistoryProblem | null> {
    try {
      const r = await fetch("/stash-history");
      const body = await r.json();
      if (!r.ok) return (body?.problem as HistoryProblem) ?? "unreadable";
      const stored = body as
        | Partial<StashHistoryFile>
        | (Partial<StashHistoryData> & { leagues?: undefined })
        | null;
      const restored = r.headers.get("x-restored-from");
      if (restored) restoredFrom.value = Date.parse(restored);
      const leagues: StashHistoryFile["leagues"] = {};
      if (stored?.leagues) {
        for (const [id, history] of Object.entries(stored.leagues)) {
          leagues[id] = leagueHistory(history);
        }
      } else if (stored) {
        const id = leagueAtStart ?? league.value;
        if (!id) return "no_league"; // nowhere to put it yet
        leagues[id] = leagueHistory(stored as Partial<StashHistoryData>);
      }
      file.value = { version: STASH_HISTORY_VERSION, leagues };
      return null;
    } catch {
      return "unreadable";
    }
  }

  /** Schedule a write; resolves true once the host has stored it. */
  function save(): Promise<boolean> {
    clearTimeout(saveTimer);
    pendingSave ??= new Promise((resolve) => {
      resolvePending = resolve;
    });
    const promise = pendingSave;
    saveTimer = setTimeout(() => {
      const resolve = resolvePending!;
      pendingSave = null;
      resolvePending = null;
      if (!file.value) return resolve(false);
      const backup = backupReason;
      fetch("/stash-history", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          ...(backup ? { "x-backup": backup } : {}),
        },
        body: JSON.stringify(file.value),
      })
        .then((r) => {
          if (r.ok) {
            backupFailed.value = r.headers.has("x-backup-failed");
            if (backup) backupReason = null;
          }
          return r.ok;
        })
        .catch(() => false)
        .then((ok) => {
          saveFailed.value = !ok;
          resolve(ok);
        });
    }, SAVE_DELAY_MS);
    return promise;
  }

  /** Item name for a slot: from the layout, else from the given snapshot. */
  function nameOf(
    tab: string,
    key: string,
    snap?: StashSnapshot | null,
  ): string | null {
    return data.value ? slotName(data.value, tab, key, snap) : null;
  }

  /**
   * Drop a tab's oldest snapshots beyond `limit`. Closed sessions keep their own copy of
   * their changes; snapshots the open session uses are kept.
   */
  function trim(tab: string, limit: number) {
    const snaps = data.value?.history[tab];
    if (!snaps || snaps.length <= limit) return;
    const open = data.value!.sessions.at(-1);
    const part = open && !open.endedAt ? open.tabs[tab] : undefined;
    let drop = snaps.length - limit;
    if (part?.from != null) {
      const keep = snaps.findIndex((s) => s.at === part.from);
      if (keep !== -1) drop = Math.min(drop, keep);
    }
    if (drop <= 0) return;
    snaps.splice(0, drop);
    save();
  }

  /** Clear the selected league's history. The host backs up the file first; if it can't, the file is kept. */
  async function forget() {
    const forgotten = await load();
    if (!forgotten) return;
    // the backup is a copy of the file, so it must be up to date
    if (!(await save())) return;
    forgotten.history = {};
    forgotten.sessions = [];
    backupReason = "before-forget";
    await save();
  }

  return {
    data,
    league,
    /** why nothing can be recorded, if so */
    problem: computed<HistoryProblem | null>(
      () => loadProblem.value ?? (league.value ? null : "no_league"),
    ),
    restoredFrom: readonly(restoredFrom),
    saveFailed: readonly(saveFailed),
    backupFailed: readonly(backupFailed),
    load,
    save,
    nameOf,
    trim,
    forget,
  };
});
