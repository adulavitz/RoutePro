/**
 * Token parity gate — `src/styles/theme.css` ↔ `docs-site/src/css/tokens.css`.
 *
 * The embedded documentation site keeps its own copy of the maritime design
 * tokens instead of importing the application sheet (different bundler, different
 * base URL, and the app sheet drags in element defaults that belong to the two
 * native windows — see docs-site/README.md). A copy is only safe if drift is
 * impossible, so this script compares the two files and fails the build on ANY
 * difference: a missing token, an extra token, or a changed value, in either the
 * dark `:root` block or the light remap.
 *
 * Run directly: `npm run check:tokens`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = path.join(REPO_ROOT, "src", "styles", "theme.css");
const MIRROR = path.join(REPO_ROOT, "docs-site", "src", "css", "tokens.css");

/** Selector keys are compared with quotes and whitespace removed. */
function normalizeSelector(selector) {
  return selector.replace(/["'\s]/g, "");
}

/** Strips every `/* … *\/` comment so inline annotations cannot affect values. */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Index of the `}` matching the `{` at `open`, or -1 when unbalanced. */
function matchingBrace(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** `--name: value;` declarations of one block body, keyed by name. */
function parseDeclarations(body) {
  const declarations = new Map();
  for (const chunk of body.split(";")) {
    const declaration = chunk.trim();
    if (!declaration || !declaration.startsWith("--")) continue;
    const colon = declaration.indexOf(":");
    if (colon === -1) {
      throw new Error(`malformed declaration: ${declaration}`);
    }
    const name = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).trim().replace(/\s+/g, " ");
    declarations.set(name, value);
  }
  return declarations;
}

/** Every top-level `selector { … }` block of a stylesheet. */
function parseBlocks(css, label) {
  const text = stripComments(css);
  const blocks = new Map();
  let cursor = 0;
  while (cursor < text.length) {
    const open = text.indexOf("{", cursor);
    if (open === -1) break;
    const selector = normalizeSelector(text.slice(cursor, open).trim());
    const close = matchingBrace(text, open);
    if (close === -1) {
      throw new Error(`${label}: unbalanced braces after selector "${selector}"`);
    }
    blocks.set(selector, parseDeclarations(text.slice(open + 1, close)));
    cursor = close + 1;
  }
  return blocks;
}

/** Equality check that reports each difference instead of just failing. */
function diffBlock(name, source, mirror, problems) {
  for (const [token, value] of source) {
    if (!mirror.has(token)) {
      problems.push(`${name}: ${token} is missing from the docs mirror`);
    } else if (mirror.get(token) !== value) {
      problems.push(
        `${name}: ${token} differs — theme.css "${value}" vs docs tokens.css "${mirror.get(token)}"`,
      );
    }
  }
  for (const token of mirror.keys()) {
    if (!source.has(token)) {
      problems.push(`${name}: ${token} exists only in the docs mirror`);
    }
  }
}

function read(file) {
  if (!fs.existsSync(file)) {
    throw new Error(`${path.relative(REPO_ROOT, file)} does not exist`);
  }
  return fs.readFileSync(file, "utf8");
}

const sourceBlocks = parseBlocks(read(SOURCE), "theme.css");
const mirrorBlocks = parseBlocks(read(MIRROR), "docs tokens.css");

const problems = [];
let compared = 0;
let comparedBlocks = 0;
for (const [selector, sourceDeclarations] of sourceBlocks) {
  // Blocks that declare no custom properties are the application's base layer
  // (`body`, element defaults, `::selection`).  Those belong to the two native
  // windows — the docs site's chrome is Infima's — so they are deliberately not
  // mirrored, and the palette is the contract this gate enforces.
  if (sourceDeclarations.size === 0) continue;

  const mirrorDeclarations = mirrorBlocks.get(selector);
  if (!mirrorDeclarations) {
    problems.push(`the docs mirror has no "${selector}" block`);
    continue;
  }
  diffBlock(selector, sourceDeclarations, mirrorDeclarations, problems);
  compared += sourceDeclarations.size;
  comparedBlocks += 1;
}
for (const [selector, mirrorDeclarations] of mirrorBlocks) {
  if (mirrorDeclarations.size === 0) continue;
  if (!sourceBlocks.has(selector)) {
    problems.push(`the docs mirror declares an unknown block "${selector}"`);
  }
}

if (problems.length > 0) {
  console.error("Token parity FAILED — the docs mirror drifted from theme.css:");
  for (const problem of problems) console.error(`  • ${problem}`);
  console.error(
    "\nFix: copy the offending declaration(s) into docs-site/src/css/tokens.css " +
      "(values, not names, are the contract).",
  );
  process.exit(1);
}

console.log(
  `Token parity OK — ${compared} declarations across ${comparedBlocks} token block(s) match.`,
);
