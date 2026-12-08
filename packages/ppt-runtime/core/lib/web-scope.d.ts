import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionRpcHandler } from '@deepseek-ai/dsh-client-connection'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { PptService } from './types/ppt-service.d.ts'

/** Prefix owned by the account-scoped PPT browser client on the shared API. */
export declare const webPptEndpointPrefix = 'dsh-ppt/'

/** Create the account-specific service resolver and authenticated browser dispatch. */
export declare function createWebPptScope(
  ctx: Context,
  config: { root: string; maxUploadBytes: number; maxConcurrentImports: number },
  createService: (root: string) => PptService,
  createRpc: (service: PptService) => ConnectionRpcHandler,
): {
  dispatch: ConnectionRpcHandler
  forExecution: (execution: Pick<ToolExecution, 'agent' | 'principal' | 'signal'>) => Promise<PptService | undefined>
}
