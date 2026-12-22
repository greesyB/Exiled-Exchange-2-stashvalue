// Tests for the Stash Value history file: npm run test:history
// Everything runs in a temporary folder; the real history is never touched.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import {
  HistoryFileError,
  serveStashHistory,
  StashHistoryFile,
} from "../../src/host-files/stash-history-file";

const historyOf = (count: number) => ({
  names: {},
  history: { currency: [{ at: count, counts: { "0,0": count } }] },
  sessions: [],
});
const V4 = (count: number) =>
  JSON.stringify({ version: 4, leagues: { Standard: historyOf(count) } });

function setup(t: TestContext, name = "stash-history.json") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stash-history-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { now: new Date(2026, 11, 1, 12, 0, 0) };
  const file = path.join(dir, name);
  const history = new StashHistoryFile(file, () => clock.now);
  const backups = () =>
    fs.existsSync(history.backupDir)
      ? fs.readdirSync(history.backupDir).sort()
      : [];
  const nextDay = () => {
    clock.now = new Date(clock.now.getTime() + 24 * 3.6e6);
  };
  const onDisk = () => fs.readFileSync(file, "utf8");
  return { dir, file, history, backups, nextDay, clock, onDisk };
}

const problem = (p: string) => (e: unknown) =>
  e instanceof HistoryFileError && e.problem === p;

test("a missing file is an empty history, and the first save creates it", async (t) => {
  const { history, backups, onDisk } = setup(t);
  assert.deepEqual(await history.read(), { contents: null });
  assert.deepEqual(await history.write(V4(1)), { backupFailed: false });
  assert.equal(onDisk(), V4(1));
  assert.deepEqual(backups(), []);
});

test("a file that can't be read is an error, not an empty history", async (t) => {
  const { file, history } = setup(t);
  fs.mkdirSync(file); // reading a folder fails with something other than ENOENT
  await assert.rejects(history.read(), problem("unreadable"));
  await assert.rejects(history.write(V4(1)), problem("unreadable"));
  assert.ok(fs.statSync(file).isDirectory());
});

test("one failure doesn't block later reads and writes", async (t) => {
  const { file, history } = setup(t);
  fs.mkdirSync(file);
  await assert.rejects(history.read());
  fs.rmdirSync(file);
  await history.write(V4(1));
  assert.equal((await history.read()).contents, V4(1));
});

for (const [what, bad] of [
  ["cut off", V4(9).slice(0, 40)],
  ["empty", ""],
  ["zeroed", "\0".repeat(200)],
  ["null", "null"],
  ["without history", "{}"],
  ["without leagues", '{"version":4}'],
  [
    "with a broken tab",
    '{"version":4,"leagues":{"A":{"history":{"currency":5}}}}',
  ],
]) {
  test(`a damaged file (${what}) is replaced by the newest good backup`, async (t) => {
    const { file, history, backups, nextDay, onDisk } = setup(t);
    await history.write(V4(1));
    nextDay();
    await history.write(V4(2)); // backs up 1
    nextDay();
    await history.write(V4(3)); // backs up 2
    nextDay();
    await history.write(V4(4)); // backs up 3, which is then damaged too
    const newest = path.join(history.backupDir, backups().at(-1)!);
    fs.writeFileSync(newest, "{");
    fs.writeFileSync(file, bad);

    const { contents, restoredFrom } = await history.read();
    assert.equal(contents, V4(2));
    assert.ok(restoredFrom instanceof Date);
    assert.equal(onDisk(), V4(2));
    const aside = backups().find((n) => n.includes(".damaged."))!;
    assert.equal(
      fs.readFileSync(path.join(history.backupDir, aside), "utf8"),
      bad,
    );
    assert.deepEqual(await history.read(), { contents: V4(2) });
  });
}

test("a damaged file without a good backup is reported and left alone", async (t) => {
  const { file, history, onDisk } = setup(t);
  fs.writeFileSync(file, "{");
  await assert.rejects(history.read(), problem("damaged"));
  assert.equal(onDisk(), "{");
});

test("a file damaged after loading is set aside by the next save", async (t) => {
  const { file, history, backups, onDisk } = setup(t);
  await history.write(V4(1));
  fs.writeFileSync(file, "{");
  await history.write(V4(2));
  assert.equal(onDisk(), V4(2));
  assert.equal(backups().filter((n) => n.includes(".damaged.")).length, 1);
});

