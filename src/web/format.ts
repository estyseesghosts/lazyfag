/** Plain-text formatting shared by the dashboard cells and the event stream. */

const BINARY_UNITS: readonly string[] = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
const BINARY_BASE = 1024;
const MILLIS_PER_DAY = 86_400_000;

/** Bytes in binary units, one decimal under 10 of a unit and whole numbers above. */
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= BINARY_BASE && unit < BINARY_UNITS.length - 1) {
    value /= BINARY_BASE;
    unit += 1;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${BINARY_UNITS[unit] ?? 'B'}`;
}

/** Age of an epoch-seconds timestamp, in whole days and months, relative to now. */
export function formatAge(unixSeconds: number, nowMs: number): string {
  const days = Math.floor((nowMs - unixSeconds * 1000) / MILLIS_PER_DAY);
  if (days <= 0) {
    return 'today';
  }
  if (days === 1) {
    return 'yesterday';
  }
  if (days < 60) {
    return `${days} days ago`;
  }
  if (days < 730) {
    return `${Math.floor(days / 30)} months ago`;
  }
  return `${Math.floor(days / 365)} years ago`;
}

/** Time since an epoch-milliseconds moment, in minutes and hours within a day, for the scan line. */
export function formatSince(timeMs: number, nowMs: number): string {
  const minutes = Math.floor((nowMs - timeMs) / 60_000);
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} h ago`;
  }
  return formatAge(Math.floor(timeMs / 1000), nowMs);
}
