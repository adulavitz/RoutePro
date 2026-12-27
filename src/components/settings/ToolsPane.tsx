/**
 * Tools — application-level tool preferences.  One bounded concern today: the maximum number of
 * simultaneous Combined VRM/EBL overlays (`AppSettings.vrm_ebl_max_count`, 1..=8, default 2).
 * Lowering the limit evicts the newest overlays first; the provider enforces it on the open chart
 * as soon as the saved record arrives, and Rust clamps the stored value.
 */
import { useEffect, useState } from "react";

import {
  VRM_EBL_MAX_COUNT_MAX,
  VRM_EBL_MAX_COUNT_MIN,
  clampVrmEblMaxCount,
} from "../../vrmEbl";
import { Combobox, type ComboboxOption } from "../ui";
import { PaneHead, type PaneProps } from "./parts";

const VRM_EBL_OPTIONS: ReadonlyArray<ComboboxOption> = Array.from(
  { length: VRM_EBL_MAX_COUNT_MAX - VRM_EBL_MAX_COUNT_MIN + 1 },
  (_, index) => {
    const count = VRM_EBL_MAX_COUNT_MIN + index;
    return { value: String(count), label: `${count} overlay${count === 1 ? "" : "s"}` };
  },
);

export function ToolsPane({ settings, onChange, saving }: PaneProps) {
  const saved = String(clampVrmEblMaxCount(settings.vrm_ebl_max_count));
  const [draft, setDraft] = useState(saved);
  useEffect(() => {
    setDraft(saved);
  }, [saved]);

  return (
    <>
      <PaneHead
        title="Tools"
        subtitle="Limits and preferences for the chart's measurement tools."
      />
      <Combobox
        label="Simultaneous VRM/EBL overlays"
        hint="Lowering the limit closes the newest VRM/EBL overlays first."
        value={draft}
        onValueChange={setDraft}
        selectedValue={saved}
        options={VRM_EBL_OPTIONS}
        disabled={saving}
        onSelect={(value) => {
          const next = clampVrmEblMaxCount(Number(value));
          if (String(next) !== saved) onChange({ vrm_ebl_max_count: next });
        }}
        emptyMessage="Pick a number from 1 to 8."
      />
    </>
  );
}
