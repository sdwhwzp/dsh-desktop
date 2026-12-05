import { createRequire } from 'node:module'
import { afterEach, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const publisherVariable = 'TIZHI_WINDOWS_PUBLISHER_NAME'
const updateFeed = { provider: 'generic', url: 'https://gr.gr-iot.cn:3081/gateway/desktop/updates/' }

function loadConfig() {
  const path = require.resolve('../electron-builder.remote.cjs')
  delete require.cache[path]
  return require(path)
}

describe('remote Windows packages', () => {
  const previous = process.env[publisherVariable]

  afterEach(() => {
    if (previous === undefined) delete process.env[publisherVariable]
    else process.env[publisherVariable] = previous
  })

  it('embeds the update URL when no signing certificate is configured', () => {
    delete process.env[publisherVariable]
    const config = loadConfig()
    expect(config.win.publish).toEqual(updateFeed)
    expect(config.win.forceCodeSigning).toBeUndefined()
    expect(config.win.signtoolOptions).toBeUndefined()
  })

  it('requires the configured publisher when a certificate is present', () => {
    process.env[publisherVariable] = 'Fixture Publisher'
    const config = loadConfig()
    expect(config.win.publish).toEqual(updateFeed)
    expect(config.win.forceCodeSigning).toBe(true)
    expect(config.win.verifyUpdateCodeSignature).toBe(true)
    expect(config.win.signtoolOptions).toEqual({ publisherName: 'Fixture Publisher' })
  })
})
