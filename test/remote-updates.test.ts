import { EventEmitter, once } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteUpdates } from '../src/main/remote/updates'
import { UPDATE_CHECK_INTERVAL_MS, UPDATE_STARTUP_DELAY_MS } from '../src/main/update/update-policy'

const updateInfo = { version: '0.1.11', files: [], path: 'installer', sha512: 'fixture', releaseDate: '2026-12-04' }
const availableUpdate = { isUpdateAvailable: true, updateInfo, versionInfo: updateInfo }
const firstRetryDelay = 5 * 60 * 1000

function setup() {
  const engine = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(async () => availableUpdate),
    downloadUpdate: vi.fn(async () => ['installer']),
    quitAndInstall: vi.fn(),
  })
  const events = new EventEmitter()
  const hooks = {
    prepareNetwork: vi.fn(async () => {}),
    prepareInstall: vi.fn(async () => {}),
    resumeClient: vi.fn(async () => {}),
    changed: () => { events.emit('changed') },
  }
  const updates = new RemoteUpdates('0.1.10', engine, hooks)
  return { updates, engine, hooks, events }
}

describe('remote desktop updates', () => {
  afterEach(() => vi.useRealTimers())

  it('checks and downloads in the background and waits for the user to restart', async () => {
    vi.useFakeTimers()
    const { updates, engine, hooks } = setup()
    let finishDownload = (_files: string[]) => {}
    engine.downloadUpdate.mockImplementationOnce(() => new Promise(resolve => { finishDownload = resolve }))

    updates.start()
    updates.start()
    await vi.advanceTimersByTimeAsync(UPDATE_STARTUP_DELAY_MS)

    engine.emit('download-progress', { percent: 42 })
    expect(updates.snapshot()).toMatchObject({ phase: 'downloading', availableVersion: '0.1.11', percent: 42, manual: false })
    expect(hooks.prepareNetwork).toHaveBeenCalledBefore(engine.checkForUpdates)

    await updates.check()
    await updates.install()
    expect(engine.checkForUpdates).toHaveBeenCalledOnce()
    expect(engine.downloadUpdate).toHaveBeenCalledOnce()
    expect(engine.quitAndInstall).not.toHaveBeenCalled()

    finishDownload(['installer'])
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.snapshot()).toMatchObject({ phase: 'downloaded', installing: false })
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    updates.checkAfterResume()
    expect(engine.checkForUpdates).toHaveBeenCalledOnce()
    expect(engine.quitAndInstall).not.toHaveBeenCalled()

    await updates.install()
    expect(hooks.prepareInstall).toHaveBeenCalledBefore(engine.quitAndInstall)
    expect(engine.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
  })

  it('retries an offline check and an interrupted download without a click', async () => {
    vi.useFakeTimers()
    const { updates, engine } = setup()
    engine.checkForUpdates.mockRejectedValueOnce(new Error('offline'))
    engine.downloadUpdate.mockRejectedValueOnce(new Error('download interrupted'))

    updates.start()
    await vi.advanceTimersByTimeAsync(UPDATE_STARTUP_DELAY_MS)
    expect(updates.snapshot()).toMatchObject({ phase: 'error', message: 'offline' })
    expect(engine.downloadUpdate).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(firstRetryDelay)
    expect(updates.snapshot()).toMatchObject({ phase: 'error', message: 'download interrupted' })
    expect(engine.downloadUpdate).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(firstRetryDelay * 2 - 1)
    expect(engine.downloadUpdate).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(updates.snapshot()).toMatchObject({ phase: 'downloaded', manual: false })
    expect(engine.downloadUpdate).toHaveBeenCalledTimes(2)
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
  })

  it('checks periodically after finding no update and clears the next check when quitting', async () => {
    vi.useFakeTimers()
    const { updates, engine } = setup()
    engine.checkForUpdates.mockResolvedValue({ ...availableUpdate, isUpdateAvailable: false })

    updates.start()
    await vi.advanceTimersByTimeAsync(UPDATE_STARTUP_DELAY_MS)
    expect(updates.snapshot().phase).toBe('up-to-date')
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2)
    expect(engine.downloadUpdate).not.toHaveBeenCalled()

    updates.dispose()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS)
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('does not start downloading if the check finishes after quit', async () => {
    vi.useFakeTimers()
    const { updates, engine } = setup()
    let finishCheck = (_result: typeof availableUpdate) => {}
    engine.checkForUpdates.mockImplementationOnce(() => new Promise(resolve => { finishCheck = resolve }))

    updates.start()
    const check = updates.check()
    await vi.advanceTimersByTimeAsync(0)
    expect(engine.checkForUpdates).toHaveBeenCalledOnce()
    await updates.check()
    updates.dispose()
    finishCheck(availableUpdate)
    await check
    expect(engine.checkForUpdates).toHaveBeenCalledOnce()
    expect(engine.downloadUpdate).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('downloads when checking manually and restores the connection after an installer error', async () => {
    vi.useFakeTimers()
    const { updates, engine, hooks, events } = setup()
    await updates.check()
    expect(updates.snapshot()).toMatchObject({ phase: 'downloaded', manual: true })
    await updates.install()
    const recovered = once(events, 'changed')
    engine.emit('error', new Error('installer failed'))
    await recovered
    expect(hooks.resumeClient).toHaveBeenCalledTimes(1)
    expect(updates.snapshot()).toMatchObject({ phase: 'error', message: 'installer failed', installing: false })
  })

  it('keeps the client open if shutdown preparation fails', async () => {
    vi.useFakeTimers()
    const { updates, engine, hooks } = setup()
    await updates.check()
    hooks.prepareInstall.mockRejectedValueOnce(new Error('helper still running'))
    await updates.install()
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    expect(hooks.resumeClient).toHaveBeenCalledTimes(1)
    expect(updates.snapshot()).toMatchObject({ phase: 'error', message: 'helper still running', installing: false })
  })

  it('waits for shutdown preparation before accepting an installer error', async () => {
    const { updates, engine, hooks } = setup()
    await updates.check()
    hooks.prepareInstall.mockImplementationOnce(async () => {
      engine.emit('error', new Error('late download notification'))
    })
    await updates.install()
    expect(engine.quitAndInstall).toHaveBeenCalledOnce()
    expect(hooks.resumeClient).not.toHaveBeenCalled()
  })

  it('skips an installer handoff when the application quits during preparation', async () => {
    const { updates, engine, hooks } = setup()
    let finishPreparation = () => {}
    const preparation = new Promise<void>(resolve => { finishPreparation = resolve })
    hooks.prepareInstall.mockReturnValueOnce(preparation)
    await updates.check()
    const install = updates.install()
    updates.dispose()
    finishPreparation()
    await install
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    expect(hooks.resumeClient).not.toHaveBeenCalled()
    expect(engine.listenerCount('error')).toBe(0)
  })
})
