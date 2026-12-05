/**
 * Token-speed estimation. Intentionally a pure pair of functions: sampling
 * converts streamed characters into an instant rate, smoothing turns a series
 * of samples into the displayed value. Calibrating chars-per-token against
 * exact step usage is tracked in the issue "Calibrate token speed against
 * usage stats".
 */

/** Rough conversion used until samples are calibrated against usage stats. */
export const CHARS_PER_TOKEN = 4

/** Instant tokens/second from `chars` streamed over the last window. */
export function sampleRate(chars: number, windowSeconds: number): number {
  return chars / Math.max(0.25, windowSeconds) / CHARS_PER_TOKEN
}

/**
 * Exponential smoothing. While the session is active (or new characters
 * arrived) the sample pulls the value at 40%; once idle, the value fades out
 * by half each tick instead of snapping to zero — the bar dims, it does not
 * blink.
 */
export function smoothRate(prev: number, instant: number, active: boolean): number {
  if (active || instant > 0) return prev * 0.6 + instant * 0.4
  return prev * 0.5
}

/** A value below this is considered faded out and rendered dimmed. */
export const LIVE_EPSILON = 0.05
