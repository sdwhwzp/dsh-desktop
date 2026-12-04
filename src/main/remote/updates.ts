import type { AppUpdater } from 'electron-updater'
import { initialUpdateStatus, reduceUpdateStatus, type UpdateStateEvent } from '../update/update-state'
import { shouldCheckAfterResume } from '../update/update-policy'
import type { RemoteUpdateStatus } from '../../shared/remote'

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

/** Owns checks, user-approved downloads and restarts for the remote desktop distribution. */
export class RemoteUpdates {
  private status: ReturnType<typeof initialUpdateStatus>
  private disposed = false
  private active = false
  private installation: 'preparing' | 'installing' | 'recovering' | undefined
  private lastCheckedAt = 0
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

  readonly checkAfterResume = (): void => {
    if (shouldCheckAfterResume(this.lastCheckedAt)) void this.check(false)
  }

  async check(manual = true): Promise<void> {
    if (!this.engine || this.disposed || this.active || this.installing || !['idle', 'up-to-date', 'error'].includes(this.status.phase)) return
    this.lastCheckedAt = Date.now()
    this.active = true
    this.transition({ type: 'check', manual })
    try {
      await this.hooks.prepareNetwork()
      if (this.disposed) return
      const result = await this.engine.checkForUpdates()
      if (!result) throw new Error('Update provider unavailable')
      this.transition(result.isUpdateAvailable
        ? { type: 'available', version: result.updateInfo.version }
        : { type: 'not-available' })
    } catch (error) {
      this.failed(error)
    } finally {
      this.active = false
    }
  }

  async download(): Promise<void> {
    const version = this.status.availableVersion
    if (!this.engine || this.disposed || this.active || this.status.phase !== 'available' || !version) return
    this.active = true
    this.transition({ type: 'progress', percent: 0 })
    try {
      await this.engine.downloadUpdate()
      this.transition({ type: 'downloaded', version })
    } catch (error) {
      this.failed(error)
    } finally {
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
    this.disposed = true
    this.engine?.off('download-progress', this.progress)
    this.engine?.off('error', this.error)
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
    }
  }

  private transition(event: UpdateStateEvent): void {
    if (this.disposed) return
    this.status = reduceUpdateStatus(this.status, event)
    this.hooks.changed()
  }
}
