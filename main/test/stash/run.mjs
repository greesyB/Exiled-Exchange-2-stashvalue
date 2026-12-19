// Bundles a stash test script with esbuild (they import JSON assets and TS sources) and runs
// it in Node, passing the remaining arguments through. The script defaults to the regression
// suite; `--entry <file.ts>` picks another one in this folder.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
let entry = "stash-reader.test.ts";
const at = args.indexOf("--entry");
if (at >= 0) [, entry] = args.splice(at, 2);
const outfile = path.join(
  here,
  "../../dist/test",
  entry.replace(/\.ts$/, ".js"),
);

await esbuild.build({
  entryPoints: [path.join(here, entry)],
  bundle: true,
  platform: "node",
  logLevel: "warning",
  outfile,
});

const { status } = spawnSync(process.execPath, [outfile, ...args], {
  stdio: "inherit",
});
process.exit(status ?? 1);
