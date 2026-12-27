/**
 * Vessel — the application-level pointer to the vessel record, which is now edited in the chart's
 * **setup drawer**: `Vessel & Resources → Vessel` (`SetupVesselSection`), on three sub-pages —
 * Identity & Compliance, Dimensions & Clearance and Propulsion & Hydrostatics.
 *
 * This pane carries **no editable field**: one record deserves one editor, and the drawer is where
 * the vessel's operational data lives beside the chart. What is left here is the derived, read-only
 * fact — the stored identity and the last save stamp — read through `useVessel()`, so a save made
 * in the drawer shows up here the moment this pane is opened.
 *
 * A read-only fact is a `DefRow` (never a `Badge` — `ui-standards.md` §7), and a failed read is a
 * sentence with a reason, not "no vessel recorded yet" (Rule 8).
 */
import { formatFullEpochSecs, relativeTime } from "../../format";
import { useVessel } from "../../vessel";
import { Toast } from "../ui";
import { DefRow, PaneHead } from "./parts";

export function VesselPane() {
  const { vessel, loading, error, dismissError } = useVessel();

  let nameLine: string;
  if (loading) {
    nameLine = "reading the record…";
  } else if (vessel) {
    nameLine = vessel.name;
  } else {
    nameLine = "no vessel recorded yet";
  }

  let savedLine: string;
  if (loading) {
    savedLine = "reading the record…";
  } else if (vessel && vessel.updated_epoch_secs > 0) {
    savedLine = `${relativeTime(vessel.updated_epoch_secs)} · ${formatFullEpochSecs(
      vessel.updated_epoch_secs,
    )}`;
  } else {
    savedLine = "no vessel recorded yet";
  }

  return (
    <>
      <PaneHead
        title="Vessel"
        subtitle="The vessel record is edited in the chart's setup drawer, not in this window."
      />

      {/* A read that failed is not "no vessel recorded yet" — it is a sentence with a reason. */}
      {error ? (
        <div className="ui-notice-stack">
          <Toast variant="danger" title="Vessel record unavailable" onDismiss={dismissError}>
            {error}
          </Toast>
        </div>
      ) : null}

      <div className="ui-stack ui-stack--tight about__rows">
        <DefRow label="Vessel" value={nameLine} />
        <DefRow
          label="IMO number"
          value={vessel && vessel.imo_number.length > 0 ? vessel.imo_number : "not recorded"}
        />
        <DefRow
          label="MMSI"
          value={vessel && vessel.mmsi.length > 0 ? vessel.mmsi : "not recorded"}
        />
        <DefRow label="Last saved" value={savedLine} />
      </div>

      <p className="ui-hint">
        The vessel record is set in the chart&apos;s setup drawer, in{" "}
        <strong>Vessel &amp; Resources → Vessel</strong>:{" "}
        <strong>Identity &amp; Compliance</strong> (name, IMO number, MMSI, call sign, flag, port of
        registry, owner / operator, type, GT, NT, GRT, DWT, notes),{" "}
        <strong>Dimensions &amp; Clearance</strong> (LOA, LBP, breadth, deep draft, height) and{" "}
        <strong>Propulsion &amp; Hydrostatics</strong> (main engine, fuel grade, generators, daily
        generator consumption, activity mode, block coefficient). This pane only states what is
        stored.
      </p>
    </>
  );
}

export default VesselPane;
