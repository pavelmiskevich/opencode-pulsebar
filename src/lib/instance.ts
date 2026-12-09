/**
 * Hot-reload guard. The host can set the plugin up again without restarting
 * the process; if the previous instance kept its slot and timers, the footer
 * would grow a second line. A registry on `globalThis` outlives the module,
 * so a new claim retires the previous instance synchronously — before the new
 * slot exists — and the bar is never duplicated.
 *
 * The version key scopes the entry: when the plugin's instance shape changes
 * (see STATE_VERSION in tui.tsx), an entry from an older version is replaced
 * outright instead of being continued.
 */
export type InstanceToken = { version: string; generation: number }

export type InstanceStore = Record<string, { token: InstanceToken; retire?: () => void } | undefined>

/** Retire the previous instance (if any), then claim the key for this one. */
export function claimInstance(
  store: InstanceStore,
  key: string,
  version: string,
  retire?: () => void,
): InstanceToken {
  const previous = store[key]
  previous?.retire?.()
  const same = previous && previous.token.version === version
  const token: InstanceToken = { version, generation: same ? previous!.token.generation + 1 : 1 }
  store[key] = { token, retire }
  return token
}

/** Give up the claim — but only if the entry still belongs to `token`. */
export function releaseInstance(store: InstanceStore, key: string, token: InstanceToken): void {
  if (store[key]?.token === token) delete store[key]
}
