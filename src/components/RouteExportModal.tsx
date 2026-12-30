/**
 * RouteExportModal.tsx — the one shared Route Export dialog (Phases 3a–3c), opened from the Route
 * Details `☰` menu's **Export (.gpx, .kml, .csv)**.
 *
 * A settings sheet, not an editor: it chooses the **format** (CSV, GPX or KML), and for CSV the
 * **scope** (Summary / Detailed), whether the **formula-ready numeric columns** join the display
 * strings, and whether the file carries a **UTF-8 BOM** (default on — Excel on Windows keeps `°`
 * and `′` with it).  GPX and KML have no options: GPX writes the waypoints as `<wpt>` placemarks
 * plus an ordered `<rte>`, KML a Waypoints folder of pins and a Route folder with the track.
 *
 * **The Google Earth prompt is opt-in.**  Once a KML file is written, the dialog asks
 * `detectGoogleEarth()` and — only when an installation was found — shows an **Open in Google
 * Earth** button beside the saved confirmation.  Nothing launches until that button is pressed.
 *
 * Nothing here touches a file: `buildRouteCsvExport` / `buildRouteGpxExport` /
 * `buildRouteKmlExport` (`src/routeExport.ts`) build the spec from the draft and `exportRouteCsv` /
 * `exportRouteGpx` / `exportRouteKml` (`src/routeExportApi.ts`) hand it to Rust, which opens the
 * native save dialog, composes the file and writes it.  Every format answers the same outcome,
 * reports the same way, and treats a cancelled dialog as nothing having happened; a refusal names
 * its reason.  Composes the approved primitives only (Rules 1/2/7/11).
 */
import { useEffect, useState } from "react";

import { APP_INFO } from "../appInfo";
import {
  ROUTE_EXPORT_FORMATS,
  buildRouteCsvExport,
  buildRouteGpxExport,
  buildRouteKmlExport,
  routeExportScopeLabel,
  type RouteExportFormatId,
  type RouteExportScope,
} from "../routeExport";
import {
  detectGoogleEarth,
  exportRouteCsv,
  exportRouteGpx,
  exportRouteKml,
  openInGoogleEarth,
} from "../routeExportApi";
import { useRoute } from "../routeProvider";
import type { RouteExportOutcome } from "../types";
import { SetupInfoPopover } from "./SetupInfoPopover";
import { Button, Modal, RadioGroup, Toast, Toggle, ToggleList } from "./ui";

/** The format picker's options: the label and whether it may be chosen. */
const FORMAT_OPTIONS = ROUTE_EXPORT_FORMATS.map((format) => ({
  value: format.id,
  label: format.label,
  disabled: !format.enabled,
}));

/** What each format writes — the caption row's `ⓘ`, one note per format. */
const FORMAT_NOTES = ROUTE_EXPORT_FORMATS.map(
  (format) => `${format.label} \u2014 ${format.note}`,
).join(" \u00b7 ");

/** The `creator` attribute every GPX 1.1 document carries — the build's own identity (Rule 7). */
const GPX_CREATOR = `${APP_INFO.displayName} ${APP_INFO.version}`;

export interface RouteExportModalProps {
  open: boolean;
  onClose: () => void;
}

