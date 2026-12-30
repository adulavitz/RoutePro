import type { ReactNode } from "react";
import { Popover } from "./ui";

/**
 * SetupInfoPopover.tsx — the compact drawer row's `ⓘ` affordance.
 *
 * A `Toggle` row in the setup drawer used to carry its whole explanation under the title, so a
 * section with ten switches read as ten paragraphs.  A compact row keeps the **title** and moves
 * the explanation behind this `ⓘ` disclosure, handed to `Toggle`'s `info` slot (rendered as a
 * sibling of the row's `<label>`, never inside it — a button nested in a label is activated
 * together with the switch).
 *
 * It is the curated `Popover` in its **hover** form: the panel opens on pointer-hover **or
 * keyboard focus** (a real `<button>` in the tab order with `aria-haspopup` / `aria-expanded`,
 * labelled `About <title>`), closes on pointer-leave, blur or Escape, and Escape returns focus to
 * the trigger.  The panel is a `role="dialog"` titled by the row's own title, so the copy it
 * carries is announced rather than merely painted.
 *
 * Geometry note: the setup drawer's section is 320 px wide and clips its own overflow, so the
 * component sheet's panel width (280 px) and the toggle list's `overflow: visible` are what keep
 * this panel inside the drawer — both are component-sheet rules, no token was added.
 *
 * Every consumer is a drawer section (`SetupChartFeaturesSection`, `SetupTextSymbolsSection`,
 * `SetupTidesCurrentsSection`, `SetupUnitsSection`) or the route export dialog
 * (`RouteExportModal`); it holds no state of its own and performs no data access (Rules 1/2/11).
 */

export interface SetupInfoPopoverProps {
  /** The row's title — the panel heading and the trigger's accessible name (`About <title>`). */
  title: string;
  /** The explanation the compact row no longer prints inline (a paragraph or a short block). */
  detail: ReactNode;
}

export function SetupInfoPopover({ title, detail }: SetupInfoPopoverProps) {
  return (
    <Popover
      icon
      trigger={<span aria-hidden="true">ⓘ</span>}
      triggerLabel={`About ${title}`}
      title={title}
      triggerMode="hover"
      align="end"
    >
      <p className="ui-hint">{detail}</p>
    </Popover>
  );
}

export default SetupInfoPopover;
