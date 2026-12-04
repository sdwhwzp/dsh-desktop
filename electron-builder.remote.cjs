/** Separate distribution identity; never consumes upstream desktop update feeds. */
const updateFeed = { provider: 'generic', url: 'https://gr.gr-iot.cn:3081/gateway/desktop/updates/' }
const windowsPublisher = process.env.TIZHI_WINDOWS_PUBLISHER_NAME?.trim()

module.exports = {
  appId: 'cn.tzwl.ai.desktop', productName: 'Tizhi AI Desktop',
  asar: false, npmRebuild: false, electronVersion: require('./package.json').devDependencies.electron,
  directories: { app: 'dist/remote-app', output: 'dist/remote', buildResources: 'build' },
  files: ['out/**/*', 'node_modules/**/*', 'package.json', 'LICENSE', '!**/*.map'],
  extraResources: [
    { from: 'build/tsnet', to: 'tsnet' },
    { from: 'vendor/local-workspace', to: 'local-workspace-source' },
    { from: 'src/main/remote/filesystem-worker.ts', to: 'local-workspace-source/filesystem-worker.ts' },
    { from: 'electron.vite.config.ts', to: 'local-workspace-source/electron.vite.config.ts' }
  ],
  publish: null, artifactName: 'tizhi-ai-desktop-${os}-${arch}.${ext}',
  mac: { category: 'public.app-category.productivity', icon: 'build/icon.icns', target: ['dmg', 'zip'], publish: updateFeed },
  win: {
    icon: 'build/icon.ico', requestedExecutionLevel: 'asInvoker',
    target: [{ target: 'nsis', arch: ['x64'] }, { target: 'zip', arch: ['x64'] }],
    publish: windowsPublisher ? updateFeed : null,
    ...(windowsPublisher && {
      forceCodeSigning: true, verifyUpdateCodeSignature: true, signtoolOptions: { publisherName: windowsPublisher }
    })
  },
  nsis: { oneClick: false, perMachine: false, allowElevation: false, allowToChangeInstallationDirectory: true, createDesktopShortcut: true, createStartMenuShortcut: true }
}
