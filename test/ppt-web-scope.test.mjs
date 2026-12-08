import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { createWebPptScope, webPptEndpointPrefix } from '../packages/ppt-runtime/core/lib/web-scope.js'

const alice = { source: 'gateway', id: 'viewer-a', username: 'alice', role: 'user' }
const bob = { source: 'gateway', id: 'viewer-b', username: 'bob', role: 'user' }
const draftScope = 'a'.repeat(32)

function fixture(prepare = () => Promise.resolve()) {
  const signal = new AbortController().signal
  const calls = []
  const permissions = {
    assertAuthenticated(principal) {
      if (principal !== alice && principal !== bob) throw new Error('unknown account')
    },
    fileUploadAllowed: principal => principal === alice,
    async resolve(principal, { sessionIds }) {
      const session = principal === alice ? 'alice-session' : 'bob-session'
      return { readableSessionIds: new Set(sessionIds.filter(id => id === session)) }
    },
  }
  const root = path.join(tmpdir(), 'ppt-web-scope-fixture')
  const scope = createWebPptScope({
    get: () => permissions,
    logger: () => ({ warn() {} }),
    connection: { principalOfPeer: peer => peer, rpc: { intercept() {} } },
  }, { root, maxUploadBytes: 32, maxConcurrentImports: 1 },
  accountRoot => ({ accountRoot }), service => async (method, payload) => {
    calls.push({ method, payload, service })
    if (method === 'template/prepare') await prepare()
    return { ok: true, value: { status: 'ok', data: service.accountRoot } }
  })
  const rpc = (principal, method, data = {}) => scope.dispatch(webPptEndpointPrefix + method, data, signal, principal)
  return { rpc, scope, signal, calls, root }
}

const error = code => ({ ok: true, value: { status: 'error', error: { code } } })

describe('Web PPT authorization', () => {
  it('uses the same account storage for a signed browser and its model tools', async () => {
    const { rpc, scope, signal, calls, root } = fixture()
    await rpc(alice, 'template/catalog', { accountId: bob.id })
    await rpc(bob, 'template/catalog', { accountId: alice.id })
    const [aliceCall, bobCall] = calls
    expect(path.basename(aliceCall.service.accountRoot)).toMatch(/^[a-f0-9]{64}$/u)
    expect(path.dirname(aliceCall.service.accountRoot)).toBe(path.join(root, 'accounts'))
    expect(bobCall.service.accountRoot).not.toBe(aliceCall.service.accountRoot)
    const execution = { agent: { id: 'alice-session' }, signal }
    expect(await scope.forExecution({ ...execution, principal: alice })).toBe(aliceCall.service)
    expect(await scope.forExecution({ ...execution, principal: bob })).toBeUndefined()
    expect(await scope.forExecution(execution)).toBeUndefined()
  })

  it('denies anonymous calls, cross-session calls and fabricated draft session IDs', async () => {
    const { rpc, calls } = fixture()
    expect(await rpc(undefined, 'template/catalog')).toMatchObject(error('forbidden'))
    expect(await rpc(bob, 'state', { sessionId: 'alice-session' })).toMatchObject(error('forbidden'))
    expect(await rpc(alice, 'presentation/mode', { draftScope, mode: 'ppt' })).toMatchObject(error('invalid-request'))
    expect(await rpc(alice, 'template/preview-page', { sessionId: `draft:${draftScope}` })).toMatchObject(error('invalid-request'))
    await rpc(alice, 'template/preview-page', { draftScope })
    expect(calls[0].payload.sessionId).toBe(`draft:${draftScope}`)
  })

  it('checks uploads before calling the importer and releases failed conversion capacity', async () => {
    const prepare = Promise.withResolvers()
    const entered = Promise.withResolvers()
    const { rpc, calls } = fixture(() => {
      entered.resolve()
      return prepare.promise
    })
    expect(await rpc(bob, 'template/upload-start', { draftScope, input: { size: 8 } })).toMatchObject(error('forbidden'))
    expect(await rpc(alice, 'template/upload-start', { draftScope, input: { size: 33 } })).toMatchObject(error('limit-exceeded'))
    expect(await rpc(alice, 'template/prepare', { draftScope, input: { base64: 'AAAA' } })).toMatchObject(error('invalid-request'))
    expect(calls).toHaveLength(0)
    const request = { draftScope, input: { uploadId: 'existing-upload' } }
    const pending = rpc(alice, 'template/prepare', request)
    await entered.promise
    expect(await rpc(alice, 'template/prepare', request)).toMatchObject(error('busy'))
    prepare.reject(new Error('invalid document'))
    expect(await pending).toMatchObject(error('operation-failed'))
    expect(await rpc(alice, 'template/prepare', request)).toMatchObject(error('operation-failed'))
    expect(calls).toHaveLength(2)
  })
})
