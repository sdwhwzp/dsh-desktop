import { createHash } from 'node:crypto'
import path from 'node:path'

export const webPptEndpointPrefix = 'dsh-ppt/'

const draftEndpoints = new Set([
  'template/import-progress', 'template/upload-start', 'template/upload-chunk', 'template/upload-cancel',
  'template/prepare', 'template/preview-page', 'template/preview-saved-page', 'template/save',
  'template/cancel', 'template/rename', 'template/update', 'template/delete',
])
const uploadEndpoints = new Set([
  'template/upload-start', 'template/upload-chunk', 'template/prepare', 'template/save',
])
const draftScopePattern = /^[a-f0-9]{32}$/u

function failure(code, message) {
  return { ok: true, value: { status: 'error', error: { code, message } } }
}

/** Keep account data below a stable directory derived from the verified account identity. */
export function createWebPptScope(ctx, config, createService, createRpc) {
  const access = ctx.get('principalAccess')
  const connection = ctx.connection
  if (!access || typeof access.assertAuthenticated !== 'function' || typeof access.fileUploadAllowed !== 'function') {
    throw new Error('dsh-ppt-web requires the account provider with session and file-upload permissions')
  }
  if (typeof connection.principalOfPeer !== 'function' || typeof connection.rpc.intercept !== 'function') {
    throw new Error('dsh-ppt-web requires authenticated account RPC')
  }
  const services = new Map()
  let importing = 0

  function serviceOf(principal) {
    const key = createHash('sha256').update(JSON.stringify([principal.source, principal.id])).digest('hex')
    let scoped = services.get(key)
    if (scoped === undefined) {
      const service = createService(path.join(config.root, 'accounts', key))
      scoped = { service, rpc: createRpc(service) }
      services.set(key, scoped)
    }
    return scoped
  }

  async function allowed(principal, sessionId, signal) {
    if (principal === undefined) return false
    if (sessionId === undefined) {
      try {
        access.assertAuthenticated(principal)
      } catch (error) {
        return false
      }
      return true
    }
    const grant = await access.resolve(principal, { sessionIds: [sessionId] }, signal)
    signal.throwIfAborted()
    return grant.readableSessionIds.has(sessionId)
  }

  /** Authorize the active tool or pre-step against the same account storage as browser RPC. */
  async function forExecution({ agent, principal, signal }) {
    if (agent === undefined || !await allowed(principal, agent.id, signal)) return undefined
    return serviceOf(principal).service
  }

  /** Dispatch account-owned template operations and deny unbound Session operations. */
  async function dispatch(endpoint, request, signal, peer) {
    const principal = connection.principalOfPeer(peer)
    const method = endpoint.slice(webPptEndpointPrefix.length)
    if (request === null || typeof request !== 'object' || Array.isArray(request)) {
      return failure('invalid-request', 'Invalid PPT request.')
    }
    if (request.sessionId !== undefined &&
      (typeof request.sessionId !== 'string' || request.sessionId.length > 128 ||
        request.sessionId.trim() !== request.sessionId || request.sessionId.length === 0 ||
        request.sessionId.startsWith('draft:'))) {
      return failure('invalid-request', 'Invalid PPT session.')
    }
    const sessionId = request.sessionId
    const isCatalog = method === 'template/catalog'
    const validDraft = draftEndpoints.has(method) && typeof request.draftScope === 'string' && draftScopePattern.test(request.draftScope)
    if (sessionId === undefined && !isCatalog && !validDraft) return failure('invalid-request', 'A PPT session is required.')

    try {
      if (!await allowed(principal, sessionId, signal) ||
        (uploadEndpoints.has(method) && !access.fileUploadAllowed(principal))) {
        return failure('forbidden', 'PPT access denied.')
      }
      if (method === 'template/upload-start' && Number.isSafeInteger(request.input?.size) && request.input.size > config.maxUploadBytes) {
        return failure('limit-exceeded', 'Template exceeds the upload limit.')
      }
      if (method === 'template/prepare' && typeof request.input?.uploadId !== 'string') {
        return failure('invalid-request', 'Upload the PPTX file before processing it.')
      }
      signal.throwIfAborted()
      const { rpc } = serviceOf(principal)
      const scope = sessionId ?? (isCatalog ? undefined : `draft:${request.draftScope}`)
      if (method !== 'template/prepare') return await rpc(method, { ...request, sessionId: scope }, signal)
      if (importing >= config.maxConcurrentImports) return failure('busy', 'PPT template processing is busy.')
      importing++
      try {
        return await rpc(method, { ...request, sessionId: scope }, signal)
      } finally {
        importing--
      }
    } catch (error) {
      if (!signal.aborted) ctx.logger('dsh-ppt-web').warn('PPT request failed', error)
      return failure('operation-failed', 'PPT request failed.')
    }
  }

  return { dispatch, forExecution }
}
