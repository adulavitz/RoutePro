#!/usr/bin/env node
/**
 * Settings-section parity gate.
 *
 * The rail, the deep-link validator and the pane routing describe ONE list of sections, and they
 * live in four places that cannot be allowed to drift:
 *
 *   1. `src/components/settings/tabs.ts` — `TABS` + `DEFAULT_TAB` + `TAB_LABELS` (the vocabulary).
 *   2. `src-tauri/src/settings_window.rs` — `TABS` + `DEFAULT_TAB` (the deep-link validator: a
 *      target Rust does not know falls back to `DEFAULT_TAB` before it ever reaches the UI).
 *   3. `src/SettingsWindow.tsx` — one `case "<tab>"` per section (the routing table).
 *   4. `src/components/settings/index.ts` — one exported pane per section (the barrel).
 *
 * A section in the rail with no pane renders a blank panel; a Rust tab with no TS entry silently
 * falls back to Appearance, which looks like a broken deep link rather than a missing file. Both
 * are build failures here instead of support tickets.
 *
 * Deliberately static: it parses declarations, so it runs in a second and needs no bundler, no
 * DOM and no Tauri.  Keep the declaration shapes it matches on (`const TABS: SettingsTab[] = [...]`,
 * `const TABS: [&str; N] = [...]`, `const DEFAULT_TAB`) stable when editing those files.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

function read(relative) {
  try {
    return readFileSync(join(root, relative), "utf8");
  } catch (err) {
    failures.push(`${relative} could not be read (${err.message})`);
    return "";
  }
}

/** Every string literal inside the first `[...]` after `anchor`. */
function literalsAfter(source, anchor, file) {
  const at = source.indexOf(anchor);
  if (at === -1) {
    failures.push(`${file}: "${anchor}" not found`);
    return [];
  }
  const open = source.indexOf("[", at + anchor.length);
  const close = source.indexOf("]", open);
  if (open === -1 || close === -1) {
    failures.push(`${file}: the array after "${anchor}" is not closed`);
    return [];
  }
  return [...source.slice(open, close).matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => m[1] ?? m[2]);
}

function scalarAfter(source, anchor, file) {
  const at = source.indexOf(anchor);
  if (at === -1) {
    failures.push(`${file}: "${anchor}" not found`);
    return null;
  }
  const match = /"([^"]+)"|'([^']+)'/.exec(source.slice(at + anchor.length));
  if (!match) {
    failures.push(`${file}: no string literal after "${anchor}"`);
    return null;
  }
  return match[1] ?? match[2];
}

function same(label, left, right) {
  const a = JSON.stringify(left);
  const b = JSON.stringify(right);
  if (a !== b) failures.push(`${label}\n    left : ${a}\n    right: ${b}`);
}

// 1 — the vocabulary
//
// The anchors start at a line boundary on purpose: `tabs.ts` *documents* the declaration shape
// (`const TABS: SettingsTab[] = [...]`) in its header, and an unanchored search matched that
// comment first — so the gate silently parsed an empty list and reported the whole set as missing.
// A gate that can match its own documentation is a gate that fails open.
const tabsFile = "src/components/settings/tabs.ts";
const tabsSource = read(tabsFile);
const tsTabs = literalsAfter(tabsSource, "\nexport const TABS: SettingsTab[] =", tabsFile);
const tsDefault = scalarAfter(tabsSource, "const DEFAULT_TAB: SettingsTab =", tabsFile);

// 2 — the Rust deep-link validator
const rustFile = "src-tauri/src/settings_window.rs";
const rustSource = read(rustFile);
const rustTabs = literalsAfter(rustSource, "\nconst TABS: [&str;", rustFile);
const rustDefault = scalarAfter(rustSource, "const DEFAULT_TAB: &str =", rustFile);
same("TABS drifted between tabs.ts and settings_window.rs", tsTabs, rustTabs);
same("DEFAULT_TAB drifted between tabs.ts and settings_window.rs", tsDefault, rustDefault);

// 3 — the routing table
const windowFile = "src/SettingsWindow.tsx";
const windowSource = read(windowFile);
const routed = [...windowSource.matchAll(/case\s+"([^"]+)":/g)].map((m) => m[1]);
same("SettingsWindow.tsx routes different sections than TABS", tsTabs, routed);

// 4 — the barrel: one Pane export per section, spelled after its section
const barrelFile = "src/components/settings/index.ts";
const barrelSource = read(barrelFile);
const paneFor = (tab) => `${tab.charAt(0).toUpperCase()}${tab.slice(1)}Pane`;
for (const tab of tsTabs) {
  if (!barrelSource.includes(`export { ${paneFor(tab)} }`)) {
    failures.push(`${barrelFile}: ${tab} has no \`${paneFor(tab)}\` export`);
  }
}

// 5 — every section must be labelled, or the rail renders an empty row
const labelsAt = tabsSource.indexOf("\nexport const TAB_LABELS");
const labels = labelsAt === -1 ? [] : [...tabsSource.slice(labelsAt).matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
same("TAB_LABELS does not cover exactly TABS", tsTabs, labels);

if (failures.length > 0) {
  console.error("Settings parity FAILED:");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `Settings parity OK — ${tsTabs.length} sections agree across tabs.ts, settings_window.rs, SettingsWindow.tsx and the pane barrel (default: ${tsDefault}).`,
);
