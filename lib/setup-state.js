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
 * Why memory is not configured yet, or null when it is.
 * @param {object} config Resolved config (lib/config.js).
 * @param {{ settings?: { problems?: Array<{ component?: string, code?: string }> } }} [options]
 *   `settings`: the local client's current settings (oss.json re-read).
 * @returns {'no-backend' | 'no-embedder' | null}
 */
export function unconfiguredReason(config, { settings } = {}) {
  if (!config || typeof config !== 'object') return null
  if (config.backend === 'platform' && config.backendSource === 'auto-default' && !config.apiKey) return 'no-backend'
  if (config.backend === 'oss') {
    const problems = Array.isArray(settings?.problems) ? settings.problems : config.native?.problems ?? []
    if (problems.some((problem) => problem?.component === 'embedder' && problem?.code === 'CONFIG_MISSING')) return 'no-embedder'
  }
  return null
}

/**
 * A live check of `unconfiguredReason`, read on every call. `onConfigured`
 * runs once, the first time a check finds it configured after one found it
 * not (the local backend got an embedder): memory starts on its own.
 * @param {{ config: () => object, settings?: () => object, onConfigured?: () => void }} options
 * @returns {() => ('no-backend' | 'no-embedder' | null)}
 */
export function createSetupGate({ config, settings, onConfigured } = {}) {
  let wasUnconfigured = false
  let announced = false
  return () => {
    let current
    try {
      current = settings?.()
    } catch {
      current = undefined
    }
    const reason = unconfiguredReason(config?.(), { settings: current })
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
