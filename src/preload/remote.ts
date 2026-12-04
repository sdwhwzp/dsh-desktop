import { ipcRenderer } from 'electron'
import type { RemoteState } from '../shared/remote'
import { updateHeadline } from './update-view'

window.addEventListener('DOMContentLoaded', () => {
  const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
  const server = element<HTMLInputElement>('server')
  const companion = element<HTMLInputElement>('companion')
  const folders = element<HTMLDivElement>('folders')
  const notice = element<HTMLParagraphElement>('notice')
  const networkCard = element<HTMLElement>('network-form').closest('section') as HTMLElement
  const networkAuthKey = element<HTMLInputElement>('network-auth-key')
  const networkStatus = element<HTMLSpanElement>('network-status')
  const networkForm = element<HTMLFormElement>('network-form')
  const networkSave = element<HTMLButtonElement>('network-save')
  const networkRestart = element<HTMLButtonElement>('network-restart')
  const networkLogin = element<HTMLButtonElement>('network-login')
  const networkReveal = element<HTMLButtonElement>('network-key-reveal')
  const updateButton = element<HTMLButtonElement>('software-update')
  const chinese = navigator.language.toLowerCase().startsWith('zh')
  let busy = false
  let actionError: string | undefined
  let networkSaved = false
  let state: RemoteState | undefined

  function render(next?: RemoteState): void {
    const previous = state
    if (next) state = next
    if (!state) return
    const update = state.update
    const headline = updateHeadline(update, chinese ? 'zh' : 'en')
    const checkLabel = chinese ? '检查更新' : 'Check for updates'
    const updateLabels = {
      idle: checkLabel,
      checking: headline.title,
      'up-to-date': headline.title,
      available: chinese ? `下载更新 ${update.availableVersion}` : `Download ${update.availableVersion}`,
      downloading: chinese ? `下载中 ${Math.round(update.percent ?? 0)}%` : `Downloading ${Math.round(update.percent ?? 0)}%`,
      downloaded: update.installing ? (chinese ? '正在重启…' : 'Restarting…') : (chinese ? '重启并更新' : 'Restart to update'),
      error: chinese ? '更新失败，重试' : 'Update failed. Retry',
      unsupported: chinese ? '此版本需手动更新' : 'Manual updates only',
    }
    updateButton.textContent = updateLabels[update.phase]
    updateButton.title = update.phase === 'error' ? `${headline.description} ${update.message ?? ''}`
      : `${checkLabel} · v${update.currentVersion}`
    updateButton.disabled = busy || Boolean(update.installing) || ['checking', 'downloading', 'unsupported'].includes(update.phase)
    if (!previous || previous.server !== state.server) server.value = state.server
    if (!previous || previous.companion !== state.companion) companion.value = state.companion
    element('account').textContent = state.account ? `${state.account.username} · ${state.account.role === 'admin' ? '管理员' : '普通账号'}` : '未登录'
    element<HTMLButtonElement>('add').disabled = busy || !state.account
    element<HTMLButtonElement>('logout').disabled = busy || !state.account
    element('connection').textContent = state.error ? '连接需检查' : state.account ? '服务器已连接' : state.server ? '等待登录' : '请填写服务器'
    notice.textContent = actionError ?? state.error ?? (state.account ? '选择目录后，可在服务器工作区列表中使用。' : state.server ? '请点击「返回会话」，使用原有账号和密码登录。' : '填写服务器地址并连接，然后使用已有账号登录。')
    networkCard.classList.toggle('error', Boolean(state.network.error))
    networkCard.classList.toggle('configured', state.network.phase === 'online')
    networkCard.classList.toggle('attention', state.network.phase === 'needs-approval' || state.network.phase === 'needs-login')
    networkStatus.textContent = state.network.error
      ? '连接失败：' + state.network.error
      : networkSaved
        ? '密钥已保存，请点击“重启并连接”'
        : state.network.phase === 'disabled'
          ? (navigator.language.toLowerCase().startsWith('zh') ? '内网已关闭，使用直接连接' : 'Private network off; using direct connection')
        : !state.network.hasAuthKey
          ? '尚未配置密钥'
          : state.network.phase === 'online'
            ? '内网已连接'
            : state.network.phase === 'needs-approval'
              ? '等待管理员批准此设备'
              : state.network.phase === 'needs-login'
                ? '请打开内网登录页完成登录'
                : state.network.phase === 'connecting'
                  ? '正在连接内网'
                  : state.network.enabled ? '内网等待连接' : '密钥已保存，内网未启用'
    networkSave.disabled = busy
    networkRestart.disabled = busy || !state.network.hasAuthKey
    networkLogin.hidden = state.network.phase !== 'needs-login'
    networkLogin.disabled = busy
    networkAuthKey.disabled = busy
    networkReveal.disabled = busy
    folders.replaceChildren()
    if (!state.folders.length) {
      const empty = document.createElement('p')
      empty.className = 'empty'
      empty.textContent = '还没有接入本机目录'
      folders.appendChild(empty)
    }
    for (const folder of state.folders) {
      const row = document.createElement('article')
      row.className = 'folder'
      const details = document.createElement('div')
      const name = document.createElement('strong')
      name.textContent = folder.name
      const path = document.createElement('p')
      path.className = 'path'
      path.textContent = folder.root
      const status = document.createElement('p')
      status.className = folder.status === '已连接' ? 'online' : 'muted'
      status.textContent = folder.status + (folder.desktopControl ? ' · 可控制桌面' : '')
      details.append(name, path, status)
      const actions = document.createElement('div')
      actions.className = 'actions'
      const desktop = document.createElement('button')
      desktop.textContent = folder.desktopControl ? '关闭桌面控制' : '允许控制桌面'
      desktop.disabled = busy
      desktop.title = '允许 Agent 截取本机屏幕并操作鼠标键盘。截屏会拍到全部可见窗口，包括密码管理器和私人聊天；输入会进入当前焦点窗口。'
      // Enabling is confirmed by the main process, where a compromised renderer
      // cannot skip the dialog.
      desktop.onclick = () => { void act('desktop', { id: folder.id, enabled: !folder.desktopControl }) }
      const toggle = document.createElement('button')
      toggle.textContent = folder.enabled ? '断开' : '连接'
      toggle.disabled = busy
      toggle.onclick = () => { void act(folder.enabled ? 'disable' : 'enable', folder.id) }
      const remove = document.createElement('button')
      remove.textContent = '移除接入'
      remove.disabled = busy
      remove.onclick = () => { void act('remove', folder.id) }
      actions.append(desktop, toggle, remove)
      row.append(details, actions)
      folders.appendChild(row)
    }
  }
  async function act(action: string, value?: unknown): Promise<boolean> {
    if (busy) return false
    busy = true
    actionError = undefined
    render()
    try { render(await ipcRenderer.invoke('remote:action', action, value)); return true }
    catch (error) {
      actionError = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败'
      return false
    }
    finally { busy = false; render() }
  }
  for (const id of ['home', 'folders-page', 'reload', 'add', 'logout']) {
    element(id).addEventListener('click', () => { void act(id === 'folders-page' ? 'folders' : id) })
  }
  updateButton.addEventListener('click', () => {
    const phase = state?.update.phase
    const action = phase === 'available' ? 'download' : phase === 'downloaded' ? 'install' : 'check'
    void ipcRenderer.invoke('remote:update', action).catch(() => {
      updateButton.textContent = chinese ? '更新失败，重试' : 'Update failed. Retry'
    })
  })
  element('server-form').addEventListener('submit', event => { event.preventDefault(); void act('connect', { server: server.value.trim(), companion: companion.value.trim() }) })
  networkReveal.addEventListener('click', () => {
    const reveal = networkAuthKey.type === 'password'
    networkAuthKey.type = reveal ? 'text' : 'password'
    networkReveal.textContent = reveal ? '隐藏' : '显示'
  })
  networkForm.addEventListener('submit', event => {
    event.preventDefault()
    const authKey = networkAuthKey.value.trim()
    if (!authKey) {
      actionError = '请先输入内网预授权密钥'
      render()
      networkAuthKey.focus()
      return
    }
    void act('network-save', authKey).then(saved => {
      if (!saved) return
      networkSaved = true
      networkAuthKey.value = ''
      render()
    })
  })
  networkRestart.addEventListener('click', () => { void act('network-restart') })
  networkLogin.addEventListener('click', () => { void act('network-login') })
  ipcRenderer.on('remote:changed', (_event, next: RemoteState) => render(next))
  ipcRenderer.on('remote:focus-network', () => {
    networkCard.scrollIntoView({ behavior: 'smooth', block: 'center' })
    networkAuthKey.focus()
  })
  void ipcRenderer.invoke('remote:state').then(render)
})
