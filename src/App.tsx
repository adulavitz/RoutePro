import { useEffect, useMemo, useRef, useState } from "react";
import { AppStatusBar } from "./components/AppStatusBar";
import { ChartView } from "./components/ChartView";
import { ErrorBoundary } from "./components/ErrorBoundary";
import type { SettingsTab } from "./components/settings";
import { ToastRegion, useToasts } from "./components/ui";
import { AppContextMenu } from "./contextMenu";
import {
  DEFAULT_CHART_DISPLAY,
  themeForScheme,
  withScheme,
  type ChartDisplay,
} from "./chartPalette";
import { openDocsWindow } from "./docsWindow";
import { overlayVisibilityFromSettings, type ChartOverlayId } from "./chartOverlays";
import { isTauriRuntime, safeInvoke, safeListen } from "./ipc";
import { stylePresetFromSettings, stylePresetSettingsPatch, type ChartPreset } from "./chartPreset";
import { StatusProvider, statusMessage, useStatusActions } from "./status";
import { applyTheme, loadTheme } from "./theme";
import { VrmEblProvider } from "./vrmEblProvider";
import { RouteProvider } from "./routeProvider";
import { VoyageProvider } from "./voyageProvider";
import { VesselProvider } from "./vessel";
import { DEFAULT_SETTINGS, type AppSettings, type DepthUnit, type DistanceUnit, type SpeedUnit, type Theme, type UnitPlaceholderSettings } from "./types";

/** Event Rust broadcasts after a successful save (see src-tauri/src/lib.rs). */
const SETTINGS_EVENT = "settings:changed";

/** Debounce for the brightness slider: one persisted record per settled value, not per step. */
const DISPLAY_PERSIST_DELAY_MS = 200;

/**
 * Dashboard window body.
 *
 * The chrome is the full-bleed chart surface plus the status bar — there is no top header bar:
 * the slide-out `SetupDrawer` carries the workspace actions (Settings, Documentation, Support,
 * About) and the chart's own display/archive controls.
 *
 * **One display control.** `chart_scheme` + `chart_brightness` are persisted in `AppSettings`
 * (Rust owns `settings.json`, Rule 1) and the UI theme is derived from the scheme
 * (`themeForScheme`: Day → light, Dusk/Night → dark), so chart palette, application chrome, the
 * Settings window and the native window frame follow one preference.  A `settings:changed`
 * broadcast keeps this window in step with a scheme change made in the Settings window.
 *
 * Rule 7: the workspace is the Tile Manager chart surface (`ChartView`, composed from the
 * Watermelon UI set), and `src/App.css` supplies layout classes only.  Notices are the status
 * bar's flags / message and the transient `ToastRegion`.
 */
