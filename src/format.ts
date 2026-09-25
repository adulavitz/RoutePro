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
