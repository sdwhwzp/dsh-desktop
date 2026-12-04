import { app, BrowserWindow, WebContentsView, Menu, dialog, ipcMain, powerMonitor, session, safeStorage, shell, type IpcMainInvokeEvent } from 'electron'
import electronUpdater from 'electron-updater'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AUTO_INSTALL_ON_APP_QUIT, supportsAutoUpdates, UPDATE_CHECK_INTERVAL_MS, UPDATE_STARTUP_DELAY_MS } from './update/update-policy'
import { RemoteUpdates } from './remote/updates'
import { Gateway, serverOrigin } from './remote/gateway'
import { FolderStore } from './remote/folder-store'
import { RemoteController } from './remote/controller'
import { executeFile, waitForLocalOperations } from './remote/filesystem-process'
import { RemoteNetwork } from './remote/network'
import { installRemotePermissions } from './remote/permissions'
import { remoteEditMenu } from './remote/editing'

app.setName('梯智 AI Desktop')
app.setPath('userData', process.env.DSH_REMOTE_USER_DATA || join(app.getPath('appData'), 'tizhi-ai-desktop'))
let window: BrowserWindow
let view: WebContentsView | undefined
let controller: RemoteController | undefined
let timer: NodeJS.Timeout | undefined
let removeCookieListener: (() => void) | undefined
let showingFolders = false
let stopped = false
let network = new RemoteNetwork(publish)
let updates: RemoteUpdates
let stopUpdateChecks: (() => void) | undefined
let readyToQuit = false
let draining: Promise<void> | undefined
const shellFile = join(__dirname, '../remote/index.html')
const shellUrl = pathToFileURL(shellFile).href
const DEFAULT_SERVER = 'https://gr.gr-iot.cn:3081/'
const DEFAULT_COMPANION = 'wss://gr.gr-iot.cn:3082/'

function trusted(event: IpcMainInvokeEvent): void {
  if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url !== shellUrl) throw new Error('只允许桌面管理页调用此操作')
}
/**
 * Ask the user to confirm that this computer's screen and input devices may be
 * driven by the agent. The dialog is owned by the main process so the grant
 * cannot be turned on without it.
 * @returns whether the user confirmed.
 */
async function confirmDesktopControl(): Promise<boolean> {
  const result = await dialog.showMessageBox(window, {
    type: 'warning',
    buttons: ['取消', '允许控制桌面'],
    defaultId: 0,
    cancelId: 0,
    title: '允许控制本机桌面',
    message: '允许 Agent 截取本机屏幕并操作鼠标键盘？',
    detail: '截屏会拍到屏幕上全部可见窗口，包括密码管理器、邮件和私人聊天。\n'
      + '鼠标键盘操作会进入当前获得焦点的窗口。\n'
      + '此授权独立于文件与终端权限，可随时关闭。',
    noLink: true,
  })
  return result.response === 1
}

function snapshot() {
  return {
    ...(controller?.snapshot() ?? { server: '', companion: '', account: null, folders: [], error: null }),
    network: network.settings(),
    update: updates.snapshot(),
  }
}
function publish(): void {
  if (!stopped && window && !window.isDestroyed()) window.webContents.send('remote:changed', snapshot())
}
function layout(): void {
  if (!view || window.isDestroyed()) return
  const [width = 1000, height = 700] = window.getContentSize()
  view.setBounds({ x: 0, y: 64, width, height: Math.max(0, height - 64) })
  view.setVisible(!showingFolders)
}
function focusNetworkSettings(): void {
  showingFolders = true
  layout()
  window.show()
  window.focus()
  window.webContents.send('remote:focus-network')
}
function external(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
}

