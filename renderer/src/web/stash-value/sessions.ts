// Stash Value sessions: tab reads taken together, valued as one change over one stretch of
// time. Pure functions over the history data, so they can be checked outside the app.
import type {
  FrozenRow,
  SessionTab,
  StashHistoryData,
  StashSession,
  StashSnapshot,
} from "./history";

export type NameOf = (tab: string, key: string) => string | null;
export type PriceOf = (name: string | null) => number | null;

export interface SessionRow {
  tab: string;
  key: string;
  name: string | null;
  /** count change */
  n: number;
  approx: boolean;
  /** unit price in divines: frozen when the session ended, else current; null if unpriced */
  price: number | null;
  /** value change in divines, null if unpriced */
  change: number | null;
  excluded: boolean;
}

export interface SessionTabSummary {
  tab: string;
  /** when the tab's baseline was last confirmed by a read */
  since: number | null;
  /** first read of the tab: adds to net worth, not to the session's change */
  isNew: boolean;
  /** its snapshots are gone, so its change is unknown */
  missing: boolean;
  /** its baseline is older than the session's start: its change may predate the session */
  stale: boolean;
  excluded: boolean;
  /** value change of its rows that are not excluded */
  net: number;
}

export interface SessionSummary {
  /** baseline time of the clock tab; null until a tab with a baseline is read */
  start: number | null;
  end: number;
  revenue: number;
  cost: number;
  net: number;
  perHour: number | null;
  /** reads still join it */
  open: boolean;
  tabs: SessionTabSummary[];
  /** biggest gain first */
  rows: SessionRow[];
}

export function rowId(tab: string, key: string): string {
  return `${tab}|${key}`;
}

export function sameCounts(
  a: Record<string, number>,
  b: Record<string, number>,
): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => b[k] === a[k]);
}

/** The session new reads join: the last one, unless it ended or has been idle too long. */
export function openSession(
  data: StashHistoryData,
  now: number,
  idleMs: number,
): StashSession | null {
  const s = data.sessions.at(-1);
  if (!s || s.endedAt != null || now - s.lastAt >= idleMs) return null;
  return s;
}

/** End the last session if it has been idle too long. Returns true if it did. */
export function closeExpired(
  data: StashHistoryData,
  now: number,
  idleMs: number,
  nameOf: NameOf,
): boolean {
  const s = data.sessions.at(-1);
  if (!s || s.endedAt != null || now - s.lastAt < idleMs) return false;
  endSession(data, s, nameOf);
  return true;
}

/** End a session, keeping a copy of its changes that no longer depends on the snapshots. */
export function endSession(
  data: StashHistoryData,
  s: StashSession,
  nameOf: NameOf,
) {
  const rows: Record<string, Record<string, FrozenRow>> = {};
  for (const [tab, part] of Object.entries(s.tabs)) {
    const changes = diffTab(data, tab, part);
    if (!changes) continue;
    for (const [key, row] of Object.entries(changes)) {
      const name = nameOf(tab, key);
      if (name) row.name = name;
    }
    rows[tab] = changes;
  }
  s.rows = rows;
  s.endedAt = s.lastAt;
}

/**
 * Fill in the prices of ended sessions that have none yet (they ended before prices were
 * loaded, or were built from older history). Returns true if any changed.
 */
export function priceSessions(
  data: StashHistoryData,
  nameOf: NameOf,
  priceOf: PriceOf,
): boolean {
  let changed = false;
  for (const s of data.sessions) {
    if (s.endedAt == null || s.priced) continue;
    for (const [tab, rows] of Object.entries(s.rows ?? {})) {
      for (const [key, row] of Object.entries(rows)) {
        const name = row.name ?? nameOf(tab, key);
        if (!name) continue;
        row.name = name;
        const price = priceOf(name);
        if (price != null) row.price = price;
      }
    }
    s.priced = true;
    changed = true;
  }
  return changed;
}

/**
 * Fold a tab's counts into its history and the open session, starting a session if none is
 * open. Within a session, reading a tab again updates the session's snapshot of it rather
 * than adding another. A read that changed nothing adds no snapshot, only notes when the
 * counts were seen. Returns whether the counts changed.
 */
export function recordRead(
  data: StashHistoryData,
  tab: string,
  counts: Record<string, number>,
  approx: string[],
  now: number,
  idleMs: number,
  nameOf: NameOf,
): boolean {
  closeExpired(data, now, idleMs, nameOf);
  let session = openSession(data, now, idleMs);
  if (!session) {
    session = { tabs: {}, clockTab: null, openedAt: now, lastAt: now };
    data.sessions.push(session);
  }
  const history = (data.history[tab] ??= []);
  const latest = history.at(-1);
  let part = session.tabs[tab];
  if (!part) {
    part = {
      from: latest?.at ?? null,
      since: latest ? (latest.seen ?? latest.at) : null,
      to: latest?.at ?? now,
    };
    session.tabs[tab] = part;
  }

  let changed = true;
  if (latest && sameCounts(latest.counts, counts)) {
    changed = false;
    latest.seen = now;
    setApprox(latest, approx);
  } else if (latest && part.to !== part.from && latest.at === part.to) {
    latest.at = now;
    latest.counts = counts;
    delete latest.seen;
    setApprox(latest, approx);
    part.to = now;
  } else {
    const snap: StashSnapshot = { at: now, counts };
    setApprox(snap, approx);
    history.push(snap);
    part.to = now;
  }
  session.lastAt = now;
  if (session.clockTab == null && part.since != null) session.clockTab = tab;
  return changed;
}

