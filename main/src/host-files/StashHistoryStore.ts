import type { Server } from "http";
import { app, shell } from "electron";
import fs from "fs/promises";
import path from "path";
import {
  BACKUP_FOLDER,
  serveStashHistory,
  StashHistoryFile,
} from "./stash-history-file";

/**
 * Stash Value snapshot history, kept next to config.json in its own file so the config stays
 * small and settings edits (which replace the whole config) can't drop snapshots.
 *
 * The dev build uses a separate file, so it persists without touching real history.
 */
export function addStashHistoryRoutes(server: Server) {
  const file = path.join(
    app.getPath("userData"),
    "apt-data",
    process.env.VITE_DEV_SERVER_URL
      ? "stash-history.dev.json"
      : "stash-history.json",
  );
  serveStashHistory(server, new StashHistoryFile(file));
}

/** Show the history backups in the file manager, or an empty folder if there are none yet. */
export async function openStashBackups() {
  const dir = path.join(app.getPath("userData"), "apt-data", BACKUP_FOLDER);
  await fs.mkdir(dir, { recursive: true });
  await shell.openPath(dir);
}
