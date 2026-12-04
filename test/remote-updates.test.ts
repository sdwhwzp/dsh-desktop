import { EventEmitter, once } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { RemoteUpdates } from '../src/main/remote/updates'

function setup() {
  const updateInfo = { version: '0.1.11', files: [], path: 'installer', sha512: 'fixture', releaseDate: '2026-12-04' }
  const engine = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(async () => ({ isUpdateAvailable: true, updateInfo, versionInfo: updateInfo })),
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
  it('checks through the private network and waits for approval at both steps', async () => {
    const { updates, engine, hooks } = setup()
    await updates.install()
    await updates.download()
    await Promise.all([updates.check(false), updates.check()])
    expect(hooks.prepareNetwork).toHaveBeenCalledBefore(engine.checkForUpdates)
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(updates.snapshot()).toMatchObject({ phase: 'available', availableVersion: '0.1.11', manual: false })
    expect(engine.downloadUpdate).not.toHaveBeenCalled()

    engine.downloadUpdate.mockImplementationOnce(async () => {
      engine.emit('download-progress', { percent: 42 })
      expect(updates.snapshot()).toMatchObject({ phase: 'downloading', percent: 42 })
      return ['installer']
    })
    await updates.download()
    expect(updates.snapshot()).toMatchObject({ phase: 'downloaded', installing: false })
    expect(engine.quitAndInstall).not.toHaveBeenCalled()

    await updates.install()
    expect(hooks.prepareInstall).toHaveBeenCalledBefore(engine.quitAndInstall)
    expect(engine.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
  })

  it('allows retry after a download failure and restores the connection after an installer error', async () => {
    const { updates, engine, hooks, events } = setup()
    await updates.check()
    engine.downloadUpdate.mockRejectedValueOnce(new Error('invalid checksum'))
    await updates.download()
    expect(updates.snapshot()).toMatchObject({ phase: 'error', message: 'invalid checksum' })

    await updates.check()
    await updates.download()
    await updates.install()
    const recovered = once(events, 'changed')
    engine.emit('error', new Error('installer failed'))
    await recovered
    expect(hooks.resumeClient).toHaveBeenCalledTimes(1)
    expect(updates.snapshot()).toMatchObject({ phase: 'error', message: 'installer failed', installing: false })
  })

  it('keeps the client open if shutdown preparation fails', async () => {
    const { updates, engine, hooks } = setup()
    await updates.check()
    await updates.download()
    hooks.prepareInstall.mockRejectedValueOnce(new Error('helper still running'))
    await updates.install()
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    expect(hooks.resumeClient).toHaveBeenCalledTimes(1)
    expect(updates.snapshot()).toMatchObject({ phase: 'error', message: 'helper still running', installing: false })
  })

  it('waits for shutdown preparation before accepting an installer error', async () => {
    const { updates, engine, hooks } = setup()
    await updates.check()
    await updates.download()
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
    await updates.download()
    const install = updates.install()
    updates.dispose()
    finishPreparation()
    await install
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    expect(hooks.resumeClient).not.toHaveBeenCalled()
    expect(engine.listenerCount('error')).toBe(0)
  })
})
