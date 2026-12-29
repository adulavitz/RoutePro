/**
 * Display helpers shared by the dashboard and the Settings window.
 * Every timestamp entering here is i64 Unix epoch seconds (Rule 3).
 */

/** "Sep 15, 02:31" — compact label used across the dashboard. */
export function formatEpochSecs(epochSecs: number): string {
  if (!epochSecs) return "—";
  try {
    return new Date(epochSecs * 1000).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

/** "Sep 15, 2026 02:31:44" — full stamp for footers and diagnostics. */
export function formatFullEpochSecs(epochSecs: number): string {
  if (!epochSecs) return "—";
  try {
    return new Date(epochSecs * 1000).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "—";
  }
}

/** "5m ago" / "3h ago" — coarse recency label. */
export function relativeTime(epochSecs: number): string {
  if (!epochSecs) return "—";
  const diffSecs = Math.floor(Date.now() / 1000) - epochSecs;
  if (diffSecs < 60) return "just now";
  if (diffSecs < 3_600) return `${Math.floor(diffSecs / 60)}m ago`;
  if (diffSecs < 86_400) return `${Math.floor(diffSecs / 3_600)}h ago`;
  return `${Math.floor(diffSecs / 86_400)}d ago`;
}

/** Raw epoch seconds — rendered as a monospace suffix in diagnostics. */
export function formatEpochRaw(epochSecs: number): string {
  return epochSecs ? `${epochSecs}` : "—";
}

/**
 * "48 kB" / "1.4 MB" — coarse byte size, for log and diagnostic metadata.
 *
 * Binary steps (1024) with decimal-looking labels, which is how file sizes are quoted in this
 * product's vocabulary.  Sub-10 values keep one decimal so "1.4 MB" does not read as "1 MB".
 */
export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return "0 B";
  const units = ["B", "kB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 ? `${value}` : value < 10 ? value.toFixed(1) : `${Math.round(value)}`;
  return `${rounded} ${units[unit]}`;
}

/**
 * The entries of a list-typed text field — comma, semicolon or newline separated, trimmed, blanks
 * dropped.
 *
 * One parser for one field type: a draft in a form and a stored value that is read back must agree
 * on what counts as an entry, so neither keeps its own copy of this regex.
 */
export function splitList(value: string): string[] {
  return value
    .split(/[\n,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/**
 * "2026-03-15" — a **calendar date** from i64 epoch seconds at UTC midnight.
 *
 * Deliberately distinct from `formatEpochSecs`, which renders a clock time: a revision date is a
 * date, and rendering it in the viewer's local timezone could shift it by a day.  Rule 3 stores
 * these at UTC midnight, so the UTC calendar day is the one that was recorded.  Absent (or a
 * non-date) renders an em dash — never a fabricated epoch.
 */
export function formatEpochDate(epochSecs: number | null): string {
  if (!epochSecs) return "—";
  const date = new Date(epochSecs * 1000);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toISOString().slice(0, 10);
}

/**
 * `27 December 2026` — the long local date the route cards print under "Last edited".  The
 * day-month-year order is fixed (`en-GB`) so the card reads the same on every machine.
 */
export function formatEpochDateLong(epochSecs: number): string {
  if (!epochSecs) return "—";
  const date = new Date(epochSecs * 1000);
  if (Number.isNaN(date.getTime())) return "—";
  try {
    return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  } catch {
    return "—";
  }
}

/**
 * A `<input type="date">` value (`YYYY-MM-DD`) as i64 epoch seconds at UTC midnight, or `null`.
 *
 * The inverse of `formatEpochDate`, and the ONLY place a date string becomes a timestamp: Rule 3
 * says a date string never crosses IPC, so a form has to convert before it submits.
 *
 * Parsed by hand through `Date.UTC` rather than through `new Date(value)`: the string form is
 * implementation-defined for anything but a full ISO timestamp, and a date that parsed differently
 * in a second webview would be a validity window that moved by a day.  An empty or malformed field
 * is `null` — an OPEN end, which Rust accepts — never `NaN` and never a fabricated midnight.
 */
export function epochSecsFromDateInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, year, month, day] = match;
  const millis = Date.UTC(Number(year), Number(month) - 1, Number(day));
  if (Number.isNaN(millis)) return null;
  return Math.floor(millis / 1000);
}

/**
 * `YYYY-MM-DD HH:MM` (UTC) for an epoch, or `""` for the zero sentinel — the edit form of an
 * ETD/ETA.  Paired with `epochSecsFromUtcDateTimeInput`, so the typed text and the stored epoch
 * cannot disagree about the zone (the sheet says UTC, and this is UTC).
 */
export function formatUtcDateTimeInput(epochSecs: number): string {
  if (!epochSecs) return "";
  const date = new Date(epochSecs * 1000);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 16).replace("T", " ");
}

/**
 * The inverse of `formatUtcDateTimeInput`: `YYYY-MM-DD HH:MM` (or the `T` form) as i64 epoch
 * seconds UTC.  An empty or malformed value is `null` (never a fabricated instant).
 */
export function epochSecsFromUtcDateTimeInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const millis = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );
  return Number.isNaN(millis) ? null : Math.floor(millis / 1000);
}

/**
 * An ETA in seconds as a short operator label, or the honest "estimating…" when Rust has not yet
 * measured enough samples (`null`).  Never rounds a missing value into "0s".
 */
export function formatEtaSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "estimating…";
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  if (minutes < 60) return `${minutes}m ${rest}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

