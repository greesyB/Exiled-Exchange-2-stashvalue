// The Stash Value history file: safe loading and saving, and its backups. Free of Electron,
// so main/test/stash/stash-history.test.ts can run it on a temporary folder.
import type { Server } from "http";
import fs from "fs/promises";
import path from "path";
import { STASH_HISTORY_VERSION } from "../../../ipc/stash-history-version";

/** folder beside the history file that its backups go in */
export const BACKUP_FOLDER = "stash-history-backups";

const MAX_BYTES = 16_000_000;
const DAILY_BACKUPS = 14;
/** backups made before "forget" and format changes, counted apart from the daily ones */
const SPECIAL_BACKUPS = 5;

/**
 * unreadable: the file exists but reading it failed (e.g. locked by another program).
 * damaged: it isn't valid history, and no good backup exists.
 * newer: a later version of the app wrote it.
 */
export type HistoryProblem = "unreadable" | "damaged" | "newer";

export class HistoryFileError extends Error {
  constructor(readonly problem: HistoryProblem) {
    super(`stash history: ${problem}`);
  }
}

export interface HistoryReadResult {
  /** the file's JSON; null if there is no file yet */
  contents: string | null;
  /** set if the file was damaged and replaced: when the backup used was made */
  restoredFrom?: Date;
}

export class StashHistoryFile {
  /** Backups go here: one before the first save of each day, plus the special ones. */
  readonly backupDir: string;
  private readonly base: string;
  /** reads and writes run one at a time, in the order they were asked for */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.base = path.basename(file, ".json");
    this.backupDir = path.join(path.dirname(file), BACKUP_FOLDER);
  }

  /** The history. A damaged file is set aside and replaced by the newest good backup. */
  async read(): Promise<HistoryReadResult> {
    return await this.enqueue(async () => {
      const contents = await this.readCurrent();
      if (contents === null) return { contents };
      const state = inspect(contents);
      if (state === "newer") throw new HistoryFileError("newer");
      if (state !== "damaged") return { contents };

      const backup = await this.newestGoodBackup();
      if (!backup) throw new HistoryFileError("damaged");
      try {
        await this.setDamagedAside();
        await replaceFile(this.file, backup.contents);
      } catch {
        throw new HistoryFileError("unreadable");
      }
      return { contents: backup.contents, restoredFrom: backup.at };
    });
  }

  /**
   * Replace the history, backing up the current file first when one is due. With
   * `backupReason`, always backs it up, and fails without writing if that isn't possible.
   */
  async write(
    contents: string,
    backupReason?: string,
  ): Promise<{ backupFailed: boolean }> {
    return await this.enqueue(async () => {
      const incoming = inspect(contents);
      if (typeof incoming !== "number") throw new HistoryFileError("damaged");
      const current = await this.readCurrent();
      let backupFailed = false;
      if (current !== null) {
        const state = inspect(current);
        if (state === "newer") throw new HistoryFileError("newer");
        if (state === "damaged") {
          // it was good when this was loaded, so what is being saved is the better copy
          await this.setDamagedAside();
        } else {
          const reason =
            backupReason ??
            (state !== incoming ? `before-v${incoming}` : undefined);
          if (reason) await this.backUp(current, `${this.stamp()}.${reason}`);
          backupFailed = !(await this.backUpDaily(current));
        }
      }
      await replaceFile(this.file, contents);
      return { backupFailed };
    });
  }

  private async enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.queue.then(job);
    this.queue = result.catch(() => {});
    return await result;
  }

  private async readCurrent(): Promise<string | null> {
    try {
      return await fs.readFile(this.file, "utf8");
    } catch (e) {
      // only a missing file means there is no history yet
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new HistoryFileError("unreadable");
    }
  }

  /** Copied, not moved: a crash must not leave a missing file, which reads as no history. */
  private async setDamagedAside() {
    await fs.mkdir(this.backupDir, { recursive: true });
    await fs.copyFile(
      this.file,
      path.join(this.backupDir, `${this.base}.${this.stamp()}.damaged.json`),
    );
  }

  /** Back up unless today's is there already. A failure doesn't stop the save. */
  private async backUpDaily(contents: string): Promise<boolean> {
    try {
      const day = this.stamp().slice(0, 10);
      const backups = await this.listBackups();
      if (!backups.some((b) => b.daily && b.stamp === day)) {
        await this.backUp(contents, day);
      }
      return true;
    } catch {
      return false;
    }
  }

  private async backUp(contents: string, label: string) {
    await replaceFile(
      path.join(this.backupDir, `${this.base}.${label}.json`),
      contents,
    );
    const backups = await this.listBackups();
    const old = [
      ...backups.filter((b) => b.daily).slice(DAILY_BACKUPS),
      ...backups.filter((b) => !b.daily).slice(SPECIAL_BACKUPS),
    ];
    // one that can't be deleted now is tried again after the next backup
    for (const b of old) await fs.rm(b.file).catch(() => {});
  }

  /** Newest first. Leaves out damaged files and those of the other (dev) build. */
  private async listBackups() {
    const names = await fs.readdir(this.backupDir).catch((e) => {
      if (e.code === "ENOENT") return [] as string[];
      throw e;
    });
    return names
      .flatMap((name) => {
        if (!name.startsWith(`${this.base}.`)) return [];
        const m =
          /^(\d{4}-\d\d-\d\d(T\d\d-\d\d-\d\d)?)(\.before-[\w-]+)?\.json$/.exec(
            name.slice(this.base.length + 1),
          );
        if (!m) return [];
        const file = path.join(this.backupDir, name);
        return [{ file, stamp: m[1], daily: m[2] === undefined }];
      })
      .sort((a, b) => (a.stamp < b.stamp ? 1 : -1));
  }

  private async newestGoodBackup() {
    for (const { file } of await this.listBackups().catch(() => [])) {
      try {
        const contents = await fs.readFile(file, "utf8");
        if (typeof inspect(contents) !== "number") continue;
        return { contents, at: (await fs.stat(file)).mtime };
      } catch {} // try an older one
    }
    return null;
  }

  /** Local time as "2026-12-22T14-05-09"; the first 10 characters are the day. */
  private stamp(): string {
    const d = this.now();
    const p = (n: number) => String(n).padStart(2, "0");
    return (
      `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
      `T${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
    );
  }
}

