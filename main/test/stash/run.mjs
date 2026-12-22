// Bundles a stash test script with esbuild (they import JSON assets and TS sources) and runs
// it in Node, passing the remaining arguments through. The script defaults to the regression
// suite; `--entry <file.ts>` picks another one in this folder. `--electron` runs it in the
// app's Electron, acting as plain Node: the runtime the app uses, which can read asar files.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
let entry = "stash-reader.test.ts";
const at = args.indexOf("--entry");
if (at >= 0) [, entry] = args.splice(at, 2);
const electronAt = args.indexOf("--electron");
if (electronAt >= 0) args.splice(electronAt, 1);
const outfile = path.join(
  here,
  "../../dist/test",
  entry.replace(/\.ts$/, ".js"),
);

await esbuild.build({
  entryPoints: [path.join(here, entry)],
  bundle: true,
  platform: "node",
  external: ["esbuild"],
  logLevel: "warning",
  outfile,
});

// outside Electron, its package exports the path of the executable
const runtime =
  electronAt >= 0
    ? createRequire(import.meta.url)("electron")
    : process.execPath;
const { status } = spawnSync(runtime, [outfile, ...args], {
  stdio: "inherit",
  env: {
    ...process.env,
    ...(electronAt >= 0 && { ELECTRON_RUN_AS_NODE: "1" }),
  },
});
process.exit(status ?? 1);
