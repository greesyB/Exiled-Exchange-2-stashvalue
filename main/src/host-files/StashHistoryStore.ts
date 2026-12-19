import type { Server } from "http";
import { app } from "electron";
import fs from "fs/promises";
import path from "path";

const MAX_BYTES = 16_000_000;

/**
 * Stash Value snapshot history, kept next to config.json in its own file so the config stays
 * small and settings edits (which replace the whole config) can't drop snapshots.
 *
 * GET  /stash-history  -> the file's JSON, or `null` if there is none yet
 * PUT  /stash-history  -> replaces the file (written to a temp file, then renamed)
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
  let writing = Promise.resolve();

  server.addListener("request", (req, res) => {
    if (req.url !== "/stash-history") return;

    if (req.method === "GET") {
      fs.readFile(file, "utf8")
        .catch(() => "null")
        .then((contents) => {
          res.setHeader("content-type", "application/json");
          res.end(contents);
        });
      return;
    }

    if (req.method !== "PUT") return;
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
      const contents = Buffer.concat(chunks).toString("utf8");
      try {
        JSON.parse(contents);
      } catch {
        res.statusCode = 400;
        res.end();
        return;
      }
      // serialise writes so an older save can never land after a newer one
      writing = writing.then(async () => {
        try {
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.writeFile(`${file}.tmp`, contents);
          await fs.rename(`${file}.tmp`, file);
          res.statusCode = 204;
        } catch {
          res.statusCode = 500;
        }
        res.end();
      });
    });
  });
}
