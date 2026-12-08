import * as officePpt from './index.js'

/** Cordis entry for the account-scoped Web PPT composer. */
export const name = 'dsh-ppt-web'
export const inject = [...officePpt.inject, 'principalAccess']
export const Config = officePpt.Config

/** Install the shared runtime once with the Web account policy. */
export function apply(ctx, config) {
  officePpt.applyWeb(ctx, config)
}
