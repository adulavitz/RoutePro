/**
 * VrmEblPills — the left-side status-bar LED pills for live VRM/EBL overlays (Slice 2).
 *
 * One round `Button` per instance in the status bar's left slot (before the warning `Badge`s):
 * a 7 px LED lamp in `--success` while the instance is active/focused and dimmed (`--text-faint`)
 * when inactive, the stable `VRM/EBL <ordinal>` label, and `aria-pressed` mirroring the focus
 * state.  Clicking a pill focuses that instance; closing its floating panel removes the instance,
 * so the pill disappears together with the overlay and the panel.
 */
import { vrmEblLabel } from "../vrmEbl";
import { useVrmEbl } from "../vrmEblProvider";
import { Button, cx } from "./ui";

export function VrmEblPills() {
  const { state, actions } = useVrmEbl();
  if (state.instances.length === 0) return null;
  return (
    <>
      {state.instances.map((instance) => {
        const label = vrmEblLabel(instance);
        const active = instance.id === state.activeId;
        return (
          <Button
            key={instance.id}
            variant="ghost"
            size="sm"
            radius="full"
            className={cx(
              "app__statusbar__tool-pill",
              active && "app__statusbar__tool-pill--active",
            )}
            data-vrm-pill={instance.id}
            aria-pressed={active}
            aria-label={active ? `${label} — active` : `Focus ${label}`}
            title={active ? `${label} — active` : `Focus ${label}`}
            onClick={() => actions.focus(instance.id)}
          >
            <span className="app__statusbar__tool-led" aria-hidden="true" />
            {label}
          </Button>
        );
      })}
    </>
  );
}
