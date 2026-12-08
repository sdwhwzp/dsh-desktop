import type { Context } from '@deepseek-ai/cordis'
import type { applyWeb } from './index.js'

/** Cordis entry for the account-scoped Web PPT composer. */
export declare const name: 'dsh-ppt-web'
export declare const inject: string[]
export { Config } from './index.js'
/** Install the shared runtime once with the Web account policy. */
export declare function apply(ctx: Context, config: Parameters<typeof applyWeb>[1]): void
