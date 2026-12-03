import test from 'node:test'
import assert from 'node:assert/strict'
import { ROUTE_AUTH, admissionFor, createRouteGate } from '../lib/route-admission.js'
import { GUI_STATUS_PATH, registerGuiRoutes } from '../lib/gui-routes.js'
import { GUI_DIAGNOSE_PATH, registerDiagnoseRoutes } from '../lib/diagnose-routes.js'

// Host shapes (issue #57):
//   legacy  – DSH 0.2.1–0.2.2 builds that only expose connection.requestRejection
//   admit   – DSH 0.2.1–0.2.3 connection.admit; on 0.2.3 it reads connection.authentication
//   neither – a connection service with no admission API at all

const livePeer = () => ({ id: 'peer-test', signal: { aborted: false } })
const legacy = (status) => ({ requestRejection: () => status })
const admitting = (admission) => ({ admit: () => admission })

const reasonOf = (res) => JSON.parse(res.body).reason

function response() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(body = '') { this.body = body },
  }
}

test('ROUTE_AUTH is required: settings routes are never anonymous', () => {
  assert.equal(ROUTE_AUTH, 'required')
})

test('legacy host (requestRejection only): allows, and passes 401 / 403 through', () => {
  assert.deepEqual(admissionFor(legacy(undefined), {}), { allow: true })
  assert.deepEqual(admissionFor(legacy(401), {}), { allow: false, status: 401 })
  assert.deepEqual(admissionFor(legacy(403), {}), { allow: false, status: 403 })
})

test('admit host: a Peer allows; 401 / 403 / 503 rejections pass through', () => {
  assert.deepEqual(admissionFor(admitting({ peer: livePeer() }), {}), { allow: true })
  assert.deepEqual(admissionFor(admitting({ rejection: 401 }), {}), { allow: false, status: 401 })
  assert.deepEqual(admissionFor(admitting({ rejection: 403 }), {}), { allow: false, status: 403 })
  assert.deepEqual(admissionFor(admitting({ rejection: 503 }), {}), { allow: false, status: 503 })
})

test('admit is preferred over requestRejection when a host has both', () => {
  const connection = { admit: () => ({ rejection: 401 }), requestRejection: () => undefined }
  assert.deepEqual(admissionFor(connection, {}), { allow: false, status: 401 })
})

test('admit that throws (missing inject) or returns garbage fails closed with 503', () => {
  const throwing = { admit: () => { throw new Error('cannot get property "connection.authentication" without inject') } }
  assert.deepEqual(admissionFor(throwing, {}), { allow: false, status: 503 })
  assert.deepEqual(admissionFor(admitting(undefined), {}), { allow: false, status: 503 })
  assert.deepEqual(admissionFor(admitting({ rejection: 'nope' }), {}), { allow: false, status: 503 })
})

test('neither API and no Peer: 503, not an unchecked response', () => {
  assert.deepEqual(admissionFor({}, {}), { allow: false, status: 503 })
  assert.deepEqual(admissionFor(undefined, {}), { allow: false, status: 503 })
})

test('a Peer from the DSH 0.2.3 WebServer admits without asking the connection', () => {
  let asked = false
  const connection = { admit: () => { asked = true; return { rejection: 401 } } }
  assert.deepEqual(admissionFor(connection, {}, livePeer()), { allow: true })
  assert.equal(asked, false)
  assert.deepEqual(admissionFor({}, {}, livePeer()), { allow: true })
})

test('a Peer whose scope already ended is refused with 401', () => {
  assert.deepEqual(admissionFor({}, {}, { signal: { aborted: true } }), { allow: false, status: 401 })
})

// --- createRouteGate: the cordis scopes --------------------------------------

/**
 * A child context like cordis gives `ctx.inject(['webServer', 'connection'])`.
 * `hasAuthentication` models whether the host provides connection.authentication
 * (DSH 0.2.3); without it the nested inject never runs, as in cordis.
 * `connectionFor(scope)` returns the connection as that scope sees it.
 */
function childContext({ hasAuthentication, connectionFor }) {
  const disposers = []
  const scope = (name, parent) => ({
    name,
    get(service) { return service === 'connection' ? connectionFor(this) : undefined },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    inject(names, callback) {
      assert.deepEqual(names, ['connection.authentication'])
      if (hasAuthentication) callback(scope('auth', this))
    },
    parent,
  })
  const child = scope('child')
  return { child, dispose: () => disposers.splice(0).forEach((fn) => fn()) }
}

// The issue's deep cause: admit read through a scope without the
// connection.authentication inject throws inside cordis.
const dsh023Connection = (admission) => (scope) => ({
  admit() {
    if (scope.name !== 'auth') throw new Error('cannot get property "connection.authentication" without inject')
    return admission
  },
})

test('DSH 0.2.3 shape: the gate asks admit through the connection.authentication scope', () => {
  const { child } = childContext({ hasAuthentication: true, connectionFor: dsh023Connection({ peer: livePeer() }) })
  const gate = createRouteGate(child)
  const res = response()
  assert.equal(gate({ headers: {} }, res), false)
  assert.equal(res.body, '')
})

test('DSH 0.2.3 shape: logged-out request gets 401 with a body', () => {
  const { child } = childContext({ hasAuthentication: true, connectionFor: dsh023Connection({ rejection: 401 }) })
  const res = response()
  assert.equal(createRouteGate(child)({ headers: {} }, res), true)
  assert.equal(res.statusCode, 401)
  assert.equal(reasonOf(res), 'unauthorized')
  assert.equal(res.headers['cache-control'], 'no-store')
})

