# Rule: Unified UI Component Standard (Watermelon UI)

## The Mandate
Every pixel of this product comes from **one curated component set and one token sheet**. All UI
controls — inputs, buttons, toggles, radios, modals, cards, badges, toasts and navigation
elements — are built from the **Watermelon UI** components in `src/components/ui/` (imported
through the barrel `src/components/ui/index.ts`) or styled **strictly** with the centralized CSS
design tokens in `src/styles/theme.css`. A view that invents its own control is a defect, even
when it looks right.

## 1. Curated Component Library Only
- Import from the barrel: `import { Button, Card, Toggle } from "./components/ui";`
- Do not hand-roll a styled `<button>`, `<input>`, `<select>`, dialog, banner, badge or card in a
  view. If a control genuinely does not exist, **add a variant to the component set first**, then
  use it — never fork the styling into the view.
- Views may add **layout-only** classes from `src/App.css` (`app__*`, `workspace`, `hero__*`,
  `settings-window__*`, `settings-modal__*`, `about__*`, `crash-screen__*`). Those classes carry
  flex/grid geometry and reference tokens; they carry no visual identity of their own.

## 2. No Ad-Hoc Styling
Forbidden, without exception:
- Random inline `style` attributes on React elements. The only sanctioned inline styles are the
  two documented literals in `src/main.tsx` (the appended fault overlay and the missing-`#root`
  fallback) — they must render when the stylesheet itself failed to load.
- Unapproved external component libraries or CSS frameworks (Tailwind, MUI, Bootstrap, Chakra…).
  This project has **no** CSS dependency beyond its own two sheets.
- Conflicting colour palettes: default neon greens, unapproved bright primaries, or any hex
  literal outside `--surface-*`, `--border*`, `--text*`, `--accent*`, `--danger*`, `--warning*`,
  `--success*`.
- Mismatched radii. `--radius-sm` (6px), `--radius-md` (8px, "rounded-md"), `--radius-lg` (12px,
  "rounded-lg") and `--radius-full` are the complete set.
- Bespoke shadows, spacing values or font sizes. Use `--shadow-*`, `--space-*` and the
  `--text-*` / `--weight-*` scale.

## 3. Consistency First (the maritime design DNA)
| Slot | Token | Value |
| --- | --- | --- |
| Background canvas | `--surface-canvas` | `#0f172a` |
| Card / panel surface | `--surface-card` | `#1e293b` |
| Inset wells (inputs, switches, code) | `--surface-sunken` | `#0b1220` |
| Raised surfaces (secondary buttons, chips) | `--surface-raised` | `#273549` |
| Borders | `--border` / `--border-strong` / `--border-subtle` | `#334155` / `#475569` / 65 % alpha |
| Operational blue (fill, selected, focus) | `--accent` | `#0284c7` |
| Operational blue (accent text on dark) | `--accent-bright` | `#38bdf8` |
| Ink on an accent fill | `--accent-ink` | `#04121f` |
| Success / "ok" | `--success` | `#2dd4bf` (seafoam teal — **never** a neon green) |
| Danger / warning | `--danger` / `--warning` | `#f87171` / `#fbbf24` |

- Rounded-rectangle containers only: cards, modals and windows use `--radius-lg`, controls use
  `--radius-md`, micro-elements use `--radius-sm`.
- Typography stays on the shared scale (`--text-xs` … `--text-hero`, `--font-sans`,
  `--font-mono`) with weights from `--weight-medium` / `--weight-semibold` / `--weight-bold`.
- The light theme (`[data-theme="light"]`) is a **remap of the same token names**. It is never a
  second palette, and no component may branch on the theme.


## 4. Approved Inventory
| Component | File | Variants / props worth knowing | Use it for |
| --- | --- | --- | --- |
| `Button` | `Button.tsx` | `primary` / `secondary` / `ghost` / `icon`; `size` sm·md·lg; `radius` md·lg; `align`; `block`; `active` | every clickable action, rail entry, header glyph |
| `Input` | `Input.tsx` | `label` / `hint` / `invalid` / `inputSize` / `mono` | single-line text entry |
| `Switch` (+ `SwitchControl`) | `Switch.tsx` | `checked` / `onChange` / `disabled` / `ariaLabel` / `onIcon` / `offIcon` | the standalone switch ("Switch 10": gradient track, glyph thumb) |
| `Toggle` (+ `ToggleList`) | `Toggle.tsx` | `title` / `description` / `checked` / `disabled`; list `label` | preference rows ("Switch 12": copy left, switch right) and their stacked group |
| `RadioGroup` | `Radio.tsx` | `label` / `value` / `options` / `disabled` | 2–4 option single choice |
| `Card` (+ `CardHeader`, `CardBody`, `CardFooter`) | `Card.tsx` | `variant` surface·sunken·raised·plain·danger; `padding` none·sm·md·lg; `as`; header `headingLevel` / `titleClassName` / `icon` / `actions` | every container surface, including the crash card |
| `Badge` | `Badge.tsx` | `variant` neutral·info·success·warning·danger; `pill`; `uppercase` | status chips, metadata |
| `Modal` | `Modal.tsx` | `open` / `title` / `footer` / `size` / `dismissible` | in-window confirmations |
| `Toast` (+ `ToastRegion`, `useToasts`) | `Toast.tsx` | `variant` info·success·warning·danger; `title`; `onDismiss`; region `position` | persistent notices (inline) **and** transient acknowledgements (fixed region) |
| `cx` | `cx.ts` | `cx("ui-card", cond && "ui-card--raised")` | class joins inside components only |

