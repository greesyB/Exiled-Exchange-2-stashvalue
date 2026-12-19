import type { StashValueWidget, Widget } from "@/web/overlay/widgets";

export const DEFAULT_SESSION_IDLE_MINUTES = 10;

/** The widget's config in a new install: closed, so it's opened from the widget menu. */
export function stashValueInstance(): StashValueWidget {
  return {
    wmId: 0,
    wmType: "stash-value",
    wmTitle: "Stash Value",
    wmWants: "hide",
    wmZorder: null,
    // Centre-top: clear of the stash panel (left) so the widget never ends up in the
    // screenshot that is being read.
    wmFlags: ["invisible-on-blur"],
    anchor: { pos: "tc", x: 50, y: 12 },
    readKey: null,
    historyLimit: {},
    sessionIdleMinutes: DEFAULT_SESSION_IDLE_MINUTES,
  };
}

/**
 * Leaves exactly one Stash Value widget in `widgets`. Earlier builds let the widget menu
 * add any number of them: every copy handled every read, and copies sharing a hotkey made
 * EE2 drop that hotkey altogether. Keeps the first copy with a hotkey (else the first),
 * or adds one to a config that has none.
 */
export function keepOneStashValueWidget(widgets: Widget[]): Widget[] {
  const copies = widgets.filter(
    (w): w is StashValueWidget => w.wmType === "stash-value",
  );
  if (!copies.length) {
    const added = stashValueInstance();
    added.wmId = Math.max(0, ...widgets.map((w) => w.wmId)) + 1;
    return [...widgets, added];
  }
  if (copies.length === 1) return widgets;
  const kept = copies.find((w) => w.readKey) ?? copies[0];
  return widgets.filter((w) => w.wmType !== "stash-value" || w === kept);
}