async function connect(target: string, companion = ''): Promise<void> {
  const origin = serverOrigin(target)
  removeCookieListener?.()
  controller?.dispose()
  clearInterval(timer)
  if (view) { window.contentView.removeChildView(view); view.webContents.close(); view = undefined }
  const partition = `persist:remote-${createHash('sha256').update(origin).digest('hex')}`
  const browserSession = session.fromPartition(partition)
  await network.prepareSession(browserSession)
  const store = new FolderStore(join(app.getPath('userData'), 'folders.enc'), safeStorage)
  if (stopped) return
  controller = new RemoteController(new Gateway(origin, browserSession.fetch.bind(browserSession) as typeof fetch, companion), store, executeFile, publish,
    network.agent ? { agent: network.agent } : {})
  const current = controller
  const cookieChanged = (_event: unknown, cookie: Electron.Cookie) => {
    if (cookie.name !== 'dsh_gateway_token') return
    current.invalidate()
    void current.refresh()
  }
  browserSession.cookies.on('changed', cookieChanged)
  browserSession.webRequest.onBeforeRequest({ urls: [`${origin}/gateway/logout*`] }, (_details, callback) => {
    current.invalidate()
    callback({})
  })
  removeCookieListener = () => {
    browserSession.cookies.removeListener('changed', cookieChanged)
    browserSession.webRequest.onBeforeRequest(null)
  }
  view = new WebContentsView({ webPreferences: {
    session: browserSession, contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true
  } })
  window.contentView.addChildView(view)
  const remoteView = view
  installRemotePermissions(browserSession, remoteView.webContents, origin)
  const guardNavigation = (event: Electron.Event, url: string) => {
    if (new URL(url).origin !== origin) { event.preventDefault(); external(url) }
  }
  remoteView.webContents.on('will-navigate', guardNavigation)
  remoteView.webContents.on('will-redirect', guardNavigation)
  remoteView.webContents.on('will-attach-webview', event => event.preventDefault())
  remoteView.webContents.setWindowOpenHandler(({ url }) => {
    if (new URL(url).origin === origin) void remoteView.webContents.loadURL(url)
    else external(url)
    return { action: 'deny' }
  })
  remoteView.webContents.on('did-finish-load', () => { void current.refresh() })
  remoteView.webContents.on('render-process-gone', () => { current.invalidate(); publish() })
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(join(app.getPath('userData'), 'server.json'), JSON.stringify({ server: origin, companion }), { mode: 0o600 })
  showingFolders = false
  layout()
  publish()
  timer = setInterval(() => { void current.refresh() }, 5_000)
  try { await remoteView.webContents.loadURL(origin) } catch {
    if (view === remoteView) {
      showingFolders = true
      layout()
      await current.refresh()
      publish()
    }
  }
}