function Dashboard() {
  const { postIdle, postMessage } = useStatusActions();
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [theme, setTheme] = useState<Theme>(loadTheme());
  const [display, setDisplay] = useState<ChartDisplay>(DEFAULT_CHART_DISPLAY);
  /**
   * The S-52 mariner preset, derived from the persisted settings record (display category, depth
   * shading, contour thresholds, sounding unit and rounding, and the mariner display toggles).  A
   * memo, so `ChartView` sees the same object identity until one of the preset fields actually
   * moves — the style effect keys on it.
   */
  const stylePreset = useMemo<ChartPreset>(
    () =>
      stylePresetFromSettings({
        display_category: settings.display_category,
        depth_shades: settings.depth_shades,
        shallow_contour: settings.shallow_contour,
        safety_contour: settings.safety_contour,
        deep_contour: settings.deep_contour,
        units_depth: settings.units_depth,
        round_soundings: settings.round_soundings,
        show_pipelines: settings.show_pipelines,
        show_cables: settings.show_cables,
        show_full_sector_lines: settings.show_full_sector_lines,
        text_names: settings.text_names,
        show_light_descriptions: settings.show_light_descriptions,
        text_other: settings.text_other,
        show_overscale: settings.show_overscale,
        highlight_safety_fairways: settings.highlight_safety_fairways,
        allow_base_utilities: settings.allow_base_utilities,
        show_maritime_boundaries: settings.show_maritime_boundaries,
        show_restricted_areas: settings.show_restricted_areas,
        show_cautionary_notes: settings.show_cautionary_notes,
        show_seabed_features: settings.show_seabed_features,
        show_data_accuracy_notes: settings.show_data_accuracy_notes,
        text_important: settings.text_important,
        boundary_style: settings.boundary_style,
        point_symbol_style: settings.point_symbol_style,
      }),
    [
      settings.display_category,
      settings.depth_shades,
      settings.shallow_contour,
      settings.safety_contour,
      settings.deep_contour,
      settings.units_depth,
      settings.round_soundings,
      settings.show_pipelines,
      settings.show_cables,
      settings.show_full_sector_lines,
      settings.text_names,
      settings.show_light_descriptions,
      settings.text_other,
      settings.show_overscale,
      settings.highlight_safety_fairways,
      settings.allow_base_utilities,
      settings.show_maritime_boundaries,
      settings.show_restricted_areas,
      settings.show_cautionary_notes,
      settings.show_seabed_features,
      settings.show_data_accuracy_notes,
      settings.text_important,
      settings.boundary_style,
      settings.point_symbol_style,
    ],
  );
  const [error, setError] = useState<string | null>(null);
  // Resolved once: without the Tauri bridge this dashboard loads DEFAULT_SETTINGS and banners
  // it, so it stays usable instead of throwing on every command it issues.
  const [offlinePreview] = useState(() => !isTauriRuntime());
  // Transient acknowledgements (the corner Toast region).
  const { toasts, push, dismiss } = useToasts();
  // Latest settings for callbacks that outlive a render.
  const settingsRef = useRef(settings);
  const displayRef = useRef(display);
  /** True while a local display change has not yet been answered by the backend. */
  const displayDirtyRef = useRef(false);
  const persistTimerRef = useRef<number | null>(null);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    displayRef.current = display;
  }, [display]);

  /**
   * Adopts the persisted chart display into local state.  A broadcast that arrives while a local
   * change is still being persisted is skipped — the store would otherwise snap the slider back
   * to the previous value mid-drag.
   */
  function adoptChartDisplay(record: AppSettings, force: boolean): void {
    if (!force && (displayDirtyRef.current || persistTimerRef.current !== null)) return;
    const next: ChartDisplay = {
      scheme: record.chart_scheme,
      brightness: record.chart_brightness,
    };
    displayRef.current = next;
    setDisplay(next);
  }

  // Publish the bar's environment flags.  `postIdle` merges only while the centre is idle, so a
  // transient step posted by another surface is never overwritten mid-way; a settings failure is a
  // fault and posts unconditionally.  Online there is no centre message at all — the strip's steady
  // content is the chart telemetry `ChartView` posts.
  useEffect(() => {
    if (error) {
      postMessage(statusMessage("error", error));
      return;
    }
    postIdle({
      center: offlinePreview
        ? statusMessage("warning", "Offline preview — the Tauri backend is not connected.")
        : null,
      left: offlinePreview ? [{ id: "offline", label: "No backend", variant: "warning" }] : [],
    });
  }, [error, offlinePreview, postIdle, postMessage]);

  // Initial load plus the cross-window consistency channel.
  useEffect(() => {
    void safeInvoke<AppSettings>("get_settings", {}, DEFAULT_SETTINGS, (message) =>
      setError(`Settings unavailable: ${message}`),
    ).then((loaded) => {
      setSettings(loaded);
      settingsRef.current = loaded;
      setTheme(loaded.theme);
      adoptChartDisplay(loaded, true);
    });

    let disposed = false;
    let unlisten: (() => void) | undefined;
    void safeListen<AppSettings>(SETTINGS_EVENT, (event) => {
      setSettings(event.payload);
      settingsRef.current = event.payload;
      setTheme(event.payload.theme);
      adoptChartDisplay(event.payload, false);
    }).then((off) => {
      if (disposed) off();
      else unlisten = off;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
    // Mount-only: the helpers read refs, so re-subscribing on every render would only churn listeners.
  }, []);

  // A pending display write is released on unmount so a stale timer cannot fire after teardown.
  useEffect(() => {
    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, []);

  /**
   * Persists a dashboard-originated change.  `apply_settings` takes the whole record and the i64
   * `updated_epoch_secs` stamp lives in Rust (Rule 3), so the patch is merged onto the latest
   * known settings and the authoritative reply is adopted.
   */
  async function saveSettings(
    patch: Partial<AppSettings>,
    savedMessage?: string,
  ): Promise<void> {
    const merged: AppSettings = { ...settingsRef.current, ...patch };
    let failure: string | null = null;
    const saved = await safeInvoke<AppSettings>(
      "apply_settings",
      { settings: merged },
      merged,
      (message) => {
        failure = message;
        setError(`Settings could not be saved: ${message}`);
      },
    );
    setSettings(saved);
    settingsRef.current = saved;
    setTheme(saved.theme);
    if (failure === null) {
      setError(null);
      // Confirmed, persisted change gets a transient acknowledgement.  The offline preview has
      // nothing to confirm (nothing was written), so it stays silent there — the status bar
      // already explains why.
      if (!offlinePreview) {
        const brightness =
          saved.chart_brightness < 1 ? ` · ${Math.round(saved.chart_brightness * 100)}%` : "";
        push({
          variant: "success",
          title: "Display saved",
          message: savedMessage ?? `Chart ${saved.chart_scheme}${brightness}.`,
        });
      }
    }
  }

  /**
   * Persists a chart-display preset change (display category, depth shading, contour thresholds).
   * Not debounced — every control is a discrete choice, so one change is one write; the reply is
   * authoritative (Rust clamps the thresholds and repairs the shallow ≤ safety ≤ deep order, and
   * `stylePreset` is re-derived from the saved record).
   */
  function changeStylePreset(next: ChartPreset): void {
    const { shallow, safety, deep } = next.contours;
    // One patch list owns every preset field (`stylePresetSettingsPatch`), so a new toggle can
    // never be dropped from the write path.
    void saveSettings(
      stylePresetSettingsPatch(next),
      `${next.category.replace("display_", "")} · ${next.shades} shades · ${shallow}/${safety}/${deep} m contours.`,
    );
  }

  /** Persists the sounding unit from the Units section (`m` | `ft`). */
  function changeDepthUnit(next: DepthUnit): void {
    if (next === settingsRef.current.units_depth) return;
    void saveSettings({ units_depth: next }, `Soundings in ${next}.`);
  }

  /** Persists the distance unit from the Units section (`nm` | `km`). */
  function changeDistanceUnit(next: DistanceUnit): void {
    if (next === settingsRef.current.units_distance) return;
    void saveSettings({ units_distance: next }, `Distance in ${next}.`);
  }

  /** Persists the speed unit from the Units section (`kt` | `kmh`). */
  function changeSpeedUnit(next: SpeedUnit): void {
    if (next === settingsRef.current.units_speed) return;
    void saveSettings({ units_speed: next }, `Speed in ${next}.`);
  }

  /** Persists the whole-unit sounding rounding from the Units section. */
  function changeRoundSoundings(next: boolean): void {
    if (next === settingsRef.current.round_soundings) return;
    void saveSettings(
      { round_soundings: next },
      `Soundings ${next ? "rounded to whole units" : "at chart precision"}.`,
    );
  }

  /**
   * Persists one of the eleven "Saved for future readouts" preferences (`units_height`,
   * `position_format`, …).  One writer for the drawer's reserved controls: a one-key patch, a
   * no-op when the value is already saved, and an acknowledgement that says no readout consumes
   * it yet — the controls are interactive, but honest about having no reader.
   */
  function changeReservedUnit(patch: Partial<UnitPlaceholderSettings>): void {
    const entry = Object.entries(patch)[0];
    if (!entry) return;
    const [key, value] = entry as [keyof UnitPlaceholderSettings, string];
    if (settingsRef.current[key] === value) return;
    void saveSettings(patch, "Saved — no readout consumes this preference yet.");
  }

  /** Persists the catalog staleness threshold from the drawer's Charts section (0 turns it off). */
  function changeCatalogStaleAfterDays(next: number): void {
    if (!Number.isFinite(next) || next < 0) return;
    if (next === settingsRef.current.chart_stale_after_days) return;
    void saveSettings(
      { chart_stale_after_days: Math.trunc(next) },
      next === 0
        ? "Catalog staleness flag off."
        : `Catalog entries flag stale after ${Math.trunc(next)} day(s).`,
    );
  }

  /** Persists the automatic post-download conversion switch (drawer → Charts). */
  function changeAutoConvert(next: boolean): void {
    if (next === settingsRef.current.chart_conversion_auto) return;
    void saveSettings(
      { chart_conversion_auto: next },
      next
        ? "Downloaded bundles convert automatically after the download."
        : "Downloaded bundles wait for a manual conversion run.",
    );
  }

  /** Persists the bottom-right zoom-buttons visibility (drawer → Display). */
  function changeZoomControls(next: boolean): void {
    if (next === settingsRef.current.chart_zoom_controls) return;
    void saveSettings(
      { chart_zoom_controls: next },
      next ? "Chart zoom buttons shown." : "Chart zoom buttons hidden — wheel and keyboard stay.",
    );
  }

  /**
   * Persists one specialty overlay's visibility switch (`show_boem_blocks` / `show_usace_survey`).
   * The switch is a preference: an installed overlay of that kind draws while it is on, and the
   * acknowledgement says so rather than claiming the archive is already there.
   */
  function changeOverlayVisibility(id: ChartOverlayId, next: boolean): void {
    if (id === "boem_blocks") {
      if (next === settingsRef.current.show_boem_blocks) return;
      void saveSettings(
        { show_boem_blocks: next },
        `BOEM lease blocks ${next ? "shown" : "hidden"} — applies whenever a boem-blocks archive is installed.`,
      );
      return;
    }
    if (next === settingsRef.current.show_usace_survey) return;
    void saveSettings(
      { show_usace_survey: next },
      `USACE survey sheets ${next ? "shown" : "hidden"} — applies whenever a usace-survey archive is installed.`,
    );
  }

  /**
   * Persists the click-to-inspect opt-in (`overlay_inspect`, off by default): with it off a click
   * returns only the chart's own rows; with it on an installed overlay's features join them, after
   * the chart rows.  The acknowledgement says which.
   */
  function changeOverlayInspect(next: boolean): void {
    if (next === settingsRef.current.overlay_inspect) return;
    void saveSettings(
      { overlay_inspect: next },
      next
        ? "Overlay inspection on — a click now also returns installed overlay features, after the chart rows."
        : "Overlay inspection off — a click returns the chart's own features only.",
    );
  }

  /**
   * Persists a tide / current station switch (the Tides & Currents stubs).  No feed is wired, so
   * the acknowledgement says so rather than implying the chart changed.
   */
  function changeTideStations(next: boolean): void {
    if (next === settingsRef.current.show_tide_stations) return;
    void saveSettings(
      { show_tide_stations: next },
      `Tide stations ${next ? "on" : "off"} — no tide feed is wired, so the chart is unchanged.`,
    );
  }

  /** Persists the current-station switch — the current-feed sibling of `changeTideStations`. */
  function changeCurrentStations(next: boolean): void {
    if (next === settingsRef.current.show_current_stations) return;
    void saveSettings(
      { show_current_stations: next },
      `Current stations ${next ? "on" : "off"} — no current feed is wired, so the chart is unchanged.`,
    );
  }

  /**
   * Applies a chart display change immediately (the chart repaint is paint-only) and persists it
   * once the value settles — the brightness slider fires per step, so a per-step write would be a
   * queue of identical-file writes and a reply race.
   */
  function changeDisplay(next: ChartDisplay): void {
    const clamped = withScheme(next.scheme, next.brightness);
    displayRef.current = clamped;
    setDisplay(clamped);
    // Flip the UI chrome in the same frame as the chart repaint: the mapping mirrors Rust's
    // `theme_for_scheme`, so the optimistic theme and the persisted record agree.
    setTheme(themeForScheme(clamped.scheme));
    displayDirtyRef.current = true;
    if (persistTimerRef.current !== null) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      const pending = displayRef.current;
      void saveSettings({
        chart_scheme: pending.scheme,
        chart_brightness: pending.brightness,
      }).finally(() => {
        displayDirtyRef.current = false;
        // Adopt the authoritative record: Rust may have clamped (Night → Full).
        const saved = settingsRef.current;
        const authoritative: ChartDisplay = {
          scheme: saved.chart_scheme,
          brightness: saved.chart_brightness,
        };
        displayRef.current = authoritative;
        setDisplay(authoritative);
      });
    }, DISPLAY_PERSIST_DELAY_MS);
  }

  /**
   * Opens — or re-focuses — the standalone Settings window.
   *
   * Settings is a genuine independent OS window created by Rust
   * (`src-tauri/src/settings_window.rs`), so the dashboard only requests it; there is no in-DOM
   * dialog left to host, and a second click brings the existing window forward — re-targeted to
   * the requested section — instead of spawning a duplicate.
   */
  function openSettings(tab: SettingsTab = "appearance"): void {
    void safeInvoke("open_settings_window", { tab }, null, (message) => {
      push({
        variant: "danger",
        title: "Settings window",
        message,
        durationMs: 0,
      });
    });
  }

  /**
   * Opens the embedded documentation window.
   *
   * Rust creates the window and the site it shows is compiled into this binary, so
   * there is nothing to fetch and no server to wait for — but the request can still
   * fail (a denied capability, a missing bundle in a hand-rolled dev loop), and a
   * button that silently does nothing is worse than one that says why.  A failure is
   * therefore acknowledged in the corner region and **stays** there.
   */
  function openDocs(): void {
    void openDocsWindow("user-help").then((attempt) => {
      if (!attempt.ok) {
        push({
          variant: "danger",
          title: "Documentation",
          message: attempt.reason ?? "The documentation window could not be opened.",
          durationMs: 0,
        });
      }
    });
  }

  return (
    <ErrorBoundary label="Dashboard">
      <VrmEblProvider maxCount={settings.vrm_ebl_max_count}>
        {/* The vessel record is read once here, at the root, so every surface can name the vessel —
            the Route Report header reads it through `useVessel()`, which only resolves inside this
            provider. */}
        <VesselProvider>
        <RouteProvider>
        {/* RouteProvider must stay OUTER: VoyageProvider calls useRoute() to sync the active route
            to the selected voyage through the dirty-draft guard. */}
        <VoyageProvider>
        <AppContextMenu
          onEditFailed={(reason) =>
            push({ variant: "warning", title: "Edit refused", message: reason, durationMs: 0 })
          }
        >
          <div className="app">
        <main className="workspace">
          {/* The Tile Manager sandbox surface: the offline chart over the active PMTiles archive.
              The display state is persisted from here, so the chart palette, the UI theme and the
              Settings window follow one preference. */}
          <ChartView
            display={display}
            onDisplayChange={changeDisplay}
            catalogStaleAfterDays={settings.chart_stale_after_days}
            autoConvert={settings.chart_conversion_auto}
            zoomControls={settings.chart_zoom_controls}
            units={{
              distance: settings.units_distance,
              depth: settings.units_depth,
              speed: settings.units_speed,
              roundSoundings: settings.round_soundings,
              // The section types this as the ten-field `Pick`; the record is handed over whole
              // (the AlertsPane precedent), so a new placeholder needs no edit here.
              reserved: settings,
              onDistanceChange: changeDistanceUnit,
              onDepthChange: changeDepthUnit,
              onSpeedChange: changeSpeedUnit,
              onRoundSoundingsChange: changeRoundSoundings,
              onReservedChange: changeReservedUnit,
            }}
            tides={{
              showTideStations: settings.show_tide_stations,
              showCurrentStations: settings.show_current_stations,
              source: settings.tide_current_source,
              onShowTideStationsChange: changeTideStations,
              onShowCurrentStationsChange: changeCurrentStations,
            }}
            overlays={{
              visibility: overlayVisibilityFromSettings(settings),
              onVisibilityChange: changeOverlayVisibility,
              inspect: settings.overlay_inspect,
              onInspectChange: changeOverlayInspect,
            }}
            stylePreset={stylePreset}
            onStylePresetChange={changeStylePreset}
            onOpenSettings={openSettings}
            onOpenDocs={openDocs}
            onZoomControlsChange={changeZoomControls}
            onCatalogStaleAfterDaysChange={changeCatalogStaleAfterDays}
            onAutoConvertChange={changeAutoConvert}
          />
        </main>

        {/* The persistent footer: environment/chart warning flags, the transient status message and
            the chart telemetry strip. */}
        <AppStatusBar />

        {/* Transient acknowledgements only — persistent notices are the bar's own flags/message. */}
        <ToastRegion toasts={toasts} onDismiss={dismiss} />
        </div>
        </AppContextMenu>
        </VoyageProvider>
        </RouteProvider>
        </VesselProvider>
      </VrmEblProvider>
    </ErrorBoundary>
  );
}

/**
 * Mounts the status provider once, unconditionally, and renders the dashboard inside it.
 *
 * The provider is the only reason this wrapper exists: `useStatusActions` throws rather than
 * degrading into a bar that never updates, so the tree has exactly one owner of that state.
 */
export function App() {
  return (
    <StatusProvider>
      <Dashboard />
    </StatusProvider>
  );
}

export default App;

