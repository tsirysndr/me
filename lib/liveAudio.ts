export const MIN_DB = -24;
export const MAX_DB = 0;
export const STEP_DB = 3;

export function clampVolumeDb(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return MIN_DB;
  return Math.max(
    MIN_DB,
    Math.min(MAX_DB, Math.round(value / STEP_DB) * STEP_DB),
  );
}

export const PI_DEVICE = "orange pi zero 3w";
export const DJ_DEVICE = "rocksky dj";

// The Pi's HLS stream carries whatever the Pi plays: its own queue, or the
// DJ mix while a Rocksky DJ set drives its engine. So both names stream.
export function canStreamFromDevice(name?: string | null): boolean {
  return isPreferredDevice(name);
}

/** Devices whose playback the page shows: the Pi's player and the Rocksky DJ console. */
export function isPreferredDevice(name?: string | null): boolean {
  const n = name?.trim().toLowerCase();
  return n === PI_DEVICE || n === DJ_DEVICE;
}

export function isDjDevice(name?: string | null): boolean {
  return name?.trim().toLowerCase() === DJ_DEVICE;
}

// The minimum is the muted floor of the control, not an audible -24 dB gain.
export function volumeDbToGain(decibels: number): number {
  if (!Number.isFinite(decibels) || decibels <= MIN_DB) return 0;
  return 10 ** (Math.min(MAX_DB, decibels) / 20);
}
