// Bundles the stash reader test with esbuild (it imports JSON assets and TS sources)
// and runs it in Node, passing any arguments through.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const outfile = path.join(here, "../../dist/test/stash-reader.test.js");

await esbuild.build({
  entryPoints: [path.join(here, "stash-reader.test.ts")],
  bundle: true,
  platform: "node",
  logLevel: "warning",
  outfile,
});

const { status } = spawnSync(
  process.execPath,
  [outfile, ...process.argv.slice(2)],
  { stdio: "inherit" },
);
process.exit(status ?? 1);
