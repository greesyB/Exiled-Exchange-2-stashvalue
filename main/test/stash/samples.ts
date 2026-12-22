// Loading sample screenshots and comparing reads with their recorded expectations.
import fs from "node:fs";
import jpeg from "jpeg-js";
import type { ImageData } from "../../src/vision/utils";
import type { StashReadResult } from "../../../ipc/types";

/** number: exact count, "~N": approximate (thousands) count, "unreadable": frame seen,
 *  digits not, null: frame not seen (covered by a tooltip or the cursor). */
export type SlotExpectation = number | `~${number}` | "unreadable" | null;

export interface Expectation {
  tab: string | null;
  /** "fixed" guards the fast path: a sample that drops to the search is a regression */
  method: "fixed" | "search";
  slots: Record<string, SlotExpectation>;
}

export function loadBGRA(file: string): ImageData {
  const img = jpeg.decode(fs.readFileSync(file), {
    useTArray: true,
    formatAsRGBA: true,
    maxMemoryUsageInMB: 1024,
  });
  const d = new Uint8Array(img.data);
  for (let i = 0; i < d.length; i += 4) [d[i], d[i + 2]] = [d[i + 2], d[i]];
  return { width: img.width, height: img.height, data: d };
}

export function describe(result: StashReadResult): Expectation {
  const slots: Record<string, SlotExpectation> = {};
  for (const s of result.slots) {
    slots[s.key] = s.unreadable
      ? "unreadable"
      : s.count === null
        ? null
        : s.approx
          ? `~${s.count}`
          : s.count;
  }
  return { tab: result.tab, method: result.method ?? "search", slots };
}

export function diff(want: Expectation, got: Expectation): string[] {
  const out: string[] = [];
  if (want.tab !== got.tab) out.push(`tab: want ${want.tab}, got ${got.tab}`);
  if (want.method !== got.method) {
    out.push(`method: want ${want.method}, got ${got.method}`);
  }
  for (const key of new Set([
    ...Object.keys(want.slots),
    ...Object.keys(got.slots),
  ])) {
    const w = key in want.slots ? want.slots[key] : "(no slot)";
    const g = key in got.slots ? got.slots[key] : "(no slot)";
    if (w !== g) out.push(`slot ${key}: want ${w}, got ${g}`);
  }
  return out;
}
