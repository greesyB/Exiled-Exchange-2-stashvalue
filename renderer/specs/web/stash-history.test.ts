import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const STORED = {
  version: 3,
  names: {},
  history: { currency: [{ at: 1, counts: { "0,0": 5 } }] },
  sessions: [],
};

type Reply = { status?: number; body?: unknown; headers?: HeadersInit };
let replies: Array<Reply | Error>;
let puts: Array<{ headers: Record<string, string>; body: typeof STORED }>;
const realFetch = global.fetch;

/** The store is global state, so each test loads the module afresh. */
async function freshStore() {
  vi.resetModules();
  const { useStashHistory } = await import("@/web/stash-value/history");
  return useStashHistory();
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
    expect(store.loadProblem.value).toBeNull();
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
    expect(store.loadProblem.value).toBe(why);
    expect(await settle(store.save())).toBe(false);
    expect(puts).toHaveLength(0);

    replies = [{ body: STORED }];
    expect((await store.load())?.history).toEqual(STORED.history);
    expect(store.loadProblem.value).toBeNull();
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
    expect(puts[0].body.history).toEqual(STORED.history);
    expect(puts[0].headers["x-backup"]).toBeUndefined();
    expect(puts[1].body.history).toEqual({});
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
    expect(store.data.value?.history).toEqual(STORED.history);
    expect(puts).toHaveLength(1);
  });
});