test('DSH 0.2.3 shape: wrong Host / Origin gets 403', () => {
  const { child } = childContext({ hasAuthentication: true, connectionFor: dsh023Connection({ rejection: 403 }) })
  const res = response()
  assert.equal(createRouteGate(child)({ headers: {} }, res), true)
  assert.equal(res.statusCode, 403)
  assert.equal(reasonOf(res), 'forbidden')
})

test('after the authentication scope is disposed, admit through the bare scope fails closed', () => {
  const { child, dispose } = childContext({ hasAuthentication: true, connectionFor: dsh023Connection({ peer: livePeer() }) })
  const gate = createRouteGate(child)
  dispose()
  const res = response()
  assert.equal(gate({ headers: {} }, res), true)
  assert.equal(res.statusCode, 503)
  assert.equal(reasonOf(res), 'authentication-unavailable')
})

test('DSH 0.2.1–0.2.2 shape: no connection.authentication, admit on the plain scope', () => {
  const { child } = childContext({ hasAuthentication: false, connectionFor: () => admitting({ rejection: 401 }) })
  const res = response()
  assert.equal(createRouteGate(child)({ headers: {} }, res), true)
  assert.equal(res.statusCode, 401)
  const { child: ok } = childContext({ hasAuthentication: false, connectionFor: () => admitting({ peer: livePeer() }) })
  assert.equal(createRouteGate(ok)({ headers: {} }, response()), false)
})

test('legacy shape: requestRejection only', () => {
  const allowed = childContext({ hasAuthentication: false, connectionFor: () => legacy(undefined) })
  assert.equal(createRouteGate(allowed.child)({ headers: {} }, response()), false)
  const refused = childContext({ hasAuthentication: false, connectionFor: () => legacy(403) })
  const res = response()
  assert.equal(createRouteGate(refused.child)({ headers: {} }, res), true)
  assert.equal(res.statusCode, 403)
})

test('neither shape: Peer from the WebServer serves; no Peer gets an explained 503', () => {
  const { child } = childContext({ hasAuthentication: false, connectionFor: () => ({}) })
  const gate = createRouteGate(child)
  assert.equal(gate({ headers: {} }, response(), livePeer()), false)
  const res = response()
  assert.equal(gate({ headers: {} }, res), true)
  assert.equal(res.statusCode, 503)
  assert.equal(reasonOf(res), 'authentication-unavailable')
})

test('a child without inject (older test harnesses, non-cordis hosts) still gets a gate', () => {
  const gate = createRouteGate({ get: () => legacy(undefined) })
  assert.equal(gate({ headers: {} }, response()), false)
})

// --- the real routes ---------------------------------------------------------

function routesFor(register, connection) {
  const routes = new Map()
  register({
    inject(names, callback) {
      callback({
        get: (name) => (name === 'connection' ? connection : undefined),
        webServer: { register: (route) => (routes.set(route.path, route), () => {}) },
        effect: (fn) => fn(),
      })
    },
  }, () => undefined)
  return routes
}

test('every settings and diagnose route registers with auth: required', () => {
  const gui = routesFor(registerGuiRoutes, legacy(undefined))
  const diagnose = routesFor(registerDiagnoseRoutes, legacy(undefined))
  assert.ok(gui.size >= 9)
  for (const route of [...gui.values(), ...diagnose.values()]) assert.equal(route.auth, 'required', route.path)
  assert.ok(diagnose.has(GUI_DIAGNOSE_PATH))
})

test('issue #57: /gui/status on a DSH 0.2.3 host (no requestRejection) answers 200 for the admitted Peer', async () => {
  const routes = routesFor(registerGuiRoutes, { admit: () => { throw new Error('should not be asked') } })
  const res = response()
  await routes.get(GUI_STATUS_PATH).handler({ method: 'GET', url: '/?translate=0', headers: {} }, res, livePeer())
  assert.equal(res.statusCode, 200)
  assert.ok(JSON.parse(res.body))
})

test('/gui/status without a Peer: 401 from admit, 503 when the host has no admission API', async () => {
  const refused = routesFor(registerGuiRoutes, admitting({ rejection: 401 }))
  const res = response()
  await refused.get(GUI_STATUS_PATH).handler({ method: 'GET', url: '/', headers: {} }, res)
  assert.equal(res.statusCode, 401)
  const bare = routesFor(registerGuiRoutes, {})
  const res2 = response()
  await bare.get(GUI_STATUS_PATH).handler({ method: 'GET', url: '/', headers: {} }, res2)
  assert.equal(res2.statusCode, 503)
  assert.equal(reasonOf(res2), 'authentication-unavailable')
})

test('diagnose route uses the same gate', async () => {
  const routes = routesFor(registerDiagnoseRoutes, admitting({ rejection: 403 }))
  const res = response()
  await routes.get(GUI_DIAGNOSE_PATH).handler({ method: 'POST', url: '/', headers: {} }, res)
  assert.equal(res.statusCode, 403)
  const ok = routesFor(registerDiagnoseRoutes, {})
  const res2 = response()
  await ok.get(GUI_DIAGNOSE_PATH).handler({ method: 'GET', url: '/', headers: {} }, res2, livePeer())
  assert.equal(res2.statusCode, 405)
})
