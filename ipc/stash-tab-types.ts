/**
 * Stash tab types the stash reader recognises: the `name` of every layout in
 * main/src/vision/stash/assets/layouts.json (checked by StashReader at startup).
 */
export const STASH_TAB_TYPES = [
  "currency",
  "fragments",
  "abyss",
  "ritual",
  "essence",
  "breach",
  "expedition",
  "delirium",
  "socketables_runes",
  "socketables_augments",
  "socketables_soulcores",
  "socketables_idols",
  "socketables_kalguuran",
] as const;
