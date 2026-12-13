/**
 * DSH-Slate's decision model, read live from Slate's own settings.
 *
 * How Slate keeps it (DSH-Slate `plugin/src/settings.js`, `src/learn/llm.js`):
 * the plugin's `config` in the profile's `cordis.patch.yml`, under the entry
 * whose id is `dsh-slate`:
 *   learnModelMode        auto | default | custom
 *   learnDecisionBaseUrl  an OpenAI-compatible endpoint (custom)
 *   learnDecisionModel    its model id (custom)
 *   learnDecisionApiKey   an environment variable name (`NAME` or `$NAME`)
 *                         OR the key itself, as plain text. Slate decides at
 *                         call time (`resolveDecisionApiKey`): a value shaped
 *                         like an upper-case variable name is looked up in the
 *                         environment, anything else is the key.
 * Slate's `auto` and `default` modes use models DSH has registered, which
 * Mem0 already finds with the same recognition rules; only a custom
 * endpoint is Slate's own.
 *
 * What Mem0 does with it:
 *   - `readSlateDecision` describes the setting WITHOUT the key (address,
 *     model, and whether the key is a variable name or inline), for the
 *     settings page and for choosing a model.
 *   - Mem0's own settings record only that the Slate model is wanted
 *     (`kindModelSelection = 'slate-decision'`). The key is never copied:
 *     `resolveSlateDecision` reads it again from Slate's settings for each
 *     call, together with the address and model it belongs to, and the
 *     classifier sends it only when they are still the ones it was made for. It is not in any
 *     description, log line or error message.
 *   - Slate gone, switched off or no longer set to an endpoint: the
 *     description says so (`state`), and the caller falls back to Auto.
 */
import fs from 'node:fs'
import path from 'node:path'
import { PATCH_FILE, mem0EntryOf, parseYaml } from './patch-backup.js'
import { lookupCredential } from './credentials.js'
import { SLATE_SELECTION as KIND_SLATE_SELECTION, sanitizeKindBaseUrl } from './kind-classifier.js'

export const SLATE_PLUGIN_ID = 'dsh-slate'
/** The `kindModelSelection` value meaning "Slate's decision model". */
export const SLATE_SELECTION = KIND_SLATE_SELECTION

const ENV_VAR_NAME_RE = /^\$?([A-Z][A-Z0-9_]{1,63})$/

/** Slate's own key reading: `{ token, kind: 'env' | 'inline' | 'none', envName? }` (copied from `resolveDecisionApiKey`). */
export function interpretSlateKey(rawKey, env = process.env) {
  const raw = typeof rawKey === 'string' ? rawKey.trim() : ''
  if (!raw) return { token: '', kind: 'none' }
  const match = raw.match(ENV_VAR_NAME_RE)
  if (match) {
    const envName = match[1]
    const fromEnv = typeof env?.[envName] === 'string' ? env[envName].trim() : ''
    if (fromEnv) return { token: fromEnv, kind: 'env', envName }
    if (raw.startsWith('$')) return { token: '', kind: 'env', envName }
  }
  return { token: raw, kind: 'inline' }
}

/** Slate's saved `config` as `{ found, disabled, config }`, or null when the profile patch cannot be read. */
function readSlateEntry(profileDir, { fsModule = fs, pathModule = path } = {}) {
  if (!profileDir) return null
  let text
  try {
    text = fsModule.readFileSync(pathModule.join(profileDir, PATCH_FILE), 'utf8')
  } catch {
    return null
  }
  try {
    const entry = mem0EntryOf(parseYaml(text), SLATE_PLUGIN_ID)
    return { found: entry.found, disabled: entry.disabled === true, config: entry.config ?? {} }
  } catch {
    return null
  }
}

/**
 * What Slate has set, without the key:
 * `{ state, model?, baseUrl?, keyKind?, keyEnvName? }` where `state` is
 *   `absent`      no readable profile patch, or no `dsh-slate` entry
 *   `off`         the entry is switched off
 *   `unconfigured` installed, but no custom endpoint (Slate uses DSH's own models)
 *   `custom`      an endpoint and model are set
 * Never throws; never returns the key.
 */
export function readSlateDecision({ profileDir, env = process.env, fsModule, pathModule } = {}) {
  const entry = readSlateEntry(profileDir, { fsModule, pathModule })
  if (!entry || !entry.found) return { state: 'absent' }
  if (entry.disabled) return { state: 'off' }
  const config = entry.config
  const baseUrl = sanitizeKindBaseUrl(config.learnDecisionBaseUrl)
  const model = typeof config.learnDecisionModel === 'string' ? config.learnDecisionModel.trim().slice(0, 200) : ''
  const mode = typeof config.learnModelMode === 'string' ? config.learnModelMode : 'auto'
  // Slate calls its endpoint only in `custom` mode; an address left over from before is not Slate's model.
  if (!baseUrl || !model || mode !== 'custom') return { state: 'unconfigured', mode }
  const key = interpretSlateKey(config.learnDecisionApiKey, env)
  return { state: 'custom', mode, baseUrl, model, keyKind: key.kind, ...(key.envName ? { keyEnvName: key.envName } : {}) }
}

/**
 * Slate's endpoint and key for one call, read from Slate's settings now:
 * `{ baseUrl, model, key }`, or null when Slate's decision endpoint is gone
 * (not installed, switched off, no longer set). The caller compares
 * `baseUrl`/`model` with what it was created for before sending `key`, so a
 * key Slate saved for a new endpoint never goes to the old one.
 *
 * The key: a value shaped like a variable name (`NAME` or `$NAME`) is looked
 * up through DSH's credential service first (where Mem0's own keys live),
 * then the environment; a bare name found in neither is the key itself
 * (Slate's own reading); anything else is used as it stands. '' when there
 * is none. The caller passes the key to the request and drops it.
 */
export async function resolveSlateDecision({ profileDir, ctx, env = process.env, logger, fsModule, pathModule } = {}) {
  const entry = readSlateEntry(profileDir, { fsModule, pathModule })
  if (!entry?.found || entry.disabled) return null
  const cfg = entry.config
  const baseUrl = sanitizeKindBaseUrl(cfg.learnDecisionBaseUrl)
  const model = typeof cfg.learnDecisionModel === 'string' ? cfg.learnDecisionModel.trim().slice(0, 200) : ''
  if (!baseUrl || !model || cfg.learnModelMode !== 'custom') return null
  return { baseUrl, model, key: await slateKeyOf(cfg.learnDecisionApiKey, { ctx, env, logger }) }
}

async function slateKeyOf(rawKey, { ctx, env, logger }) {
  const raw = typeof rawKey === 'string' ? rawKey.trim() : ''
  const named = raw.match(ENV_VAR_NAME_RE)
  if (named) {
    const stored = (await lookupCredential(ctx, named[1], { logger }))?.value
    if (typeof stored === 'string' && stored.trim()) return stored.trim()
  }
  const key = interpretSlateKey(rawKey, env)
  return key.kind === 'none' ? '' : key.token
}

/** Slate's key alone (see `resolveSlateDecision`): the key, '' for none, null when the endpoint is gone. */
export async function resolveSlateDecisionKey(options = {}) {
  const found = await resolveSlateDecision(options)
  return found ? found.key : null
}
