// Stash Value snapshot history, stored by the host in apt-data/stash-history.json (next to
// config.json) rather than in the config: the config is copied, compared and broadcast on
// every save, and the settings window writes back a copy taken when it opened, which would
// drop snapshots taken meanwhile.
import { ref } from "vue";
import { createGlobalState } from "@vueuse/core";

export interface StashSnapshot {
  at: number;
  /** slot key -> stack count; empty slots are left out */
  counts: Record<string, number>;
  /** slot keys whose count was shown abbreviated ("19K"), so is a lower bound */
  approx?: string[];
}

export interface StashHistoryData {
  version: 1;
  /** tab -> slot key -> item name, as the reader's layout knows it */
  names: Record<string, Record<string, string>>;
  /** tab -> slot key -> item name learned by price-checking it (wins over `names`) */
  learned: Record<string, Record<string, string>>;
  /** tab -> snapshots, oldest first; the last one is the tab's current state */
  history: Record<string, StashSnapshot[]>;
}

const SAVE_DELAY_MS = 500;

export const useStashHistory = createGlobalState(() => {
  const data = ref<StashHistoryData | null>(null);
  let loading: Promise<StashHistoryData> | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingSave: Promise<boolean> | null = null;
  let resolvePending: ((ok: boolean) => void) | null = null;

  function load(): Promise<StashHistoryData> {
    loading ??= fetch("/stash-history")
      .then((r) =>
        r.ok ? (r.json() as Promise<StashHistoryData | null>) : null,
      )
      .catch(() => null)
      .then((stored) => {
        data.value = {
          version: 1,
          names: stored?.names ?? {},
          learned: stored?.learned ?? {},
          history: stored?.history ?? {},
        };
        return data.value;
      });
    return loading;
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
      if (!data.value) return resolve(false);
      fetch("/stash-history", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data.value),
      })
        .then((r) => resolve(r.ok))
        .catch(() => resolve(false));
    }, SAVE_DELAY_MS);
    return promise;
  }

  /** Item name for a slot: learned by price-checking, else from the layout. */
  function nameOf(tab: string, key: string): string | null {
    const d = data.value;
    return d?.learned[tab]?.[key] ?? d?.names[tab]?.[key] ?? null;
  }

  function trim(tab: string, limit: number) {
    const snaps = data.value?.history[tab];
    if (snaps && snaps.length > limit) {
      snaps.splice(0, snaps.length - limit);
      save();
    }
  }

  function forget() {
    if (!data.value) return;
    data.value.history = {};
    save();
  }

  return { data, load, save, nameOf, trim, forget };
});