Layout/typography primitives available to views (all token-driven, `ui.css`): `ui-stack`,
`ui-cluster`, `ui-fill`, `ui-scroll`, `ui-field`, `ui-label`, `ui-hint`, `ui-mono`, `ui-defrow`,
`ui-section-title` (+ `--hero`), `ui-section-sub`, `ui-text--danger`, `ui-notice-stack`
(+ `--page`), `ui-toggle-list` (the framed switch-group surface).

**Switch treatments — one control, two shapes.** `SwitchControl` owns the markup (hidden
`role="switch"` checkbox + track + thumb) and `.ui-switch__*` owns the styling, so the switch
cannot drift between the two presentations:

- **"Switch 10" — standalone** (`Switch`): its own `<label>`, accent-gradient track when on, a
  glide-animated thumb carrying two crossfading state glyphs (`onIcon` / `offIcon`), plus the
  accent halo. Used beside a heading or value readout — currently the Appearance theme control.
- **"Switch 12" — stacked list** (`Toggle` inside `ToggleList`): compact rows, copy on the left
  and the switch on the right, hairline separators between rows, whole-row hover and a single
  framed group surface. Used for multi-item configuration (Alerts, Tray & Startup).

A caller that already owns a labelling element must compose `SwitchControl`, never `Switch` —
nesting a `<label>` inside another `<label>` is invalid HTML and would make the accessible name
ambiguous.

**Currently unmounted in this template:** `Modal` (Settings is a genuine native window, Rule 6,
so there is no in-DOM dialog to host), `Input` (no free-text field yet) and `RadioGroup` (the
theme picker moved to the Switch 10 control; the group remains the approved choice for 2–4
option sets). All three ship typed, exported and documented for downstream views.

## 5. Adding a Component or Variant
1. Add the TypeScript wrapper in `src/components/ui/` with a doc comment explaining *why* it
   exists (match the JSDoc style already in that folder).
2. Add its `ui-*` styles to `src/components/ui/ui.css`, referencing tokens only.
3. Export it — with its prop types — from `src/components/ui/index.ts`.
4. Update the inventory in `MASTER_GUARDRAILS.md` Rule 7 and the table above.
5. Record the decision in `memory-bank/decisionLog.md`.

## 6. Accessibility Contract (part of the standard)
- Native elements with real semantics: `<button>`, `<input type="checkbox" role="switch">`,
  `<input type="radio">`. Visuals may be styled; semantics may not be faked.
- Every icon-only `Button` carries `aria-label` (and usually `title`).
- Notices announce themselves: `role="alert"` for `danger`, `role="status"` otherwise.
- Focus is visible through the single global `:focus-visible` outline (plus a token halo on
  inputs and switches). No component declares its own `outline`.

## Enforcement Checklist (pre-flight for any UI change)
- [ ] No raw styled `<button>` / `<input>` / `<select>` / dialog / card added to a view.
- [ ] No inline `style` prop (the documented `main.tsx` exceptions aside).
- [ ] No new UI dependency; no CSS framework.
- [ ] No hex/rgb/radius/shadow/spacing literal outside `src/styles/theme.css`.
- [ ] New control composed from the inventory, or a variant added to the set and registered in
      both inventories.
- [ ] Switch convention respected: `SwitchControl` for a row that supplies its own labelling,
      `Switch` only where the control brings its own `<label>` (never nest labels), `ToggleList`
      around any multi-item group so rows stay compact and framed.
- [ ] Stylesheet structure intact after any CSS edit: braces balanced, **no rule authored inside
      another rule**, no dangling declaration — and the built bundle carries no accidentally
      descendant-scoped component selector. A selector such as `.ui-defrow__value .ui-btn{…}` is the
      signature of a rule written inside an unterminated block (`memory-bank/mistakes.md` §11);
      class-name sweeps do **not** catch it.
- [ ] Light theme still works — components read tokens, never a hardcoded dark value.
- [ ] `npx tsc --noEmit` and `npm run build` pass; visual check through `npm run tauri dev`.

## Related Records
- `MASTER_GUARDRAILS.md` Rule 7 (canonical statement).
- `.cline/rules/tauri-standards.md` Rule 7 (condensed standards form).
- `.cline/rules/native-tauri-execution.md` (Rule 6 — the native runtime this UI ships inside).
- `memory-bank/decisionLog.md` — `[2026-09-25] Unified UI Component Standard (Watermelon UI)`.
- `memory-bank/progress.md` — verified gates for the token sheet and component base.
