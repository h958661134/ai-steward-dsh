const icons = {
  library: 'M2 3h4v14H2zM6 3h4v14H6zM11 4l4-1 3 13-4 1zM3 6h2M7 14h2',
  inbox: 'M2 11l3-7h10l3 7v5H2zM2 11h5l1 2h4l1-2h5',
  review: 'M4 2h9l3 3v13H4zM7 7h5M7 12l2 2 4-4',
  search: 'M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0M13 13l4 4',
  right: 'M8 5l5 5-5 5', down: 'M5 8l5 5 5-5', back: 'M12 5l-5 5 5 5',
  repo: 'M4 15V4q0-2 2-2h10v12H6a2 2 0 0 0 0 4h2m8-4v4h-2m-4-2v3l1-1 1 1v-3M7 5h5',
  folder: 'M2 5q0-1 1-1h5l2 2h7q1 0 1 1v8q0 1-1 1H3q-1 0-1-1z',
  collapse: 'M6 3h11v11M3 6h11v11H3zM6 11.5h5',
  copy: 'M7 7h10v10H7zM4 13H3V3h10v1',
  reload: 'M16 8a6.5 6.5 0 1 0-.4 5M16 3v5h-5',
  menu: 'M2 3h16v14H2zM8 3v14',
  close: 'M5 5l10 10m0-10L5 15',
  sort: 'M3 5h8M3 10h6M3 15h4M14 4v12m-3-3 3 3 3-3',
  up: 'M5 12l5-5 5 5',
  tick: 'M3 10l5 5 9-10',
  doc: 'M4 2h8l4 4v12H4zM12 2v5h4M7 10h6M7 13h4',
  link: 'M8 6l2-2a4 4 0 0 1 6 6l-2 2M6 8l-2 2a4 4 0 0 0 6 6l2-2M7 13l6-6',
  bug: 'M5 8h10v4a5 5 0 0 1-10 0zM7 8V6a3 3 0 0 1 6 0v2M5 10H2m13 0h3M5 8 2 5m13 3 3-3M6 15l-3 2m11-2 3 2M10 12v4',
  code: 'M6 6l-4 4 4 4m8-8 4 4-4 4M12 3 8 17',
  design: 'M10 2l8 8-8 8-8-8zM6 10h8',
  verify: 'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M6 10l3 3 5-6',
  box: 'M2 5l8-3 8 3v10l-8 3-8-3zM2 5l8 3 8-3M10 8v10'
}
const icon = key => '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="' + icons[key] + '"/></svg>'
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch])
const tool = (key, label, glyph = key) => '<button class="tool" data-act="' + key +
  '" title="' + label + '" aria-label="' + label + '">' + icon(glyph) + '</button>'
const names = ['经验库', '待确认', '白盒自评']
const failures = {
  INVALID_LIBRARY: '经验库未初始化或格式异常', DENIED: '请求被拒绝', BUSY: '核心繁忙',
  ACCESS_DENIED: '无权读取经验库', TIMEOUT: '读取超时', NOT_FOUND: '条目已移除',
  INCOMPATIBLE: '核心版本不兼容', CLI_FAILED: 'Python 调用失败', RELOCATING: '目录移动未完成'
}

