/**
 * SetupPlaceholderSection.tsx — the honest empty state for a navigation module that is only a
 * placeholder (and for the half of a module that is not built yet).
 *
 * The navigation tree names every top-level module up front (`Charts`, `Voyage Planning`,
 * `Hydro & Met`, `Vessel & Resources`, `Help & Support`), so selecting one must never open a
 * blank drawer or an invented control: it states what the module will own and that it does not
 * exist yet.  Two text primitives only (`ui-label` + `ui-hint`), no control, no state, no data
 * access (Rules 1/2/11).
 */

export interface SetupPlaceholderSectionProps {
  /** The headline — e.g. `Not built yet`. */
  headline: string;
  /** One or two sentences saying what is missing and, where it already lives, where to go. */
  detail: string;
}

export function SetupPlaceholderSection({ headline, detail }: SetupPlaceholderSectionProps) {
  return (
    <div className="ui-stack ui-stack--tight">
      <span className="ui-label">{headline}</span>
      <p className="ui-hint">{detail}</p>
    </div>
  );
}

export default SetupPlaceholderSection;
