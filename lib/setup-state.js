/**
 * "Not configured yet": a fresh install is not an error.
 *
 * Two cases (onboarding direction A):
 * - `no-backend`: `backend: auto` found nothing (no API key, no server
 *   address, no oss.json, no local store) and fell back to the Platform
 *   (`backendSource: 'auto-default'`);
 * - `no-embedder`: the local backend has no embedder configured
 *   (`CONFIG_MISSING`). A configured embedder that fails is "configured but
 *   broken" and keeps the diagnosis path.
 *
 * While not configured, automatic recall, capture and hygiene do not run,
 * so nothing is recorded as a failure. The local backend's settings are
 * read live (oss.json changes apply without a restart); a REST backend
 * change restarts the plugin, which resolves the config again.
 */

/**
 * Whether these settings problems say "no embedder configured": the embedder
 * is CONFIG_MISSING and not also CONFIG_INVALID. An unsupported provider (say
 * `huggingface`) reports both; that is configured but broken, which keeps the
 * diagnosis path.
 * @param {Array<{ component?: string, code?: string }>} problems
 */
export function embedderMissing(problems) {
  const list = Array.isArray(problems) ? problems : []
  const embedder = list.filter((problem) => problem?.component === 'embedder')
  return embedder.some((problem) => problem?.code === 'CONFIG_MISSING') && !embedder.some((problem) => problem?.code === 'CONFIG_INVALID')
}

/**
 * Why memory is not configured yet, or null when it is.
 * @param {object} config Resolved config (lib/config.js).
 * @param {{ settings?: { problems?: Array<{ component?: string, code?: string }> }, keyFound?: boolean }} [options]
 *   `settings`: the local client's current settings (oss.json re-read);
 *   `keyFound`: a later credential lookup found the Platform key that the
 *   start-up lookup missed (timed out or failed).
 * @returns {'no-backend' | 'no-embedder' | null}
 */
export function unconfiguredReason(config, { settings, keyFound = false } = {}) {
  if (!config || typeof config !== 'object') return null
  if (config.backend === 'platform' && config.backendSource === 'auto-default' && !config.apiKey && !keyFound) return 'no-backend'
  if (config.backend === 'oss') {
    const problems = Array.isArray(settings?.problems) ? settings.problems : config.native?.problems ?? []
    if (embedderMissing(problems)) return 'no-embedder'
  }
  return null
}

/**
 * A live check of `unconfiguredReason`, read on every call. `onConfigured`
 * runs once, the first time a check finds it configured after one found it
 * not (the local backend got an embedder, or the Platform key turned up):
 * memory starts on its own.
 *
 * `lookupKey` (REST backends whose key lives in DSH credentials): while the
 * state is `no-backend`, a check starts one lookup in the background and
 * answers at once; it never waits for it. One lookup runs at a time, and a
 * miss is not a failure. A hit counts as configured from the next check on.
 * @param {{ config: () => object, settings?: () => object, lookupKey?: () => Promise<unknown>, onConfigured?: () => void }} options
 * @returns {() => ('no-backend' | 'no-embedder' | null)}
 */
/** After a miss, the background key lookup waits this long before trying again. */
export const KEY_RETRY_MS = 30_000

export function createSetupGate({ config, settings, lookupKey, onConfigured, now = Date.now } = {}) {
  let wasUnconfigured = false
  let announced = false
  let keyFound = false
  let lookup = null
  let missedAt = -Infinity
  const lookForKey = () => {
    if (!lookupKey || keyFound || lookup) return
    if (now() - missedAt < KEY_RETRY_MS) return
    lookup = Promise.resolve()
      .then(() => lookupKey())
      .then(
        (value) => {
          if (value) keyFound = true
          else missedAt = now()
        },
        () => {
          missedAt = now()
        },
      )
      .finally(() => {
        lookup = null
      })
  }
  return () => {
    let current
    try {
      current = settings?.()
    } catch {
      current = undefined
    }
    const reason = unconfiguredReason(config?.(), { settings: current, keyFound })
    if (reason === 'no-backend') lookForKey()
    if (reason) {
      wasUnconfigured = true
    } else if (wasUnconfigured && !announced) {
      announced = true
      try {
        onConfigured?.()
      } catch {
        // never throws to the caller
      }
    }
    return reason
  }
}
