import { describe, expect, it } from "vitest";
import type {
  StashHistoryData,
  StashSnapshot,
} from "@/web/stash-value/history";
import { endSession, recordRead, summarize } from "@/web/stash-value/sessions";
import {
  compareSnapshots,
  keptNames,
  nameItem,
  slotName,
  updateLayoutNames,
  type NameOf,
} from "@/web/stash-value/slot-names";

const IDLE = 60_000;

/** "a" is a fixed slot (Orb); "f" and "g" can hold any item. */
function history(...snaps: StashSnapshot[]): StashHistoryData {
  return {
    version: 3,
    names: { cur: { a: "Orb" } },
    history: { cur: snaps },
    sessions: [],
  };
}
const namer =
  (data: StashHistoryData): NameOf =>
  (tab, key, snap) =>
    slotName(data, tab, key, snap);

/** A read of the tab, as the widget records it. */
function read(
  data: StashHistoryData,
  at: number,
  counts: Record<string, number>,
) {
  const names = keptNames(data.history.cur.at(-1), counts, data.names.cur);
  recordRead(data, "cur", counts, [], names, at, IDLE, namer(data));
}

describe("stash slot names", () => {
  it("never overrides a name from the layout", () => {
    const data = history({ at: 1, counts: { a: 1 } });
    expect(nameItem(data, "cur", "a", "Idol")).toBe(false);
    expect(slotName(data, "cur", "a", data.history.cur[0])).toBe("Orb");
    data.history.cur[0].names = { a: "Idol" };
    expect(slotName(data, "cur", "a", data.history.cur[0])).toBe("Orb");
  });

  it("names an item back to when its slot was last empty or named", () => {
    const data = history(
      { at: 1, counts: { f: 2 } },
      { at: 2, counts: {} },
      { at: 3, counts: { f: 5 } },
      { at: 4, counts: { f: 6 } },
    );
    expect(nameItem(data, "cur", "f", "Hide")).toBe(true);
    expect(data.history.cur.map((s) => s.names?.f)).toEqual([
      undefined,
      undefined,
      "Hide",
      "Hide",
    ]);
    expect(nameItem(data, "cur", "f", "Iron")).toBe(true);
    expect(data.history.cur.map((s) => s.names?.f)).toEqual([
      undefined,
      undefined,
      "Hide",
      "Iron",
    ]);
  });

  it("does not name an empty slot", () => {
    const data = history({ at: 1, counts: { a: 1 } });
    expect(nameItem(data, "cur", "f", "Hide")).toBe(false);
  });

  it("keeps the name while the slot is in use and forgets it once empty", () => {
    const data = history({ at: 1, counts: { f: 2 }, names: { f: "Hide" } });
    read(data, 1000, { f: 3 });
    expect(data.history.cur.at(-1)!.names).toEqual({ f: "Hide" });
    read(data, 2000, { a: 1 });
    expect(data.history.cur.at(-1)!.names).toBeUndefined();
    read(data, 3000, { f: 3 });
    expect(data.history.cur.at(-1)!.names).toBeUndefined();
  });

  it("shows a replaced item as one gone and one new", () => {
    const data = history();
    const rows = compareSnapshots(
      "cur",
      { at: 1, counts: { f: 3 }, names: { f: "Hide" } },
      { at: 2, counts: { f: 5 }, names: { f: "Iron" } },
      namer(data),
    );
    expect(rows.map((r) => [r.key, r.name, r.count, r.n])).toEqual([
      ["f", "Iron", 5, 5],
      ["f~", "Hide", 0, -3],
    ]);
  });

  it("treats a newly named item as the same one", () => {
    const rows = compareSnapshots(
      "cur",
      { at: 1, counts: { f: 3 } },
      { at: 2, counts: { f: 5 }, names: { f: "Iron" } },
      namer(history()),
    );
    expect(rows.map((r) => [r.key, r.name, r.n])).toEqual([["f", "Iron", 2]]);
  });

  it("values a replaced item the same in open and ended sessions", () => {
    const data = history({ at: 1, counts: { f: 3 }, names: { f: "Hide" } });
    read(data, 1000, {});
    read(data, 2000, { f: 5 });
    nameItem(data, "cur", "f", "Iron");
    const price = (n: string | null) =>
      n === "Iron" ? 10 : n === "Hide" ? 1 : null;
    const s = data.sessions[0];
    const net = () => summarize(data, s, 2000, IDLE, namer(data), price).net;
    expect(net()).toBe(47);
    endSession(data, s, namer(data));
    data.history.cur = [];
    expect(net()).toBe(47);
  });

  it("moves learned names to items once the tab is read", () => {
    const data = history(
      { at: 1, counts: { a: 1, f: 2, g: 1 } },
      { at: 2, counts: { a: 1, f: 3, g: 1 } },
    );
    data.names.cur.f = "Stale"; // an older layout named this slot
    data.learned = {
      cur: { a: "Idol", f: "Hide", g: "Iron" },
      other: { x: "Rune" },
    };
    // not read yet: the layout still wins, and learned names still show
    expect(slotName(data, "cur", "a")).toBe("Orb");
    expect(slotName(data, "cur", "g")).toBe("Iron");

    const slots = [
      { key: "a", name: "Orb" },
      { key: "f", name: null },
      { key: "g", name: null },
    ];
    updateLayoutNames(data, "cur", slots);
    expect(data.names.cur).toEqual({ a: "Orb" });
    expect(data.history.cur.map((s) => s.names)).toEqual([
      { f: "Hide", g: "Iron" },
      { f: "Hide", g: "Iron" },
    ]);
    expect(data.learned).toEqual({ other: { x: "Rune" } });
    updateLayoutNames(data, "other", []);
    expect(data.learned).toBeUndefined();
  });
});