function mount(host, api, standalone = false) {
  const root = host.shadowRoot || host.attachShadow({mode:'open'})
  root.innerHTML = `<style>${css}</style>
    <div class="app">
      <header><label>${icon('search')}<input type="search" aria-label="搜索" maxlength="240" placeholder="搜索经验、仓库或来源" autocomplete="off"><kbd>Ctrl + K</kbd></label></header>
      <main><nav></nav>
        <section><div class="bar listbar">${tool('menu','目录')}<b></b><small></small>
          ${tool('sort','切换日期顺序')}${tool('reload','刷新')}</div>
          <div class="rows" role="listbox" aria-label="条目" tabindex="0"></div></section>
        <article tabindex="-1"></article>
      </main>
      <footer></footer>
    </div>`
  const $ = s => root.querySelector(s)
  const app = $('.app'), input = $('input'), rows = $('.rows'), article = $('article')
  let page = 0, filters = {}, branches = [], groups = [], items = [], index = 0
  let meta = {}, ascending = false, active = null, request, detail, timer, delay
  const open = new Set()
  let first = true
  let terms = []
  function highlight(text) {
    const value = String(text)
    if (!terms.length) return esc(value)
    const re = new RegExp('(' + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'igu')
    return value.split(re).map((part,i) => i%2 ? '<mark>'+esc(part)+'</mark>' : esc(part)).join('')
  }
  const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b)
  const title = () => Object.values(filters).join(' / ') || (page ? names[page] : '全部经验')
  const message = error => '<div class="empty" role="alert">' +
    (failures[error.message] || '读取失败') + '<button data-act="reload">重试</button></div>'
  function status() {
    $('footer').innerHTML = icon('folder') + '<span title="' + esc(meta.root) + '">' +
      esc(meta.root || '—') + '</span><span>' + (meta.total ?? '—') + ' 条</span><span>核心 ' +
      esc(meta.version || '—') + '</span>'
  }
  function navigation() {
    branches = []
    const fields = meta.layout === 'task-first' ? ['task','project','sub'] : ['project','task','sub']
    function branch(group, parent, depth) {
      if (depth === fields.length) return ''
      const field = fields[depth], buckets = new Map()
      for (const g of group) {
        if (!g[field]) continue
        if (!buckets.has(g[field])) buckets.set(g[field], [])
        buckets.get(g[field]).push(g)
      }
      let html = ''
      for (const [label, children] of buckets) {
        const path = {...parent, [field]:label}, key = JSON.stringify(path)
        const id = branches.push(path) - 1
        const expandable = children.some(g => g[fields[depth + 1]])
        if (first && (id === 0 || depth === 1 && id === 1)) open.add(key)
        const expanded = open.has(key)
        const count = children.reduce((n,g) => n + g.count, 0)
        html += `<div class="branch ${!page && equal(filters,path) ? 'current':''}" style="--depth:${depth}">
          ${expandable ? '<button aria-label="展开或折叠 ' + esc(label) + '" aria-expanded="' + expanded +
            '" data-fold="' + id + '">' + icon(expanded?'down':'right') + '</button>' : '<i></i>'}
          <button data-folder="${id}" title="${esc(label)}">${icon(field === 'project' ? 'repo':'folder')}
          <span>${esc(label === '_global' ? '全局' : label)}</span><small>${count}</small></button></div>`
        if (expanded) html += branch(children,path,depth+1)
      }
      return html
    }
    const nav = $('nav'), scroll = nav.scrollTop
    nav.innerHTML = '<div class="return">' + tool('back','返回列表') + esc(title()) + '</div><div class="navset">' + names.map((name,i) =>
      `<button data-page="${i}" class="${page===i && !Object.keys(filters).length ? 'current':''}">
      ${icon(['library','inbox','review'][i])}${name}<small>${i && !standalone ? '样例' : i === 1 ? queues[i].length:''}</small></button>`
    ).join('') + '</div><div class="treehead">' + (fields[0]==='task'?'任务':'代码仓') +
      tool('collapse','全部折叠') + '</div>' + branch(groups,{},0)
    if (groups.length) first = false
    nav.scrollTop = scroll
  }

  function renderList() {
    $('.listbar b').textContent = title()
    $('.listbar small').textContent = items.length
    $('.listbar [data-act=sort]').classList.toggle('asc', ascending)
    rows.innerHTML = items.map((r,i) => {
      const glyph = ({排障:'bug',验证:'verify',设计:'design',研发:'code'})[r.task] || 'doc'
      return `<div role="option" aria-selected="${i===index}" id="row${i}" data-row="${i}" title="${esc(r.title)}">
        ${icon(glyph)}<span>${highlight(r.title)}</span><small>${highlight(page?r.task:r.project)}</small>
        <time title="${esc(r.date)}">${esc(r.date.slice(5))}</time></div>`
    }).join('') || '<div class="empty">暂无条目</div>'
    select(index)
  }
  function select(i, reveal=false, defer=false) {
    clearTimeout(delay)
    detail?.abort()
    if (!items.length) {
      rows.removeAttribute('aria-activedescendant')
      article.innerHTML = ''
      return
    }
    $('#row'+index)?.setAttribute('aria-selected','false')
    index = Math.min(items.length - 1, Math.max(0, i))
    const node = $('#row'+index)
    node.setAttribute('aria-selected','true')
    rows.setAttribute('aria-activedescendant', node.id)
    node.scrollIntoView({block:'nearest'})
    if (reveal) {
      app.dataset.pane = 'detail'
      article.focus({preventScroll:true})
    }
    active = null
    article.innerHTML = ''
    article.scrollTop = 0
    const controller = detail = new AbortController()
    async function show() {
      try {
        const r = items[index]
        const data = page ? r : (await api('detail',{id:r.id},controller.signal)).entry
        if (controller.signal.aborted) return
        active = data
        renderDetail(data)
      } catch (e) {
        if (!controller.signal.aborted) article.innerHTML = message(e)
      }
    }
    if (defer) delay = setTimeout(show,110)
    else show()
  }

  function renderDetail(r) {
    const status = ({confirmed:'已确认',auto:'自动归档',stale:'已过期',merged:'已合并'})[r.status]
    const fields = [['代码仓',r.project],['分类',[r.task,r.sub].filter(Boolean).join(' / ')],
      ['归档日期',r.date],['状态',status]]
    const source = (glyph, text) => `<div class="source">${icon(glyph)}<code>${highlight(text)}</code>${tool('cite','复制来源','copy')}</div>`
    const body = r.body.split(/\n{2,}/).map(part =>
      '<p>' + highlight(part).replace(/^(复现条件|验证结果|原文 \d+|合并稿|当前目录|目标目录|自评原文|缺失|核对结果)\n/, '<strong>$1</strong>') + '</p>'
    ).join('')
    article.innerHTML = `<div class="bar">${tool('back','返回列表')}<span class="id">${esc(r.id)}</span>
      ${tool('copy','复制条目')}${tool('prev','上一条','up')}${tool('next','下一条','down')}</div>
      <div class="content">
        <h2>${highlight(r.title)}</h2>
        <dl>${fields.filter(([,v]) => v).map(([k,v])=>'<dt>'+k+'</dt><dd>'+highlight(v)+'</dd>').join('')}</dl>
        <div class="body">${body}</div>
        <h3>来源</h3>${source('link',r.source)}${r.evidence.map(s=>source('code',s)).join('')}
        ${r.path ? source('doc',r.path):''}
        ${page ? '<div class="actions"><button disabled>'+(page===1?'确认整批':'采纳')+'</button><button disabled>退回</button></div>':''}
      </div>`
    $('[data-act=prev]').disabled = !index
    $('[data-act=next]').disabled = index === items.length - 1
  }

  async function refresh(tree=false, reveal=false) {
    clearTimeout(timer)
    clearTimeout(delay)
    request?.abort()
    detail?.abort()
    const controller = request = new AbortController()
    const signal = controller.signal
    index = 0
    items = []
    app.dataset.pane = 'list'
    $('[data-act=sort]').disabled = true
    $('.listbar b').textContent = title()
    $('.listbar small').textContent = ''
    rows.innerHTML = '<div class="empty">读取中…</div>'
    article.innerHTML = ''
    try {
      if (!page && (tree || !meta.version)) {
        const data = await api('tree',{},signal)
        if (signal.aborted) return
        meta = data
        groups = meta.groups
        navigation()
        status()
      }
      const text = input.value.trim()
      const result = page ? queues[page].filter(r => Object.values(r).join(' ').includes(text)) :
        (await api('search',{...filters,text},signal)).items
      if (signal.aborted) return
      terms = text.split(/\s+/).filter(Boolean)
      items = ascending ? [...result].reverse() : result
      $('[data-act=sort]').disabled = items.length < 2
      renderList()
      if (reveal && items.length) {
        app.dataset.pane = 'detail'
        article.focus({preventScroll:true})
      }
    } catch (e) {
      if (!signal.aborted) rows.innerHTML = message(e)
    }
  }

  function switchTo(i, path={}) {
    if (page!==i) input.value = ''
    page = i
    input.placeholder = ['搜索经验、仓库或来源','搜索待确认','搜索白盒自评'][page]
    filters = path
    navigation()
    refresh()
    rows.focus()
  }

  app.onclick = async e => {
    const el = e.target.closest('button,[data-row]')
    if (!el || el.disabled) return
    const {page:p,folder,fold,row,act} = el.dataset
    if (p !== undefined) return switchTo(+p)
    if (folder !== undefined) {
      open.add(JSON.stringify(branches[folder]))
      return switchTo(0,branches[folder])
    }
    if (fold !== undefined) {
      const key = JSON.stringify(branches[fold])
      open.has(key) ? open.delete(key) : open.add(key)
      navigation()
      return
    }
    if (row !== undefined) return select(+row,true)
    if (act === 'collapse') { open.clear(); navigation() }
    if (act === 'reload') refresh(true)
    if (act === 'menu') { app.dataset.pane = 'tree'; $('nav button')?.focus() }
    if (act === 'back') { app.dataset.pane = 'list'; rows.focus(); $('#row'+index)?.scrollIntoView({block:'nearest'}) }
    if (act === 'prev' || act === 'next') select(index + (act==='next'?1:-1),true)
    if (act === 'sort') {
      ascending = !ascending
      items.reverse()
      index = 0
      renderList()
      rows.focus()
    }
    if ((act === 'copy' || act === 'cite') && active) {
      try {
        await navigator.clipboard.writeText(act === 'cite' ? el.previousElementSibling.textContent :
          [active.title,active.body,active.source,...active.evidence].join('\n'))
        el.innerHTML = icon('tick')
        setTimeout(()=>el.innerHTML=icon('copy'),1300)
      } catch { el.textContent = '失败' }
    }
  }

  input.oninput = () => {
    clearTimeout(timer)
    request?.abort()
    timer = setTimeout(()=>refresh(),160)
  }
  async function keyboard(e) {
    if (e.isComposing || !host.isConnected || !host.clientWidth) return
    const k = e.key
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase()==='k') {
      input.focus()
      input.select()
    } else if (e.ctrlKey || e.metaKey || e.altKey || (e.target !== host && e.target !== document.body)) return
    else if (k === 'Escape') {
      if (app.dataset.pane !== 'list') app.dataset.pane='list'
      else if (input.value) { input.value=''; refresh() }
      rows.focus()
      $('#row'+index)?.scrollIntoView({block:'nearest'})
    } else if (root.activeElement===input && !['ArrowUp','ArrowDown','Enter'].includes(k)) return
    else if (k==='Enter' && root.activeElement?.tagName==='BUTTON') return
    else if (k==='Enter' && root.activeElement===input) {
      e.preventDefault()
      e.stopPropagation()
      await refresh(false,true)
      return
    }
    else if (k==='Enter') select(index,true)
    else if (['j','k','ArrowDown','ArrowUp'].includes(k)) {
      if (app.dataset.pane === 'tree') app.dataset.pane = 'list'
      if (app.dataset.pane !== 'detail' || host.clientWidth >= 740) rows.focus()
      select(index + (k==='j' || k==='ArrowDown' ? 1:-1),false,true)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  window.addEventListener('keydown',keyboard,true)
  navigation()
  status()
  refresh(true)
  return () => {
    window.removeEventListener('keydown',keyboard,true)
    request?.abort()
    detail?.abort()
    clearTimeout(timer)
    clearTimeout(delay)
    app.onclick = null
    root.replaceChildren()
  }
}