/** Group older history (from before sessions existed) into sessions, oldest first. */
export function buildSessions(
  data: StashHistoryData,
  now: number,
  idleMs: number,
  nameOf: NameOf,
) {
  const reads: Array<{ tab: string; i: number; at: number }> = [];
  for (const [tab, snaps] of Object.entries(data.history)) {
    snaps.forEach((s, i) => reads.push({ tab, i, at: s.at }));
  }
  reads.sort((a, b) => a.at - b.at);
  const groups: Array<typeof reads> = [];
  for (const r of reads) {
    const group = groups.at(-1);
    if (group && r.at - group.at(-1)!.at < idleMs) group.push(r);
    else groups.push([r]);
  }
  for (const group of groups) {
    const s: StashSession = {
      tabs: {},
      clockTab: null,
      openedAt: group[0].at,
      lastAt: group.at(-1)!.at,
    };
    for (const r of group) {
      let part = s.tabs[r.tab];
      if (!part) {
        const prev = data.history[r.tab][r.i - 1] as StashSnapshot | undefined;
        part = {
          from: prev?.at ?? null,
          since: prev ? (prev.seen ?? prev.at) : null,
          to: r.at,
        };
        s.tabs[r.tab] = part;
        if (s.clockTab == null && part.since != null) s.clockTab = r.tab;
      }
      part.to = r.at;
    }
    data.sessions.push(s);
    if (now - s.lastAt >= idleMs) endSession(data, s, nameOf);
  }
}

/** Value a session: its change, timed from its clock tab's baseline to its last read. */
export function summarize(
  data: StashHistoryData,
  s: StashSession,
  now: number,
  idleMs: number,
  nameOf: NameOf,
  priceOf: PriceOf,
): SessionSummary {
  const ended = s.endedAt != null;
  const excluded = new Set(s.excluded);
  const excludedTabs = new Set(s.excludedTabs);
  const start = s.clockTab ? (s.tabs[s.clockTab]?.since ?? null) : null;
  const rows: SessionRow[] = [];
  const tabs: SessionTabSummary[] = [];
  let revenue = 0;
  let cost = 0;
  for (const [tab, part] of Object.entries(s.tabs)) {
    const isNew = part.from == null;
    const changes = isNew
      ? {}
      : ended
        ? (s.rows?.[tab] ?? null)
        : diffTab(data, tab, part);
    const tabExcluded = excludedTabs.has(tab);
    let net = 0;
    for (const [key, r] of Object.entries(changes ?? {})) {
      const name = r.name ?? nameOf(tab, key);
      const price = r.price ?? priceOf(name);
      const change = price != null ? price * r.n : null;
      const rowExcluded = excluded.has(rowId(tab, key));
      rows.push({
        tab,
        key,
        name,
        n: r.n,
        approx: !!r.a,
        price,
        change,
        excluded: rowExcluded,
      });
      if (change == null || rowExcluded) continue;
      net += change;
      if (tabExcluded) continue;
      if (change > 0) revenue += change;
      else cost -= change;
    }
    tabs.push({
      tab,
      since: part.since,
      isNew,
      missing: changes == null,
      stale: start != null && part.since != null && part.since < start - idleMs,
      excluded: tabExcluded,
      net,
    });
  }
  rows.sort(
    (a, b) =>
      (b.change ?? -Infinity) - (a.change ?? -Infinity) ||
      Math.abs(b.n) - Math.abs(a.n),
  );
  const net = revenue - cost;
  const hours = start != null ? (s.lastAt - start) / 3.6e6 : 0;
  return {
    start,
    end: s.lastAt,
    revenue,
    cost,
    net,
    // too short a stretch makes the rate meaningless
    perHour: hours >= 1 / 60 ? net / hours : null,
    open: !ended && now - s.lastAt < idleMs,
    tabs,
    rows,
  };
}

/** A tab's count changes from its baseline to its snapshot in the session (null: gone). */
function diffTab(
  data: StashHistoryData,
  tab: string,
  part: SessionTab,
): Record<string, FrozenRow> | null {
  if (part.from == null) return null;
  const snaps = data.history[tab] ?? [];
  const from = snaps.find((s) => s.at === part.from);
  const to = snaps.find((s) => s.at === part.to);
  if (!from || !to) return null;
  const approx = new Set([...(from.approx ?? []), ...(to.approx ?? [])]);
  const rows: Record<string, FrozenRow> = {};
  const keys = new Set([
    ...Object.keys(from.counts),
    ...Object.keys(to.counts),
  ]);
  for (const key of keys) {
    const n = (to.counts[key] ?? 0) - (from.counts[key] ?? 0);
    if (!n) continue;
    rows[key] = approx.has(key) ? { n, a: true } : { n };
  }
  return rows;
}

function setApprox(snap: StashSnapshot, approx: string[]) {
  const keys = approx.filter((k) => snap.counts[k]).sort();
  if (keys.length) snap.approx = keys;
  else delete snap.approx;
}
