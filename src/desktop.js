window.__ModuleLoader__.load({
  id: 'dsh-plugin-ai-steward',
  factory(require) {
    const React = require('react')
    async function request(action, args, signal) {
      const res = await fetch('/api/dsh-plugin-ai-steward/' + action, {
        method: 'POST', credentials: 'same-origin', redirect: 'error',
        headers: { 'content-type': 'application/json', 'x-ai-steward': '1' },
        body: JSON.stringify(args), signal
      })
      const data = await res.json()
      if (!res.ok || !data.ok) throw Error(data.error)
      return data
    }
    function Panel() {
      const ref = React.useRef(null)
      React.useEffect(() => mount(ref.current, request), [])
      return React.createElement('div', { ref, style: {
        height: '100%', width: '100%', minWidth: 0, minHeight: 0, overflow: 'hidden'
      } })
    }
    function Library({ size = 16 }) {
      return React.createElement('svg', { width: size, height: size, viewBox: '0 0 20 20',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' },
        React.createElement('path', { d: icons.library }))
    }
    function apply(ctx) {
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