test("a newer version's file is neither loaded nor replaced", async (t) => {
  const { file, history, onDisk } = setup(t);
  const newer = '{"version":5,"tabs":[]}';
  fs.writeFileSync(file, newer);
  await assert.rejects(history.read(), problem("newer"));
  await assert.rejects(history.write(V4(1)), problem("newer"));
  assert.equal(onDisk(), newer);
});

test("saving something that isn't history is refused", async (t) => {
  const { history, onDisk } = setup(t);
  await history.write(V4(1));
  for (const bad of ["", "null", "{}", "[]"]) {
    await assert.rejects(history.write(bad), problem("damaged"));
  }
  assert.equal(onDisk(), V4(1));
});

test("backs up once a day, before the first save, and keeps 14", async (t) => {
  const { history, backups, nextDay } = setup(t);
  await history.write(V4(0));
  for (let day = 1; day <= 20; day++) {
    nextDay();
    await history.write(V4(day));
    await history.write(V4(day + 0.5));
  }
  const names = backups();
  assert.equal(names.length, 14);
  assert.equal(names[0], "stash-history.2026-12-08.json");
  assert.equal(names.at(-1), "stash-history.2026-12-21.json");
  // the state before the day's first save
  assert.equal(
    fs.readFileSync(path.join(history.backupDir, names.at(-1)!), "utf8"),
    V4(19.5),
  );
});

test("special backups are kept apart from the daily ones", async (t) => {
  const { history, backups, clock } = setup(t);
  await history.write(V4(0));
  for (let i = 1; i <= 8; i++) {
    clock.now = new Date(clock.now.getTime() + 60_000);
    await history.write(V4(i), "before-forget");
  }
  const names = backups();
  assert.equal(names.filter((n) => n.includes("before-forget")).length, 5);
  assert.equal(names.length, 6);
});

test("an older format is backed up before it is replaced", async (t) => {
  const { file, history, backups } = setup(t);
  const v3 = JSON.stringify({ version: 3, ...historyOf(7) });
  fs.writeFileSync(file, v3);
  assert.deepEqual(await history.read(), { contents: v3 });
  await history.write(V4(1));
  const name = backups().find((n) => n.includes("before-v4"))!;
  assert.equal(fs.readFileSync(path.join(history.backupDir, name), "utf8"), v3);
});

test("if backups can't be made, saving still works but forgetting doesn't", async (t) => {
  const { history, onDisk } = setup(t);
  await history.write(V4(1));
  fs.writeFileSync(history.backupDir, "a file where the folder should be");
  assert.deepEqual(await history.write(V4(2)), { backupFailed: true });
  await assert.rejects(history.write(V4(3), "before-forget"));
  assert.equal(onDisk(), V4(2));
});

test("the dev and release builds don't use each other's backups", async (t) => {
  const { dir, file, history } = setup(t);
  const dev = new StashHistoryFile(path.join(dir, "stash-history.dev.json"));
  await dev.write(V4(1));
  await dev.write(V4(2));
  fs.writeFileSync(file, "{");
  await assert.rejects(history.read(), problem("damaged"));
});

test("over HTTP: statuses, headers and problems", async (t) => {
  const { file, history, backups } = setup(t);
  const server = http.createServer();
  serveStashHistory(server, history);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/stash-history`;
  const put = async (body: string, headers = {}) =>
    await fetch(url, { method: "PUT", body, headers });

  assert.equal(await (await fetch(url)).json(), null);
  assert.equal((await put(V4(1))).status, 204);
  assert.equal(await (await fetch(url)).text(), V4(1));

  assert.equal((await put("{")).status, 500);
  assert.equal((await put(V4(2), { "x-backup": "../x" })).status, 400);
  assert.equal((await put(V4(2), { "x-backup": "before-forget" })).status, 204);
  assert.equal(backups().filter((n) => n.includes("forget")).length, 1);

  fs.writeFileSync(file, "{");
  const restored = await fetch(url);
  assert.equal(restored.status, 200);
  assert.ok(Date.parse(restored.headers.get("x-restored-from")!) > 0);
  assert.equal(await restored.text(), V4(1));

  fs.writeFileSync(file, '{"version":5}');
  const newer = await fetch(url);
  assert.equal(newer.status, 409);
  assert.deepEqual(await newer.json(), { problem: "newer" });
  assert.equal((await put(V4(3))).status, 409);
});
