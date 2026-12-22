// Names of the items in stash slots. Most slots hold one fixed item, which the reader's
// layout names; that name always wins. The rest (e.g. the bottom rows of the Currency tab)
// hold any item, so their names belong to the item, not the slot: they come from
// price-checking it, are kept with each snapshot, and are forgotten once the slot is empty.
import type { StashHistoryData, StashSnapshot } from "./history";

/** Name of the item in a slot, in the given snapshot if the slot can hold any item. */
export type NameOf = (
  tab: string,
  key: string,
  snap?: StashSnapshot | null,
) => string | null;

export function slotName(
  data: StashHistoryData,
  tab: string,
  key: string,
  snap?: StashSnapshot | null,
): string | null {
  return (
    data.names[tab]?.[key] ??
    snap?.names?.[key] ??
    data.learned?.[tab]?.[key] ??
    null
  );
}

/** Names a new read keeps from the tab's latest snapshot: slots that still hold something. */
export function keptNames(
  latest: StashSnapshot | undefined,
  counts: Record<string, number>,
  layoutNames: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(latest?.names ?? {}).filter(
      ([key]) => counts[key] && !layoutNames[key],
    ),
  );
}

export function setNames(snap: StashSnapshot, names: Record<string, string>) {
  if (Object.keys(names).length) snap.names = names;
  else delete snap.names;
}

/**
 * Name the item now in a slot the layout doesn't name. Earlier snapshots get the name too,
 * back to when the slot was last empty or held an item with a name. Returns whether anything
 * changed.
 */
export function nameItem(
  data: StashHistoryData,
  tab: string,
  key: string,
  name: string,
): boolean {
  if (data.names[tab]?.[key]) return false;
  const snaps = data.history[tab] ?? [];
  const latest = snaps.at(-1);
  if (!latest?.counts[key] || latest.names?.[key] === name) return false;
  latest.names = { ...latest.names, [key]: name };
  for (let i = snaps.length - 2; i >= 0; i--) {
    const snap = snaps[i];
    if (!snap.counts[key] || snap.names?.[key]) break;
    snap.names = { ...snap.names, [key]: name };
  }
  return true;
}

/**
 * Take over the layout's names for a tab from a read of it, dropping any an older layout had.
 * Names learned per slot by earlier versions (which could override the layout's) then move to
 * the items now in those slots; this waits for a read because the stored layout names may be
 * out of date until then.
 */
export function updateLayoutNames(
  data: StashHistoryData,
  tab: string,
  slots: Array<{ key: string; name: string | null }>,
) {
  const names: Record<string, string> = {};
  for (const s of slots) if (s.name) names[s.key] = s.name;
  data.names[tab] = names;

  const learned = data.learned?.[tab];
  if (!learned) return;
  for (const [key, name] of Object.entries(learned)) {
    nameItem(data, tab, key, name);
  }
  const rest = Object.entries(data.learned!).filter(([t]) => t !== tab);
  if (rest.length) data.learned = Object.fromEntries(rest);
  else delete data.learned;
}

export interface SlotChange {
  /** slot key; an item that made way for another in the same slot gets the key plus "~" */
  key: string;
  name: string | null;
  /** count in `to` */
  count: number;
  /** count change */
  n: number;
  /** a count on either side was abbreviated in game */
  approx: boolean;
}

/** Every slot in use in either snapshot, with its change. */
export function compareSnapshots(
  tab: string,
  from: StashSnapshot | null,
  to: StashSnapshot,
  nameOf: NameOf,
): SlotChange[] {
  const out: SlotChange[] = [];
  const approx = new Set([...(from?.approx ?? []), ...(to.approx ?? [])]);
  const keys = new Set([
    ...Object.keys(to.counts),
    ...Object.keys(from?.counts ?? {}),
  ]);
  for (const key of keys) {
    const count = to.counts[key] ?? 0;
    const before = from?.counts[key] ?? 0;
    const name = count ? nameOf(tab, key, to) : null;
    const nameBefore = before ? nameOf(tab, key, from) : null;
    const a = approx.has(key);
    if (count && nameBefore && nameBefore !== name) {
      // another item took the slot: one gone, one new
      out.push({ key, name, count, n: count, approx: a });
      out.push({
        key: `${key}~`,
        name: nameBefore,
        count: 0,
        n: -before,
        approx: a,
      });
    } else {
      out.push({
        key,
        name: name ?? nameBefore,
        count,
        n: count - before,
        approx: a,
      });
    }
  }
  return out;
}
