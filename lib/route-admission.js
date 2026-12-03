/**
 * Admission for the plugin's own WebServer routes (settings page, diagnose).
 *
 * DSH changed how a plugin route learns whether a request is logged in:
 *
 * - DSH 0.2.1 – 0.2.2: the WebServer calls `handler(req, res)` for every
 *   request; the route asks `connection.admit(req)` (or the older
 *   `connection.requestRejection(req)`) itself.
 * - DSH 0.2.3: `connection.requestRejection` is gone. Routes register with
 *   `auth: 'anonymous' | 'required' | 'deny'` (default `required`), the
 *   WebServer admits the request before the handler runs and passes the
 *   admitted Peer as a third argument. `connection.admit` still exists but
 *   reads `connection.authentication`, a service the caller has to inject.
 *
 * The gate below takes, in order: the Peer the WebServer passed; then
 * `admit`; then `requestRejection`. A host with none of them gets a 503 with
 * a body saying why, never an unchecked response.
 */

/** Route policy: the settings page serves the owner's memories, never anonymously. */
export const ROUTE_AUTH = 'required'

const REJECTION_TEXT = { 401: 'unauthorized', 403: 'forbidden', 503: 'authentication-unavailable' }

/**
 * Decide one request.
 * @param {object|undefined} connection The `connection` service as the route's context sees it.
 * @param {object} req The node:http request.
 * @param {object} [peer] The Peer a DSH 0.2.3+ WebServer admitted the request as.
 * @returns {{allow: true} | {allow: false, status: number}}
 */
export function admissionFor(connection, req, peer) {
  if (peer !== undefined && peer !== null) {
    return peer.signal?.aborted ? { allow: false, status: 401 } : { allow: true }
  }
  if (typeof connection?.admit === 'function') {
    let admission
    try {
      admission = connection.admit(req)
    } catch {
      // A host that cannot verify the request (for example a missing
      // `connection.authentication` inject) must not let it through.
      return { allow: false, status: 503 }
    }
    if (admission?.peer) return { allow: true }
    return { allow: false, status: rejectionStatus(admission?.rejection) }
  }
  if (typeof connection?.requestRejection === 'function') {
    const rejection = connection.requestRejection(req)
    return rejection === undefined ? { allow: true } : { allow: false, status: rejectionStatus(rejection) }
  }
  return { allow: false, status: 503 }
}

function rejectionStatus(status) {
  return Number.isInteger(status) && status >= 400 && status < 600 ? status : 503
}

/**
 * Build the gate the routes of one `ctx.inject(['webServer', 'connection'], …)`
 * scope share. On DSH 0.2.3 it also injects `connection.authentication`, in a
 * nested scope so hosts without that service (0.2.1 – 0.2.2) still register
 * the routes, and asks `admit` through that scope.
 * @param {object} child The context that injected `webServer` and `connection`.
 * @returns {(req: object, res: object, peer?: object) => boolean} true when the
 *   request was refused and the response already written.
 */
export function createRouteGate(child) {
  let authScope
  if (typeof child?.inject === 'function') {
    child.inject(['connection.authentication'], (scope) => {
      authScope = scope
      scope.effect?.(() => () => {
        if (authScope === scope) authScope = undefined
      }, 'dsh-mem0: connection.authentication scope')
    })
  }
  return (req, res, peer) => {
    const connection = (authScope ?? child).get('connection')
    const decision = admissionFor(connection, req, peer)
    if (decision.allow) return false
    const reason = REJECTION_TEXT[decision.status] ?? 'refused'
    res.statusCode = decision.status
    res.setHeader?.('content-type', 'application/json; charset=utf-8')
    res.setHeader?.('cache-control', 'no-store')
    res.end(JSON.stringify({ ok: false, reason, error: reason }))
    return true
  }
}
