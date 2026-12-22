import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/web/Config", async () => {
  const { reactive } = await import("vue");
  const config = reactive({ leagueId: "Rise" });
  return { AppConfig: () => config };
});

const tab = (count: number) => ({
  names: {},
  history: { currency: [{ at: 1, counts: { "0,0": count } }] },
  sessions: [],
});
const RISE = tab(5);
const STORED = { version: 4, leagues: { Rise: RISE, Fall: tab(9) } };

type Reply = { status?: number; body?: unknown; headers?: HeadersInit };
let replies: Array<Reply | Error>;
let puts: Array<{ headers: Record<string, string>; body: typeof STORED }>;
const realFetch = global.fetch;

/** The store is global state, so each test loads the module afresh. */
async function freshStore() {
  vi.resetModules();
  await selectLeague("Rise");
  const { useStashHistory } = await import("@/web/stash-value/history");
  return useStashHistory();
}

/** Change the league in the settings, or have none selected. */
async function selectLeague(id: string | undefined) {
  const { AppConfig } = await import("@/web/Config");
  AppConfig().leagueId = id;
}

beforeEach(() => {
  vi.useFakeTimers();
  replies = [];
  puts = [];
  global.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "PUT") {
      puts.push({
        headers: init.headers as Record<string, string>,
        body: JSON.parse(init.body as string),
      });
    }
    const reply = replies.shift();
    if (!reply) throw new Error("unexpected request");
    if (reply instanceof Error) throw reply;
    const { status = 200, body = null, headers } = reply;
    return new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers,
    });
  }) as typeof fetch;
});

afterEach(() => {
  vi.useRealTimers();
  global.fetch = realFetch;
});

async function settle<T>(p: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return await p;
}

describe("stash history store", () => {
  it("starts empty only when the host has no file", async () => {
    const store = await freshStore();
    replies = [{ body: null }];
    expect(await store.load()).toMatchObject({ history: {}, sessions: [] });
    expect(store.problem.value).toBeNull();
  });

  it.each([
    [{ status: 500, body: { problem: "damaged" } }, "damaged"],
    [{ status: 409, body: { problem: "newer" } }, "newer"],
    [{ status: 404, body: null }, "unreadable"],
    [new Error("connection refused"), "unreadable"],
  ])("never saves after a failed load, and can retry", async (reply, why) => {
    const store = await freshStore();
    replies = [reply];
    expect(await store.load()).toBeNull();
    expect(store.problem.value).toBe(why);
    expect(await settle(store.save())).toBe(false);
    expect(puts).toHaveLength(0);

    replies = [{ body: STORED }];
    expect((await store.load())?.history).toEqual(RISE.history);
    expect(store.problem.value).toBeNull();
  });

  it("does not forget a history it could not load", async () => {
    const store = await freshStore();
    replies = [{ status: 500, body: { problem: "damaged" } }];
    await settle(store.forget());
    expect(puts).toHaveLength(0);
  });

  it("says when a backup was restored", async () => {
    const store = await freshStore();
    const at = "2026-12-21T10:00:00.000Z";
    replies = [{ body: STORED, headers: { "x-restored-from": at } }];
    await store.load();
    expect(store.restoredFrom.value).toBe(Date.parse(at));
  });

  it("warns while saves fail, and about a missed daily backup", async () => {
    const store = await freshStore();
    replies = [{ body: STORED }, { status: 500 }];
    await store.load();
    expect(await settle(store.save())).toBe(false);
    expect(store.saveFailed.value).toBe(true);

    replies = [{ status: 204, headers: { "x-backup-failed": "1" } }];
    expect(await settle(store.save())).toBe(true);
    expect(store.saveFailed.value).toBe(false);
    expect(store.backupFailed.value).toBe(true);
  });

  it("saves the current history, then forgets it with a backup", async () => {
    const store = await freshStore();
    replies = [{ body: STORED }, { status: 204 }, { status: 500 }];
    await store.load();
    await settle(store.forget());
    expect(puts[0].body.leagues.Rise.history).toEqual(RISE.history);
    expect(puts[0].headers["x-backup"]).toBeUndefined();
    expect(puts[1].body.leagues.Rise.history).toEqual({});
    expect(puts[1].body.leagues.Fall).toEqual(STORED.leagues.Fall);
    expect(puts[1].headers["x-backup"]).toBe("before-forget");

    // that save failed: the next one must still ask for the backup, later ones not
    replies = [{ status: 204 }, { status: 204 }];
    await settle(store.save());
    await settle(store.save());
    expect(puts[2].headers["x-backup"]).toBe("before-forget");
    expect(puts[3].headers["x-backup"]).toBeUndefined();
  });

  it("keeps the history if it can't be saved before forgetting", async () => {
    const store = await freshStore();
    replies = [{ body: STORED }, { status: 500 }];
    await store.load();
    await settle(store.forget());
    expect(store.data.value?.history).toEqual(RISE.history);
    expect(puts).toHaveLength(1);
  });

  it("keeps each league's history apart", async () => {
    const store = await freshStore();
    replies = [{ body: STORED }];
    await store.load();
    await selectLeague("Fall");
    expect(store.data.value?.history).toEqual(STORED.leagues.Fall.history);

    await selectLeague("New");
    expect(store.data.value).toBeNull();
    const fresh = (await store.load())!;
    expect(fresh.history).toEqual({});
    fresh.history.currency = [{ at: 2, counts: { "0,0": 1 } }];
    replies = [{ status: 204 }];
    await settle(store.save());
    expect(puts[0].body.leagues).toMatchObject(STORED.leagues);
    expect(Object.keys(puts[0].body.leagues)).toEqual(["Rise", "Fall", "New"]);
    expect(fetch).toHaveBeenCalledTimes(2); // the file is loaded once
  });

  it("gives history without a league to the one selected at the start", async () => {
    const store = await freshStore();
    // the league ended, and EE2 picked another before the history was loaded
    await selectLeague("New");
    replies = [{ body: { version: 3, ...RISE } }, { status: 204 }];
    expect((await store.load())?.history).toEqual({});
    await settle(store.save());
    expect(puts[0].body.version).toBe(4);
    expect(puts[0].body.leagues.Rise).toEqual(RISE);
  });

  it("waits for a league before taking over history without one", async () => {
    vi.resetModules();
    await selectLeague(undefined);
    const { useStashHistory } = await import("@/web/stash-value/history");
    const store = useStashHistory();
    const old = { version: 3, ...RISE };
    replies = [{ body: old }];
    expect(await store.load()).toBeNull();
    expect(store.problem.value).toBe("no_league");
    expect(await settle(store.save())).toBe(false);
    expect(puts).toHaveLength(0);

    await selectLeague("Rise");
    replies = [{ body: old }];
    expect((await store.load())?.history).toEqual(RISE.history);
    expect(store.problem.value).toBeNull();
  });
});
