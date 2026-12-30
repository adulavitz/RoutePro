/**
 * RouteReportModal.tsx — the Route Report print preview (V017), opened from the Route Details `☰`
 * menu's **Print Route Report**.
 *
 * A preview, not a second editor: the variant selector (`Summary (Portrait)` / `Detailed
 * (Landscape)`) and the **Include Chart Overview** toggle only choose what prints, and the sheet
 * below is the very same `RouteReportSheet` that is printed, so the preview cannot disagree with
 * the page.  Every figure comes from the pure `buildRouteReport` (`src/routeReport.ts`): no maths,
 * no formatting and no clock live here (the epoch stamp is read once on open).
 *
 * **Two mounts of one document.**  The dialog holds the WYSIWYG preview; while it is open a second
 * copy is portalled to `document.body` inside `.report-print-portal`, hidden on screen.  WebView2
 * printed a blank page for the in-dialog copy — the modal's fixed, scrolling panel is not a
 * document — so `window.print()` prints the body-level clone and `@media print` hides `#root`
 * outright (`App.css`).  The portal is the print path only: no controls, no state, the same
 * `data-orientation` the named `@page` rule reads, and it is removed the moment the dialog closes.
 *
 * Composes the approved primitives only (`Modal`, `RadioGroup` segment, `Toggle`, `Button`);
 * all data comes from `RouteProvider` through `useRoute()` (Rules 1/2/11).
 */
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import {
  ROUTE_REPORT_VARIANTS,
  buildRouteReport,
  type RouteReportModel,
  type RouteReportVariant,
} from "../routeReport";
import { useRoute } from "../routeProvider";
import { useVessel, vesselHeadline } from "../vessel";
import { RouteReportSheet } from "./RouteReportSheet";
import { Button, Modal, RadioGroup, Toggle, ToggleList } from "./ui";

const VARIANT_OPTIONS = ROUTE_REPORT_VARIANTS.map((entry) => ({
  value: entry.value,
  label: entry.label,
}));

export interface RouteReportModalProps {
  open: boolean;
  onClose: () => void;
  /** A captured chart image for the overview page; none is captured in this build. */
  chartSnapshotUrl?: string | null;
}

export function RouteReportModal({ open, onClose, chartSnapshotUrl = null }: RouteReportModalProps) {
  const route = useRoute();
  const vessel = useVessel();
  const detail = route.detail;
  /** The vessel identity line for the report header — `""` when no vessel is recorded. */
  const vesselLine = vesselHeadline(vessel.vessel) ?? "";

  const [variant, setVariant] = useState<RouteReportVariant>("summary");
  const [includeOverview, setIncludeOverview] = useState(true);
  const [alternateRows, setAlternateRows] = useState(true);
  // The footer's date/time stamp is read at the impure call site — once, when the sheet opens.
  const [generatedEpochSecs, setGeneratedEpochSecs] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (open) setGeneratedEpochSecs(Math.floor(Date.now() / 1000));
  }, [open]);

  const model = useMemo<RouteReportModel | null>(
    () =>
      detail
        ? buildRouteReport({
            route: detail.route,
            waypoints: route.waypoints,
            variant,
            vessel: vesselLine,
            generatedEpochSecs,
          })
        : null,
    [detail, route.waypoints, variant, vesselLine, generatedEpochSecs],
  );

  return (
    <>
      <Modal
        open={open}
        title="Print Route Report"
        size="lg"
        onClose={onClose}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button
              variant="primary"
              size="sm"
              aria-disabled={model === null ? "true" : undefined}
              title={model === null ? "The route could not be read" : "Print the sheet above"}
              onClick={() => {
                if (model !== null) window.print();
              }}
            >
              Print
            </Button>
          </>
        }
      >
        <div className="ui-stack ui-stack--tight">
          <div className="report-controls">
            <RadioGroup
              name="route-report-variant"
              label="Report variant"
              caption="Report variant"
              variant="segment"
              value={variant}
              options={VARIANT_OPTIONS}
              onChange={(next) => setVariant(next as RouteReportVariant)}
            />
            <ToggleList label="Report sections">
              <div className="report-controls__row">
                <Toggle
                  title="Include Chart Overview"
                  state={includeOverview ? "Overview page first" : "Waypoint table only"}
                  checked={includeOverview}
                  onChange={setIncludeOverview}
                />
                <Toggle
                  title="Alternate row shading"
                  state={alternateRows ? "Shaded" : "Plain"}
                  checked={alternateRows}
                  onChange={setAlternateRows}
                />
              </div>
            </ToggleList>
          </div>
          <p className="ui-hint">
            Printing uses the webview&apos;s own dialog: choose A4 and turn off &ldquo;Headers and
            footers&rdquo; there if the page prints the window title or a URL above the sheet.
          </p>

          {model === null ? (
            <p className="ui-hint">This route could not be read, so there is nothing to print.</p>
          ) : (
            <RouteReportSheet
              model={model}
              includeOverview={includeOverview}
              alternateRows={alternateRows}
              chartSnapshotUrl={chartSnapshotUrl}
            />
          )}
        </div>
      </Modal>

      {/* The printed document: the same sheet, outside `#root`, visible only under `@media print`. */}
      {open && model !== null
        ? createPortal(
            <div className="report-print-portal">
              <RouteReportSheet
                model={model}
                includeOverview={includeOverview}
                alternateRows={alternateRows}
                chartSnapshotUrl={chartSnapshotUrl}
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

export default RouteReportModal;
