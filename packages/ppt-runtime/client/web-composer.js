const WEB_COMPOSER_CSS = `
.dsh-ppt-web-dialog { width:min(760px, 100%); max-height:100% }
.dsh-ppt-web-content,
.dsh-ppt-web-content > :has(> .dsh-ppt-web-gallery) { min-height:0 }
.dsh-ppt-web-gallery { min-width:0; min-height:0; overflow:auto }
.dsh-ppt-web-dialog [data-placement="web"] { padding:0 }
.dsh-ppt-web-dialog [data-office-ppt-template-panel] {
  position:static; transform:none; width:100%; height:auto; max-height:none; margin:0; overflow:visible
}
.dsh-ppt-web-dialog [data-office-ppt-template-viewport] { padding:0; overflow:visible }
.dsh-ppt-web-dialog [data-personal-template-library] { min-width:0 }
.dsh-ppt-web-dialog [data-personal-template-grid] { min-width:0 }
.dsh-ppt-web-dialog [data-placement="web"] [role="tablist"] { max-width:100% }
.dsh-ppt-web-control { display:flex; flex-wrap:wrap; align-items:center; gap:8px; min-width:0 }
.dsh-ppt-web-trigger {
  display:inline-flex; align-items:center; gap:6px; min-height:30px; padding:4px 8px;
  border:1px solid var(--dsw-alias-border-l2-darkmode-thin); border-radius:var(--dsw-radius-sm);
  background:transparent; color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; cursor:pointer
}
.dsh-ppt-web-trigger[aria-pressed="true"] {
  background:var(--dsw-alias-state-business-primary); color:var(--dsw-alias-label-primary-foreground)
}
.dsh-ppt-web-trigger:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary); outline-offset:2px }
.dsh-ppt-web-selection { margin:0; min-width:0; overflow-wrap:anywhere; color:var(--dsw-alias-label-secondary) }
@media (hover:hover) {
  .dsh-ppt-web-trigger:not([aria-pressed="true"]):hover { background:var(--dsw-alias-interactive-bg-hover) }
}
@media (max-width:560px) {
  .dsh-ppt-web-dialog [data-personal-template-grid],
  .dsh-ppt-web-dialog [data-office-ppt-template-viewport] .${OfficePptHero_module_css_default.templateGrid} { grid-template-columns:repeat(2,minmax(0,1fr)) }
}
@media (pointer:coarse) {
  .dsh-ppt-web-trigger { min-height:36px }
  .dsh-ppt-web-dialog input:not([type="file"]), .dsh-ppt-web-dialog textarea { font-size:16px }
}
`

/** One chooser uses the current Web modal and the existing catalog and import views. */
function WebPptControl({ sessionId, client, mode, t }) {
  const h = react.createElement
  const [open, setOpen] = react.useState(false)
  const state = useMode(mode, sessionId)
  const selected = state.activeMode === 'ppt' ? state.templates.find(template => template.id === state.selectedId) : undefined
  const changeMode = () => selectPresentationMode(client, mode, sessionId, state.activeMode === 'ppt' ? null : 'ppt')
  const Modal = _deepseek_ai_dsh_client_ui_primitives.Modal
  return h('div', { className: 'dsh-ppt-web-control' },
    h('button', {
      type: 'button', className: 'dsh-ppt-web-trigger', 'aria-haspopup': 'dialog', 'aria-expanded': open,
      'aria-pressed': state.activeMode === 'ppt', onClick: () => setOpen(true), 'data-dsh-ppt-web': '',
    }, h(DesktopPptIcon), t('mode.label')),
    selected && h('span', { className: 'dsh-ppt-web-selection', role: 'status' }, selected.name),
    state.error && !open && h('span', { role: 'alert' }, state.error),
    h(Modal, {
      open, onClose: () => setOpen(false), title: t('templates.title'), closeLabel: t('personal.close'),
      className: 'dsh-ppt-web-dialog', contentClassName: 'dsh-ppt-web-content',
      onKeyDownCapture(event) {
        if (event.key === 'Escape' && event.target.closest('dialog[open]') !== null) event.stopPropagation()
      },
      footer: h('button', { type: 'button', className: 'dsh-ppt-web-trigger', onClick: changeMode, disabled: state.loading },
        t(state.activeMode === 'ppt' ? 'web.disable' : 'web.enable')),
    }, open && h('div', { className: 'dsh-ppt-web-gallery' },
      h(OfficePptChooser, { client, mode, sessionId, t, placement: 'web' }))))
}

/** Bind the pre-session chooser and the transcript composer to the same state store. */
function applyWebComposer(ctx) {
  const mode = new OfficePptHeroStore()
  let draftScope
  const t = ctx.locale.bind(NS)
  const clients = new Map()
  const bootstrapSessions = new Set()
  const clientFor = sessionId => {
    if (!draftScope) draftScope = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
    const key = modeKey(sessionId)
    if (!clients.has(key)) clients.set(key, createOfficePptClient(ctx.connection.rpc, sessionId, { t, draftScope }))
    return clients.get(key)
  }

  function Bootstrap(props) {
    const sessionId = props.activeSessionId
    react.useLayoutEffect(() => {
      if (sessionId === undefined) return
      bootstrapSessions.add(sessionId)
      if (mode.snapshot(undefined).activeMode === 'ppt') mode.adopt(sessionId, clientFor(sessionId)).catch(() => {})
      return () => bootstrapSessions.delete(sessionId)
    }, [sessionId])
    return react.createElement(WebPptControl, { mode, client: clientFor(sessionId), sessionId, t: props.t })
  }

  function SessionDock(props) {
    if (props.session.blank) return null
    return react.createElement(WebPptControl, { mode, client: clientFor(props.sessionId), sessionId: props.sessionId, t: props.t })
  }

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-ppt-web: dictionaries')
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.pluginCss = 'dsh-ppt-web'
    style.textContent = WEB_COMPOSER_CSS
    document.head.appendChild(style)
    return () => style.remove()
  }, 'dsh-ppt-web: chooser layout')
  ctx.on('connection/reset', () => {
    for (const key of mode.states.keys()) mode.bump(key)
    mode.states.clear()
    mode.adopted?.clear()
    for (const key of mode.listeners.keys()) mode.notify(key)
  })
  ctx.on('conversation/prepare-send', async sessionId => {
    if (bootstrapSessions.has(sessionId)) await mode.adopt(sessionId, clientFor(sessionId))
    await clientFor(sessionId).settleSelection()
  })
  ctx.slots.inject('conversation.input.bootstrap', () => ctx.slots.register({
    name: 'conversation.input.bootstrap', id: 'dsh-ppt-web', order: 20, locale: NS,
  }, Bootstrap))
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: 'dsh-ppt-web', order: 20, locale: NS,
  }, SessionDock))
}
