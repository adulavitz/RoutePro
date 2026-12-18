/**
 * css-blocks.mjs — the CSS custom-property block reader shared by the repository's token gates
 * (`scripts/check-token-parity.mjs`, `scripts/check-chart-palette.mjs`).
 *
 * One parser, so two gates cannot disagree about what a "block" is or about how a value is
 * normalised.  No dependency: the sheets involved are flat top-level `selector { … }` blocks.
 */

/** Selector keys are compared with quotes and whitespace removed. */
export function normalizeSelector(selector) {
  return selector.replace(/["'\s]/g, "");
}

/** Strips every `/* … *\/` comment so inline annotations cannot affect values. */
export function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Index of the `}` matching the `{` at `open`, or -1 when unbalanced. */
export function matchingBrace(text, open) {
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
export function parseDeclarations(body) {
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
export function parseBlocks(css, label) {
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
