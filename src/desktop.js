window.__ModuleLoader__.load({
  id: 'dsh-plugin-ai-steward',
  factory(require) {
    const React = require('react')
    // The desktop runtime exposes ui-primitives alongside React. Older web
    // compositions can use the same shadow-root controls as the preview.
    let Button
    try { ({ Button } = require('@deepseek-ai/dsh-client-ui-primitives')) } catch {}
    async function request(action, args, signal) {
      const res = await fetch('/api/dsh-plugin-ai-steward/' + action, {
        method: 'POST', credentials: 'same-origin', redirect: 'error',
        headers: { 'content-type': 'application/json', 'x-ai-steward': '1' },
        body: JSON.stringify(args), signal
      })
      const data = await res.json()
      if (!res.ok || !data.ok) throw Object.assign(Error(data.error), { core: data.core })
      return data
    }
    let currentSession
    function quote(text) {
      const binding = currentSession?.getSnapshot()
      return binding?.props?.inputActions?.insertQuote?.(text) === true
    }
    function Panel() {
      const ref = React.useRef(null)
      const [page,setPage] = React.useState(0)
      const bridge = React.useRef({ setPage, quote })
      React.useEffect(() => mount(ref.current, request, false, bridge.current), [])
      const pages = Button && React.createElement('div', {
        slot:'pages', role:'group', 'aria-label':'AI 管家',
        style:{display:'flex',gap:2,alignItems:'center',flexShrink:0}
      }, names.map((label,i) => React.createElement(Button,{
        key:i, size:'sm', variant:'ghost', 'aria-pressed':page===i,
        style:{fontSize:13,paddingInline:7,fontWeight:page===i?600:400,
          background:page===i?'var(--dsw-alias-interactive-bg-hover)':undefined},
        onClick:() => bridge.current.switchPage?.(i)
      },label)))
      return React.createElement('div', { ref, style: {
        height: '100%', width: '100%', minWidth: 0, minHeight: 0, overflow: 'hidden'
      } }, pages)
    }
    function Library({ size = 16 }) {
      return React.createElement('svg', { width: size, height: size, viewBox: '0 0 20 20',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' },
        React.createElement('path', { d: icons.library }))
    }
    function apply(ctx) {
      ctx.inject?.(['uiSession'], scoped => {
        currentSession = scoped.uiSession.adapter.current
        return () => { currentSession = undefined }
      })
      ctx.inject?.(['shortcuts'], scoped => {
        scoped.effect(() => scoped.shortcuts.register({
          id: 'steward.open', label: () => '打开 AI 管家', aliases: ['steward', '经验库'],
          defaults: {}, regions: ['page','editable'], modals: [],
          resolve: () => ({ status: 'handled', run: () => scoped.layout.selectPanel('ai-steward') })
        }), 'ai-steward: open panel')
      })
      for (const [slot, options, component] of [
        ['main', { key: 'ai-steward' }, Panel],
        ['sidebar.panellist', { id: 'ai-steward', order: 26, label: () => 'AI 管家' }, Library]
      ]) {
        ctx.effect(() => ctx.slots.inject(slot, () =>
          ctx.slots.register({ name: slot, ...options }, component)), 'ai-steward: ' + slot)
      }
    }
    return { inject: ['slots', 'layout'], apply }
  }
})