async function bootstrap(): Promise<void> {
  window = new BrowserWindow({ width: 1280, height: 860, minWidth: 840, minHeight: 560,
    title: '山东梯智物联 AI', backgroundColor: '#f8fafc',
    webPreferences: { preload: join(__dirname, '../preload/remote.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } })
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.on('resize', layout)
  window.on('close', () => { if (!readyToQuit) app.quit() })
  const installed = supportsAutoUpdates(app.isPackaged, process.platform) && existsSync(join(process.resourcesPath, 'app-update.yml'))
  const portableWindows = process.platform === 'win32' && !existsSync(join(dirname(process.execPath), 'Uninstall Tizhi AI Desktop.exe'))
  const engine = installed ? electronUpdater.autoUpdater : undefined
  if (engine) {
    engine.autoDownload = false
    engine.autoInstallOnAppQuit = AUTO_INSTALL_ON_APP_QUIT
    engine.allowDowngrade = false
    engine.allowPrerelease = false
    engine.disableDifferentialDownload = true
    engine.disableWebInstaller = true
    if (engine instanceof electronUpdater.NsisUpdater && !portableWindows) engine.installDirectory = dirname(process.execPath)
  }
  updates = new RemoteUpdates(app.getVersion(), engine, {
    prepareNetwork: async () => { if (engine) await network.prepareSession(engine.netSession) },
    prepareInstall: async () => {
      await drainClient()
      if (!stopped) readyToQuit = true
    },
    resumeClient: async () => {
      if (stopped || !readyToQuit) return
      readyToQuit = false
      draining = undefined
      network = new RemoteNetwork(publish)
      await connectSavedServer()
    },
    changed: publish,
  })
  if (engine) {
    const startup = setTimeout(() => { void updates.check(false) }, UPDATE_STARTUP_DELAY_MS)
    const periodic = setInterval(() => { void updates.check(false) }, UPDATE_CHECK_INTERVAL_MS)
    powerMonitor.on('resume', updates.checkAfterResume)
    stopUpdateChecks = () => {
      clearTimeout(startup)
      clearInterval(periodic)
      powerMonitor.off('resume', updates.checkAfterResume)
    }
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ label: '梯智 AI', submenu: [{ role: 'about' as const }, { role: 'quit' as const }] }] : []),
    remoteEditMenu(() => showingFolders ? window.webContents : view?.webContents ?? window.webContents, process.platform, app.getLocale()),
    { label: '内网', submenu: [{ label: '内网连接（Tailscale / Headscale）…', click: () => { void network.show(focusNetworkSettings) } }] },
    { label: '窗口', submenu: [{ label: '刷新服务器页面', accelerator: 'CmdOrCtrl+R', click: () => view?.webContents.reload() }, { role: 'togglefullscreen' }, { role: 'minimize' }] }
  ]))
  ipcMain.handle('remote:state', event => { trusted(event); return snapshot() })
  let busy = false
  ipcMain.handle('remote:update', async (event, action: unknown) => {
    trusted(event)
    if (stopped) return
    if (action === 'check') await updates.check()
    else if (action === 'download') await updates.download()
    else if (action === 'install') {
      if (busy || updates.installing || updates.snapshot().phase !== 'downloaded') return
      busy = true
      try {
        if (portableWindows) {
          const chinese = app.getLocale().toLowerCase().startsWith('zh')
          const choice = await dialog.showMessageBox(window, {
            type: 'question', message: chinese ? '安装新版并重新打开？' : 'Install the update and reopen the app?',
            detail: chinese ? '新版将安装到当前用户的应用目录，继续使用已有账号和目录授权。' : 'The new version will be installed for this user and will use your existing account and folders.',
            buttons: chinese ? ['安装并重启', '稍后'] : ['Install and restart', 'Later'], cancelId: 1, defaultId: 0
          })
          if (choice.response !== 0 || stopped) return
        }
        await updates.install()
      } finally {
        busy = false
      }
    } else throw new Error('未知更新操作')
  })
  ipcMain.handle('remote:action', async (event, action: unknown, value: unknown) => {
    trusted(event)
    if (stopped || updates.installing) throw new Error('应用正在关闭')
    if (busy) throw new Error('请等待当前操作完成')
    busy = true
    try {
      if (action === 'connect' && value && typeof value === 'object' && 'server' in value && 'companion' in value && typeof value.server === 'string' && typeof value.companion === 'string') await connect(value.server, value.companion)
      else if (action === 'folders' || action === 'home') {
        showingFolders = action === 'folders'
        layout()
      } else if (action === 'reload') view?.webContents.reload()
      else if (action === 'network-save' && typeof value === 'string') {
        await network.saveAuthKey(value)
        publish()
      } else if (action === 'network-login') {
        await network.openLogin()
      } else if (action === 'network-restart') {
        setTimeout(() => { app.relaunch(); app.quit() }, 250)
      }
      else if (action === 'add') await controller?.add(async () => {
        const result = await dialog.showOpenDialog(window, { title: '选择当前账号的本机工作区（含终端操作）', properties: ['openDirectory'] })
        return result.canceled ? null : result.filePaths[0] ?? null
      })
      else if ((action === 'enable' || action === 'disable') && typeof value === 'string') await controller?.setEnabled(value, action === 'enable')
      else if (action === 'desktop' && value && typeof value === 'object' && 'id' in value && 'enabled' in value && typeof value.id === 'string' && typeof value.enabled === 'boolean') {
        if (!value.enabled || await confirmDesktopControl()) await controller?.setDesktopControl(value.id, value.enabled)
      }
      else if (action === 'remove' && typeof value === 'string') await controller?.remove(value)
      else if (action === 'logout' && controller) {
        const origin = controller.gateway.origin
        controller.invalidate()
        await view?.webContents.session.fetch(origin + '/gateway/logout', { method: 'POST', credentials: 'include', headers: { Origin: origin }, redirect: 'follow' })
        await view?.webContents.loadURL(origin + '/gateway/login')
        showingFolders = false
        layout()
      } else throw new Error('未知桌面操作')
      return snapshot()
    } finally { busy = false }
  })
  await window.loadFile(shellFile)
  await connectSavedServer()
}

async function connectSavedServer(): Promise<void> {
  try { await network.start() } catch {
    if (stopped) return
    showingFolders = true
    publish()
    await network.show(focusNetworkSettings)
    return
  }
  if (stopped) return
  let target = serverOrigin(DEFAULT_SERVER)
  let companion = DEFAULT_COMPANION
  try {
    const settings = JSON.parse(readFileSync(join(app.getPath('userData'), 'server.json'), 'utf8'))
    target = serverOrigin(settings.server)
    companion = typeof settings.companion === 'string' ? settings.companion : ''
  }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('服务器设置不可用，请重新填写') }
  if (target) await connect(target, companion)
  else { showingFolders = true; publish() }
}

function drainClient(): Promise<void> {
  if (draining) return draining
  clearInterval(timer)
  removeCookieListener?.()
  removeCookieListener = undefined
  controller?.dispose()
  draining = Promise.all([waitForLocalOperations(), network.close()]).then(() => undefined)
  return draining
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { window?.show(); window?.focus() })
  app.on('before-quit', event => {
    if (stopped && !readyToQuit) { event.preventDefault(); return }
    stopped = true
    stopUpdateChecks?.()
    updates?.dispose()
    if (readyToQuit) return
    event.preventDefault()
    void drainClient().catch(error => console.error('关闭桌面连接失败', error)).finally(() => { readyToQuit = true; app.quit() })
  })
  app.whenReady().then(bootstrap).catch(error => {
    dialog.showErrorBox('桌面端启动失败', error instanceof Error ? error.message : '未知错误')
    app.quit()
  })
}