/** The format version of valid history, or what is wrong with it. */
function inspect(contents: string): number | "damaged" | "newer" {
  let data: any;
  try {
    data = JSON.parse(contents);
  } catch {
    return "damaged";
  }
  if (!isRecord(data)) return "damaged";
  const version = data.version ?? 1;
  if (typeof version !== "number") return "damaged";
  // checked before the rest, which a later version may have changed
  if (version > STASH_HISTORY_VERSION) return "newer";
  // up to version 3 there was one history for all leagues
  const histories =
    version < 4
      ? [data]
      : isRecord(data.leagues) && Object.values(data.leagues);
  return histories && histories.every(isHistory) ? version : "damaged";
}

function isHistory(v: unknown): boolean {
  return (
    isRecord(v) &&
    isRecord(v.history) &&
    Object.values(v.history).every(Array.isArray) &&
    (v.sessions === undefined || Array.isArray(v.sessions))
  );
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Write to a temp file, flush it to disk, then rename, so `file` is never half-written. */
async function replaceFile(file: string, contents: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const handle = await fs.open(`${file}.tmp`, "w");
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(`${file}.tmp`, file);
}

/**
 * GET  /stash-history  -> the history JSON, or `null` if there is none yet. If a backup had
 *                         to be restored, `x-restored-from` is the time it was made.
 * PUT  /stash-history  -> replaces the history. `x-backup: before-<reason>` forces a backup
 *                         first; `x-backup-failed` is set if the daily one couldn't be made.
 *
 * Failures answer 4xx/5xx with `{ problem }`, never with empty history: the renderer would
 * take that as a fresh start and save over the real one.
 */
export function serveStashHistory(server: Server, history: StashHistoryFile) {
  server.addListener("request", (req, res) => {
    if (req.url !== "/stash-history") return;

    const fail = (status: number, problem: HistoryProblem) => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ problem }));
    };
    const failWith = (e: unknown) => {
      const problem = e instanceof HistoryFileError ? e.problem : "unreadable";
      fail(problem === "newer" ? 409 : 500, problem);
    };

    if (req.method === "GET") {
      history.read().then(({ contents, restoredFrom }) => {
        res.setHeader("content-type", "application/json");
        res.setHeader("cache-control", "no-store");
        if (restoredFrom) {
          res.setHeader("x-restored-from", restoredFrom.toISOString());
        }
        res.end(contents ?? "null");
      }, failWith);
      return;
    }

    if (req.method !== "PUT") {
      res.statusCode = 405;
      res.end();
      return;
    }
    const reason = req.headers["x-backup"];
    if (
      reason !== undefined &&
      !(typeof reason === "string" && /^before-[\w-]+$/.test(reason))
    ) {
      fail(400, "damaged");
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.once("end", () => {
      history
        .write(Buffer.concat(chunks).toString("utf8"), reason)
        .then(({ backupFailed }) => {
          if (backupFailed) res.setHeader("x-backup-failed", "1");
          res.statusCode = 204;
          res.end();
        }, failWith);
    });
  });
}
