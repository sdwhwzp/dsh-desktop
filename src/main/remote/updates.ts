import type { AppUpdater, UpdateCheckResult } from 'electron-updater'
import { initialUpdateStatus, reduceUpdateStatus, type UpdateStateEvent } from '../update/update-state'
import { shouldCheckAfterResume, UPDATE_CHECK_INTERVAL_MS, UPDATE_STARTUP_DELAY_MS } from '../update/update-policy'
import type { RemoteUpdateStatus } from '../../shared/remote'

const INITIAL_RETRY_DELAY_MS = 5 * 60 * 1000

interface Subscribe {
  (event: 'download-progress', listener: (progress: { percent: number }) => void): void
  (event: 'error', listener: (reason: Error) => void): void
}
type Engine = Pick<AppUpdater, 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall'> & { on: Subscribe; off: Subscribe }
interface UpdateHooks {
  prepareNetwork: () => Promise<void>
  prepareInstall: () => Promise<void>
  resumeClient: () => Promise<void>
  changed: () => void
}

/** Downloads remote desktop updates in the background and installs on request. */
export class RemoteUpdates {
  private status: ReturnType<typeof initialUpdateStatus>
  private disposed = false
  private active = false
  private installation: 'preparing' | 'installing' | 'recovering' | undefined
  private lastCheckedAt = 0
  private checkTimer: NodeJS.Timeout | undefined
  private retryDelay = INITIAL_RETRY_DELAY_MS
  private downloadCancellation: UpdateCheckResult['cancellationToken']
  private readonly progress = ({ percent }: { percent: number }) => {
    if (this.status.phase === 'downloading') this.transition({ type: 'progress', percent })
  }
  private readonly error = (reason: Error) => {
    if (this.installation === 'installing') void this.installFailed(reason)
  }

  constructor(version: string, private readonly engine: Engine | undefined, private readonly hooks: UpdateHooks) {
    this.status = initialUpdateStatus(version)
    if (!engine) this.status = reduceUpdateStatus(this.status, { type: 'unsupported', message: '' })
    engine?.on('download-progress', this.progress)
    engine?.on('error', this.error)
  }

  get installing(): boolean { return this.installation !== undefined }

  snapshot(): RemoteUpdateStatus {
    return { ...this.status, installing: this.installing }
  }

  start(): void {
    if (this.engine && this.status.phase === 'idle' && !this.checkTimer) this.scheduleCheck(UPDATE_STARTUP_DELAY_MS)
  }

  readonly checkAfterResume = (): void => {
    if (shouldCheckAfterResume(this.lastCheckedAt)) void this.check(false)
  }

  async check(manual = true): Promise<void> {
    if (!this.engine || this.disposed || this.active || this.installing || !['idle', 'up-to-date', 'error'].includes(this.status.phase)) return
    clearTimeout(this.checkTimer)
    this.checkTimer = undefined
    this.lastCheckedAt = Date.now()
    this.active = true
    this.transition({ type: 'check', manual })
    try {
      await this.hooks.prepareNetwork()
      if (this.disposed) return
      const result = await this.engine.checkForUpdates()
      if (this.disposed) return
      if (!result) throw new Error('Update provider unavailable')
      if (result.isUpdateAvailable) {
        const { version } = result.updateInfo
        this.downloadCancellation = result.cancellationToken
        this.status = reduceUpdateStatus(this.status, { type: 'available', version })
        this.transition({ type: 'progress', percent: 0 })
        await this.engine.downloadUpdate(this.downloadCancellation)
        this.transition({ type: 'downloaded', version })
      } else {
        this.transition({ type: 'not-available' })
        this.scheduleCheck(UPDATE_CHECK_INTERVAL_MS)
      }
      this.retryDelay = INITIAL_RETRY_DELAY_MS
    } catch (error) {
      this.failed(error)
      this.scheduleCheck(this.retryDelay)
      this.retryDelay = Math.min(this.retryDelay * 2, UPDATE_CHECK_INTERVAL_MS)
    } finally {
      this.downloadCancellation = undefined
      this.active = false
    }
  }

  async install(): Promise<void> {
    if (!this.engine || this.disposed || this.active || this.installing || this.status.phase !== 'downloaded') return
    this.installation = 'preparing'
    this.hooks.changed()
    try {
      await this.hooks.prepareInstall()
      if (this.disposed) return
      this.installation = 'installing'
      this.engine.quitAndInstall(true, true)
    } catch (error) {
      await this.installFailed(error)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    clearTimeout(this.checkTimer)
    this.checkTimer = undefined
    this.downloadCancellation?.cancel()
    this.engine?.off('download-progress', this.progress)
    this.engine?.off('error', this.error)
  }

  private scheduleCheck(delay: number): void {
    if (this.disposed) return
    this.checkTimer = setTimeout(() => {
      this.checkTimer = undefined
      void this.check(false)
    }, delay)
  }

  private failed(reason: unknown): void {
    this.transition({ type: 'error', message: reason instanceof Error ? reason.message : String(reason) })
  }

  private async installFailed(reason: unknown): Promise<void> {
    if (this.disposed || !this.installation || this.installation === 'recovering') return
    this.installation = 'recovering'
    try {
      await this.hooks.resumeClient()
    } catch (recoveryError) {
      console.error('Could not reconnect the desktop client after the update failed', recoveryError)
    } finally {
      this.installation = undefined
      this.failed(reason)
      this.scheduleCheck(UPDATE_CHECK_INTERVAL_MS)
    }
  }

  private transition(event: UpdateStateEvent): void {
    if (this.disposed) return
    this.status = reduceUpdateStatus(this.status, event)
    this.hooks.changed()
  }
}