export function RouteExportModal({ open, onClose }: RouteExportModalProps) {
  const route = useRoute();
  const detail = route.detail;
  const waypoints = route.waypoints;

  /** The chosen export format — every format the picker lists is selectable. */
  const [format, setFormat] = useState<RouteExportFormatId>("csv");
  const [scope, setScope] = useState<RouteExportScope>("summary");
  const [formulaNumeric, setFormulaNumeric] = useState(true);
  const [utf8Bom, setUtf8Bom] = useState(true);
  const [busy, setBusy] = useState(false);
  /** The last refusal — its title names the action that failed (export vs launch), never a blanket. */
  const [failure, setFailure] = useState<{ title: string; reason: string } | null>(null);
  const [exported, setExported] = useState<RouteExportOutcome | null>(null);
  /** Where Google Earth was found, once a KML file has been written — `null` = not offered. */
  const [googleEarthPath, setGoogleEarthPath] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  // The display strings come from the print model, whose footer carries a stamp: read at open.
  const [generatedEpochSecs, setGeneratedEpochSecs] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!open) return;
    setGeneratedEpochSecs(Math.floor(Date.now() / 1000));
    setFailure(null);
    setExported(null);
    setGoogleEarthPath(null);
  }, [open]);

  const blockedReason =
    detail === null
      ? "The route could not be read"
      : waypoints.length === 0
        ? "This route has no waypoints to export"
        : busy
          ? "Still writing the file"
          : null;

  /** Only the CSV has options; GPX and KML write what the route is. */
  const isGpx = format === "gpx";
  const isKml = format === "kml";

  async function onExport() {
    if (!detail || busy || waypoints.length === 0) return;
    setBusy(true);
    setFailure(null);
    setExported(null);
    setGoogleEarthPath(null);
    const outcome = isKml
      ? await exportRouteKml(
          buildRouteKmlExport({
            route: detail.route,
            waypoints,
            generatedEpochSecs,
          }),
        )
      : isGpx
        ? await exportRouteGpx(
            buildRouteGpxExport({
              route: detail.route,
              waypoints,
              creator: GPX_CREATOR,
            }),
          )
        : await exportRouteCsv(
            buildRouteCsvExport({
              route: detail.route,
              waypoints,
              scope,
              formulaNumeric,
              utf8Bom,
              generatedEpochSecs,
            }),
          );
    setBusy(false);
    if (outcome.failure) {
      setFailure({ title: "Export failed", reason: outcome.failure });
      return;
    }
    // `null` with no failure is the operator dismissing the save dialog: nothing was written.
    if (!outcome.value) return;
    setExported(outcome.value);
    if (isKml) {
      // Opt-in only: probe so the offer can exist — the launch waits for the operator's click.
      const probe = await detectGoogleEarth();
      setGoogleEarthPath(probe.value ?? null);
    }
  }

  /** Opens the file this dialog just wrote — only ever on the operator's click. */
  async function onOpenInGoogleEarth() {
    if (!exported || launching) return;
    setLaunching(true);
    setFailure(null);
    const outcome = await openInGoogleEarth(exported.path);
    setLaunching(false);
    if (outcome.failure) {
      setFailure({ title: "Google Earth could not be opened", reason: outcome.failure });
    }
  }

  return (
    <Modal
      open={open}
      title="Export Route"
      size="md"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            aria-disabled={blockedReason === null ? undefined : "true"}
            title={
              blockedReason ??
              `Choose where to write the ${isKml ? "KML" : isGpx ? "GPX" : "CSV"} in the save dialog`
            }
            onClick={() => {
              if (blockedReason === null) void onExport();
            }}
          >
            {busy ? "Exporting…" : isKml ? "Export KML" : isGpx ? "Export GPX" : "Export CSV"}
          </Button>
        </>
      }
    >
      <div className="ui-stack ui-stack--tight">
        <RadioGroup
          name="route-export-format"
          label="Export format"
          caption="Format"
          variant="segment"
          value={format}
          options={FORMAT_OPTIONS}
          onChange={(next) => setFormat(next)}
          help={<SetupInfoPopover title="Export format" detail={FORMAT_NOTES} />}
        />
        {isGpx || isKml ? (
          <p className="ui-hint">
            {isKml
              ? "KML 2.2 writes a Waypoints folder of pins (position, leg facts and the BRM line) and a Route folder holding the track. When Google Earth is installed, opening the file is offered — never done for you."
              : "GPX 1.1 writes one <wpt> placemark per waypoint plus an ordered <rte> for the route — its position, its name and its BRM line. The leg maths stays with the CSV."}
          </p>
        ) : (
          <ToggleList label="CSV options">
            <Toggle
              title="Scope"
              state={routeExportScopeLabel(scope)}
              checked={scope === "detailed"}
              onChange={(next) => setScope(next ? "detailed" : "summary")}
              info={
                <SetupInfoPopover
                  title="Scope"
                  detail="Summary writes the waypoint facts — position, course, distance, speed, leg time and the running distance. Detailed adds the corridor facts (XTD port and starboard, turn radius, symbol) and the BRM notes."
                />
              }
            />
            <Toggle
              title="Formula-ready numeric columns"
              state={formulaNumeric ? "Numbers added" : "Display text only"}
              checked={formulaNumeric}
              onChange={setFormulaNumeric}
              info={
                <SetupInfoPopover
                  title="Formula-ready numeric columns"
                  detail="Adds lat_deg, lon_deg, course_deg, leg_dist_nm, accum_dist_nm, speed_kts and leg_minutes beside the display strings, plus xtd_port_nm, xtd_stbd_nm and turn_radius_nm in Detailed — bare numbers, so a spreadsheet formula reads them."
                />
              }
            />
            <Toggle
              title="UTF-8 BOM"
              state={utf8Bom ? "On" : "Off"}
              checked={utf8Bom}
              onChange={setUtf8Bom}
              info={
                <SetupInfoPopover
                  title="UTF-8 BOM"
                  detail="Leads the file with a UTF-8 byte-order mark so Excel on Windows keeps the degree and minute signs (29°07.600′N) instead of mangling them. Switch it off for a tool that expects a plain UTF-8 file."
                />
              }
            />
          </ToggleList>
        )}
        <p className="ui-hint">
          {waypoints.length === 0
            ? "There are no waypoints to write."
            : `${waypoints.length} waypoint(s) will be written — the save dialog chooses where.`}
        </p>
        {failure ? (
          <Toast variant="danger" title={failure.title} onDismiss={() => setFailure(null)}>
            {failure.reason}
          </Toast>
        ) : null}
        {exported ? (
          <Toast variant="success" title="Route exported">
            <span className="ui-mono">{exported.path}</span> — {exported.rows} waypoint(s),{" "}
            {exported.bytes} byte(s).
          </Toast>
        ) : null}
        {exported && isKml && googleEarthPath ? (
          <div className="ui-cluster">
            <Button
              variant="secondary"
              size="sm"
              aria-disabled={launching ? "true" : undefined}
              title={`Open ${exported.path} in Google Earth`}
              onClick={() => {
                if (!launching) void onOpenInGoogleEarth();
              }}
            >
              {launching ? "Opening…" : "Open in Google Earth"}
            </Button>
            <span className="ui-hint ui-fill">
              Google Earth: <span className="ui-mono">{googleEarthPath}</span>
            </span>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export default RouteExportModal;

