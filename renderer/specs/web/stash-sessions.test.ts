import { describe, expect, it } from "vitest";
import type { StashHistoryData } from "@/web/stash-value/history";
import {
  closeExpired,
  priceOpenSession,
  priceSessions,
  recordRead,
  sessionWorth,
  type PriceOf,
} from "@/web/stash-value/sessions";

const MIN = 60_000;
const IDLE = 10 * MIN;
const NAMES: Record<string, string> = { a: "Chaos", b: "Exalted" };
const nameOf = (_tab: string, key: string) => NAMES[key] ?? null;
const at =
  (prices: Record<string, number>): PriceOf =>
  (name) =>
    prices[name!] ?? null;

function setup() {
  const data: StashHistoryData = {
    names: {},
    history: { currency: [{ at: 0, counts: { a: 1, b: 1 } }] },
    sessions: [],
  };
  return {
    data,
    session: () => data.sessions.at(-1)!,
    prices: () =>
      Object.fromEntries(
        Object.values(data.sessions[0].rows!.currency).map((r) => [
          r.name,
          r.price,
        ]),
      ),
    read: (now: number, counts: Record<string, number>) =>
      recordRead(data, "currency", counts, [], {}, now, IDLE, nameOf),
    note: (now: number, prices: Record<string, number>) =>
      priceOpenSession(data, now, IDLE, nameOf, at(prices)),
    close: (now: number) => closeExpired(data, now, IDLE, nameOf),
    fill: (prices: Record<string, number>) =>
      priceSessions(data, nameOf, at(prices)),
  };
}

describe("session prices", () => {
  it("are those of the last read, however late the session closes", () => {
    const s = setup();
    s.read(20 * MIN, { a: 5, b: 1 });
    s.note(20 * MIN, { Chaos: 1, Exalted: 10 });
    s.read(25 * MIN, { a: 5, b: 3 });
    s.note(25 * MIN, { Chaos: 2, Exalted: 20 });
    expect(s.close(24 * 60 * MIN)).toBe(true);
    s.fill({ Chaos: 99, Exalted: 99 });
    expect(s.prices()).toEqual({ Chaos: 2, Exalted: 20 });
    expect(s.session().prices).toBeUndefined();
  });

  it("are kept when the next read's session closes the old one", () => {
    const s = setup();
    s.read(20 * MIN, { a: 5, b: 1 });
    s.note(20 * MIN, { Chaos: 1 });
    s.read(120 * MIN, { a: 9, b: 1 });
    s.note(120 * MIN, { Chaos: 7 });
    s.fill({ Chaos: 7 });
    expect(s.prices()).toEqual({ Chaos: 1 });
    expect(s.session().prices).toEqual({ Chaos: 7 });
  });

  it("aren't updated once the session has been idle too long", () => {
    const s = setup();
    s.read(20 * MIN, { a: 5, b: 1 });
    s.note(20 * MIN, { Chaos: 1 });
    expect(s.note(30 * MIN, { Chaos: 9 })).toBe(false);
    expect(s.session().prices).toEqual({ Chaos: 1 });
  });

  it("keep an item's earlier price while it has none", () => {
    const s = setup();
    s.read(20 * MIN, { a: 5, b: 3 });
    s.note(20 * MIN, { Chaos: 1, Exalted: 10 });
    s.note(21 * MIN, { Chaos: 2 });
    expect(s.session().prices).toEqual({ Chaos: 2, Exalted: 10 });
  });

  it("are filled in later only where there were none", () => {
    const s = setup();
    s.read(20 * MIN, { a: 5, b: 3 });
    s.note(20 * MIN, { Chaos: 1 });
    s.close(60 * MIN);
    expect(s.fill({ Chaos: 99, Exalted: 12 })).toBe(true);
    expect(s.prices()).toEqual({ Chaos: 1, Exalted: 12 });
    expect(s.fill({ Chaos: 50, Exalted: 50 })).toBe(false);
  });
});

describe("session net worth", () => {
  it("covers every stored tab, read in the session or not", () => {
    const s = setup();
    s.data.history.ritual = [
      { at: 0, counts: { a: 100 } },
      { at: 1, counts: { a: 4 } },
    ];
    s.read(20 * MIN, { a: 5, b: 1 });
    expect(s.note(20 * MIN, { Chaos: 1, Exalted: 10 })).toBe(true);
    expect(s.session().worth).toEqual({ currency: 15, ritual: 4 });
    expect(sessionWorth(s.session())).toBe(19);
  });

  it("is noted even when the read changed nothing", () => {
    const s = setup();
    s.read(20 * MIN, { a: 1, b: 1 });
    expect(s.note(20 * MIN, { Chaos: 1, Exalted: 10 })).toBe(true);
    expect(sessionWorth(s.session())).toBe(11);
  });

  it("stays that of the last read once the session is over", () => {
    const s = setup();
    s.read(20 * MIN, { a: 5, b: 1 });
    s.note(20 * MIN, { Chaos: 1, Exalted: 10 });
    s.read(120 * MIN, { a: 50, b: 1 });
    s.note(120 * MIN, { Chaos: 2, Exalted: 10 });
    expect(s.data.sessions.map(sessionWorth)).toEqual([15, 110]);
  });

  it("is missing or left as it was without prices, never zero", () => {
    const s = setup();
    s.read(20 * MIN, { a: 5, b: 1 });
    expect(s.note(20 * MIN, {})).toBe(false);
    expect(sessionWorth(s.session())).toBeNull();
    s.note(21 * MIN, { Chaos: 1 });
    s.note(22 * MIN, {});
    expect(sessionWorth(s.session())).toBe(5);
  });
});
