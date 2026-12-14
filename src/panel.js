const icons = {
  plus: 'M4 10h12M10 4v12', minus: 'M4 10h12', focus: 'M3 8V3h5M12 3h5v5M17 12v5h-5M8 17H3v-5',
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
const icon = key => glyphs[key] || '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="' + icons[key] + '"/></svg>'
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch])
const tool = (key, label, glyph = key) => '<button class="tool Button-button Button-ghost Button-sm" data-act="' + key +
  '" title="' + label + '" aria-label="' + label + '">' + icon(glyph) + '</button>'
const names = ['经验手册', '待确认', '白盒自评']
const failures = {
  STALE: '批次或来源已变更，请刷新并核对手册',
  INVALID_LIBRARY: '经验库未初始化或格式异常', DENIED: '请求被拒绝', BUSY: '核心繁忙',
  ACCESS_DENIED: '无权读取经验库', TIMEOUT: '读取超时', NOT_FOUND: '条目已移除',
  INCOMPATIBLE: '核心版本不兼容', CLI_FAILED: 'Python 调用失败', RELOCATING: '目录移动未完成'
}

const sections = [
  ['trigger','现象与触发条件'],['cause','根因'],['steps','解决步骤'],
  ['verify','怎样验证'],['pitfall','踩过的坑'],['scope','适用范围与版本']
]
function pageText(r) {
  return [r.title,r.summary,...sections.map(([k,name]) => name + '\n' +
    (k==='steps' ? r.steps.map((s,i) => (i+1)+'. '+s).join('\n') : r[k])),
    '出现次数\n'+r.count+' 次','来源会话\n'+r.sources.map(s=>s.source).join('\n')].join('\n\n')
}

function pendingRows(data) {
  return data.batches.map(b => {
    const merge = b.kind === 'merge'
    const body = merge ? b.groups.map((g, n) => [
      '第 ' + (n+1) + ' 组　' + g.title,
      ...g.originals.map((r,i) => r ? '原文 ' + (i+1) + '\n' + r.project + ' / ' + r.title +
        '\n' + r.body + '\n' + r.id + ' · ' + r.source + '\n' + r.evidence.join('\n') : '原文已移除'),
      '合并稿\n' + g.title + '\n' + g.body
    ].join('\n\n')).join('\n\n') : [
      ...Object.entries(b.changes).map(([id,parts]) => id + '　' + parts.filter(Boolean).join(' / ')),
      ...b.moves.map(m => m.title + '\n原目录　' + m.from + '\n新目录　' + m.to)
    ].join('\n\n')
    const task = merge ? '合并' : '目录调整'
    return { id:b.batch, task, type:task, body, source:data.root, evidence:[], date:'',
      title:merge ? '合并 ' + b.groups.length + ' 组经验' : '调整 ' + Object.keys(b.changes).length + ' 条分类',
      stale:b.stale, kind:b.kind, library:data.library }
  })
}


// Group by stable title, regardless of the current filter or sort order.
function groupTopics(items) {
  const groups = new Map()
  items.forEach((item,i) => {
    const name = item.sub || item.task || '未分类'
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push(i)
  })
  return [...groups]
}
function weight(n) {
  return [0,0,5,14,37,56,78][Math.max(0,Math.min(n,6))]
}
function coreStatus(core) {
  const source = core.source === 'installed' ? '已装 skill' : '插件内置'
  const reason = core.incompatible ? '（已装版本不兼容：' + core.incompatible + '）' : ''
  return '核心 ' + core.version + ' · ' + source + reason
}

function mount(host, requestCore, standalone = false, bridge) {
  let currentCore
  async function api(action, args, signal) {
    function update(core) {
      if (!core || signal?.aborted) return
      currentCore = core
      status()
    }
    try {
      const result = await requestCore(action, args, signal)
      update(result.core)
      return result
    } catch (error) {
      update(error.core)
      throw error
    }
  }
  const root = host.shadowRoot || host.attachShadow({mode:'open'})
  root.innerHTML = `<style>${css}</style>
    <div class="app" data-pane="list" data-view="wall" data-page="0">
      <header>
        ${logo}
        <slot name="pages"><div class="pages">${names.map((s,i)=>'<button data-page="'+i+'">'+s+'</button>').join('')}</div></slot>
        <div class="SegmentedControl-control" role="group" aria-label="手册视图" style="--dsh-segment-count:2">
          <i class="SegmentedControl-indicator"></i>
          <button class="SegmentedControl-tab" data-act="wall">${icon('wall')}主题卡片墙</button>
          <button class="SegmentedControl-tab" data-act="list">${icon('list')}列表与详情</button>
        </div>
        <button class="command Button-button Button-sm Button-outline" data-act="command" aria-label="搜索或执行命令">
          ${icon('search')}<span>搜索或执行命令</span><kbd>Ctrl K</kbd></button>
        ${standalone?tool('theme','切换明暗主题','moon'):''}
      </header>
      <div class="filterbar">
        ${tool('menu','目录与分类','menu')}
        <div class="projects"></div><span class="queue-title"></span>
        <button class="hot-filter" data-act="hot" title="仅显示出现至少 4 次的手册">${icon('filter')}仅看高频</button>
        <button class="query" data-act="clear" title="清空搜索" hidden></button>
        <span class="spacer"></span>
        <span class="sample"></span>
        ${tool('sort','切换排序方向')}${tool('reload','刷新')}
      </div>
      <nav hidden></nav>
      <main>
        <div class="rows" role="listbox" aria-label="条目" tabindex="0"></div>
        <article tabindex="-1"></article>
      </main>
      <footer>
        <div class="location"></div><div class="spacer"></div>
        <span class="hint"><kbd>J</kbd> <kbd>K</kbd> 切换手册　<kbd>V</kbd> 切换视图</span>
        <div class="pod">${tool('minus','缩小')}<button class="percent" data-act="original" title="原始大小"></button>
          ${tool('plus','放大')}${tool('fit','适应窗口','focus')}</div>
      </footer>
      <dialog aria-label="命令面板">
        <label class="SearchField-field">${icon('search')}<input class="SearchField-input" type="search" aria-label="搜索" maxlength="240" autocomplete="off" autofocus>
          <button data-act="dismiss"><kbd>Esc</kbd></button></label>
        <div class="choices"></div>
        <div class="help"><kbd>↑ ↓</kbd> 选择<span class="spacer"></span><kbd>Enter</kbd> 执行</div>
      </dialog>
    </div>`
  const $ = s => root.querySelector(s), all = s => [...root.querySelectorAll(s)]
  const app = $('.app'), input = $('input'), rows = $('.rows'), article = $('article'), dialog = $('dialog')
  let page = 0, filters = {}, branches = [], groups = [], items = [], index = 0
  let meta = {}, ascending = false, active = null, request, detail, timer, delay
  const open = new Set(), colors = new Map()
  let first = true, terms = [], writing = false, disposed = false, notice = ''
  let view = 'wall', hot = false, zoom = null, selected = false, results = [], query = ''
  let commandIndex = 0, commands = [], lookup, drag
  const wall = () => !page && view === 'wall'
  const topicName = r => r.sub || r.task || '未分类'
  function color(r) {
    if (page) return page===1 ? (r.stale ? 2 : 3) : (r.task==='已核对'?3:4)
    const name = topicName(r)
    if (!colors.has(name)) colors.set(name,colors.size%6)
    return colors.get(name)
  }
  function syncView() {
    app.dataset.page = page
    app.dataset.view = wall()?'wall':'list'
    $('.SegmentedControl-control').style.setProperty('--dsh-segment-index',wall()?0:1)
    for (const el of all('.SegmentedControl-tab')) el.setAttribute('aria-selected',String(el.dataset.act===view))
    for (const el of all('[data-page]')) el.setAttribute('aria-pressed',String(+el.dataset.page===page))
    $('.hot-filter').setAttribute('aria-pressed',String(hot))
    $('.queue-title').textContent=page===1?'批次核对':page===2?'自评记录':''
    $('.sample').textContent = page && (page===2||standalone)?'只读样例':''
    $('.query').hidden = !query
    $('.query').textContent = query+' ×'
    input.placeholder = ['搜索问题、结论、步骤或仓库','搜索待确认','搜索白盒自评'][page]
    bridge?.setPage(page)
  }

  function highlight(text) {
    const value = String(text)
    if (!terms.length) return esc(value)
    const re = new RegExp('(' + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'igu')
    return value.split(re).map((part,i) => i%2 ? '<mark>'+esc(part)+'</mark>' : esc(part)).join('')
  }
  const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b)
  const title = () => Object.values(filters).join(' / ') || (page ? names[page] : '全部手册')
  const message = error => '<div class="empty" role="alert">' +
    (failures[error.message] || '读取失败') + '<button data-act="reload">重试</button></div>'
  function status() {
    const label = currentCore ? coreStatus(currentCore) : '核心 ' + (meta.version || '—')
    const tooltip = currentCore ? label + '\n' + currentCore.path : label
    $('.location').innerHTML = icon('folder') + '<span title="' + esc(meta.root) + '">' + esc(meta.root || '—') +
      '</span><code>' + items.length + ' / ' + (page?results.length:(meta.total??'—')) + '</code><small title="' +
      esc(tooltip) + '">' + esc(label) + '</small>'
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
    nav.innerHTML = '<div class="treehead">目录 ' + tool('collapse','全部折叠') + tool('hide','关闭目录','close') +
      '</div><button class="all" data-act="all">全部手册</button>'+branch(groups,{},0)
    const projects = [...new Set(groups.map(g=>g.project).filter(Boolean))]
    $('.projects').innerHTML = [null,...projects].map((s,i)=>{
      const path = s ? {project:s} : {}
      const id = branches.push(path)-1
      return '<button data-folder="'+id+'" aria-pressed="'+equal(filters,path)+'">'+esc(i?(s==='_global'?'全局':s):'全部主题')+'</button>'
    }).join('') + (filters.task || filters.sub ? '<button data-act="all" aria-pressed="true">'+esc(title())+' ×</button>':'')
    syncView()
    if (groups.length) first = false
    nav.scrollTop = scroll
  }


  function scale() {
    const board = $('.board')
    if (!board) return
    const w = rows.clientWidth, n = Math.max(1,Math.min(board.childElementCount,w<680?1:w<1090?2:3))
    board.style.gridTemplateColumns = 'repeat('+n+',354px)'
    const s = zoom ?? Math.min(1.12,w/(n*402+2),Math.max(.88,rows.clientHeight/650))
    board.style.zoom = s
    board.style.translate = 'none'
    $('.percent').textContent = Math.round(s*100)+'%'
    $('[data-act=minus]').disabled = s<=.5
    $('[data-act=plus]').disabled = s>=1.5
  }
  function renderList() {
    syncView()
    status()
    const sort = $('[data-act=sort]')
    sort.disabled = items.length<2 || (page===1 && !standalone)
    sort.classList.toggle('asc',ascending)
    sort.title = sort.ariaLabel = page ? '切换顺序' : ascending ? '按出现次数从高到低' : '按出现次数从低到高'
    const attrs = i => 'role="option" aria-selected="false" id="row'+i+'" data-row="'+i+'" data-g="'+color(items[i])+'"'
    function card(i) {
      const r = items[i]
      return `<div ${attrs(i)} class="card ${r.count>=4?'hot':''}" style="--weight:${weight(r.count)}%;--tilt:${[-.9,.35,.5,-.25,-.4,.6,.4,-.7,-.55,.4,.7,-.3][i%12]}deg">
        <b>${highlight(r.title)}</b><p>${highlight(r.summary)}</p><div class="meta"><span>${highlight(r.project)} · ${highlight(r.task)}</span>
        <span class="freq">${icon('link')}出现 <code>${esc(r.count)}</code> 次</span></div></div>`
    }
    function line(r,i) {
      const label = page ? r.stale?'已过期':r.task : r.count+' 次'
      const summary = page ? [r.project, r.kind==='merge'?'核对原文与合并稿':r.library?'核对目录变更':r.date].filter(Boolean).join(' · ') : r.summary
      return `<div ${attrs(i)} class="line" title="${esc(r.title+' · '+summary)}">
        <i></i><div><b>${highlight(r.title)}</b><p>${highlight(summary)}</p></div><small>${esc(label)}</small></div>`
    }
    let html
    if (wall()) {
      html = '<div class="board">'+groupTopics(items).map(([name,ids],j)=>{
        const g = color(items[ids[0]])
        return `<section class="group" data-g="${g}"><h2><span>${highlight(name)}</span></h2>${sticker(g,'w'+j)}${ids.map(card).join('')}</section>`
      }).join('')+'</div>'
    } else {
      html = items.map(line).join('')
    }
    const empty = !page && !meta.ready ? '还没有手册。请让 AI 管家重整经验手册，再刷新此页。' :
      query || hot ? '没有匹配的条目' : '暂无条目'
    rows.innerHTML = (notice ? '<div role="status">'+esc(notice)+'</div>' : '') +
      (items.length ? html : '<div class="empty">'+empty+(query||hot?'<button data-act="all">清除筛选</button>':'')+'</div>')
    notice = ''
    scale()
    select(index)
  }
  function changeView(next,reveal=false) {
    if (page) return
    view = next
    app.dataset.pane = reveal?'detail':'list'
    selected = true
    rows.scrollTop = 0
    renderList()
    ;(reveal?article:rows).focus({preventScroll:true})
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
    node.setAttribute('aria-selected',String(!wall()||selected))
    rows.setAttribute('aria-activedescendant', node.id)
    if (!wall() || selected) node.scrollIntoView({block:'nearest',inline:'nearest'})
    if (wall()) {
      active = null
      article.innerHTML = ''
      if (reveal) changeView('list',true)
      return
    }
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

  function renderPage(r) {
    article.dataset.g = color(r)
    const body = sections.map(([key,label]) =>
      '<section class="part"><h3>'+label+'</h3>' + (key==='steps' ?
        '<ol>'+r.steps.map(s=>'<li>'+highlight(s)+'</li>').join('')+'</ol>' : '<p>'+highlight(r[key])+'</p>')+'</section>'
    ).join('')
    const sources = r.sources.map((s,i)=>`<div class="citation">
      <div class="refline"><button data-source="${i}" aria-expanded="false">${icon('right')}<span>${esc(s.source)}</span>
        <time>${esc(s.date)}</time></button>${tool('cite','复制来源','copy')}</div>
      <div class="original" hidden></div></div>`).join('')
    article.innerHTML = `<div class="bar">${tool('back','返回列表')}<b>${esc(r.project+' / '+r.task+' / '+r.sub)}</b>${tool('wall','返回卡片墙','close')}
      ${tool('copy','复制手册页')}${tool('prev','上一条','up')}${tool('next','下一条','down')}</div>
      <div class="content lesson-body">${sticker(color(r),'d')}
        <h2>${highlight(r.title)}</h2>
        <div class="when">出现 ${r.count} 次 · 最近一次 ${esc(r.date)}</div>
        <div class="conclusion"><b>结论</b>${highlight(r.summary)}</div>${body}
        <details class="references"><summary>来源会话　<code>${r.sources.length}</code></summary>${sources}</details>
      </div>`
    $('[data-act=prev]').disabled = !index
    $('[data-act=next]').disabled = index === items.length - 1
  }

  async function toggleSource(el) {
    const target = el.closest('.citation').querySelector('.original')
    target.hidden = !target.hidden
    el.setAttribute('aria-expanded',String(!target.hidden))
    if (target.hidden || target.dataset.loaded) return
    const signal = detail.signal
    const ref = active.sources[+el.dataset.source]
    target.textContent = '读取中…'
    try {
      const {entry} = await api('source',{id:active.id,record:ref.id},signal)
      if (signal.aborted) return
      target.innerHTML = '<strong>'+esc(entry.title)+'</strong><p>'+esc(entry.body)+'</p>' +
        entry.evidence.map(v=>'<code>'+esc(v)+'</code>').join('')
      target.dataset.loaded = '1'
    } catch (err) {
      if (!signal.aborted) target.textContent = failures[err.message] || '暂时无法读取，收起后重试'
    }
  }

  function renderDetail(r) {
    if (!page) return renderPage(r)
    article.dataset.g = color(r)
    const status = ({confirmed:'已确认',auto:'自动归档',stale:'已过期',merged:'已合并'})[r.status]
    const fields = r.library ? [['状态',r.stale ? '已过期' : '待确认']] :
      [['代码仓',r.project],['分类',[r.task,r.sub].filter(Boolean).join(' / ')],
      ['归档日期',r.date],['状态',status]]
    const source = (glyph, text) => `<div class="source">${icon(glyph)}<code>${highlight(text)}</code>${tool('cite','复制来源','copy')}</div>`
    const body = r.body.split(/\n{2,}/).map(part =>
      '<p>' + highlight(part).replace(/^(复现条件|验证结果|原文 \d+|合并稿|当前目录|目标目录|自评原文|缺失|核对结果)\n/, '<strong>$1</strong>') + '</p>'
    ).join('')
    article.innerHTML = `<div class="bar">${tool('back','返回列表')}<span class="id">${esc(r.id)}</span>
      ${tool('copy','复制条目')}${tool('prev','上一条','up')}${tool('next','下一条','down')}</div>
      <div class="content">${sticker(color(r),'d')}
        <h2>${highlight(r.title)}</h2>
        <dl>${fields.filter(([,v]) => v).map(([k,v])=>'<dt>'+k+'</dt><dd>'+highlight(v)+'</dd>').join('')}</dl>
        <div class="body">${body}</div>
        <h3>来源</h3>${source('link',r.source)}${r.evidence.map(s=>source('code',s)).join('')}
        ${r.path ? source('doc',r.path):''}
        ${page ? '<div class="actions">' + (r.library ? r.stale ? '<button data-act="reload">重新读取</button>' :
          r.kind==='merge' ? '<button data-act="accept">合并整批</button><button data-act="reject">退回整批</button>' :
            '<button data-act="apply">应用目录调整</button>' :
          '<button disabled>'+(page===1?'确认整批':'采纳')+'</button><button disabled>退回</button>')+'</div>':''}
      </div>`
    $('[data-act=prev]').disabled = !index
    $('[data-act=next]').disabled = index === items.length - 1
  }


  async function refresh(tree=false, target=null) {
    clearTimeout(timer)
    clearTimeout(delay)
    request?.abort()
    detail?.abort()
    const controller = request = new AbortController()
    const signal = controller.signal
    index = 0
    selected=false
    active=null
    results=[]
    items = []
    app.dataset.pane = 'list'
    $('[data-act=sort]').disabled = true
    syncView()
    rows.innerHTML = '<div class="empty">读取中…</div>'
    article.innerHTML = ''
    try {
      if ((!page && !meta.version) || (page!==2 && tree)) {
        const data = await api('tree',{},signal)
        if (signal.aborted) return
        meta = data
        groups = meta.groups
        for (const group of groups) {
          const name=topicName(group)
          if (!colors.has(name)) colors.set(name,colors.size%6)
        }
        navigation()
        status()
      }
      const text = query
      const source = page===1 && !standalone ? pendingRows(await api('pending',{},signal)) : queues[page]
      const result = page ? source.filter(r => Object.values(r).join(' ').includes(text)) :
        (await api('search',{...filters,text},signal)).items
      if (signal.aborted) return
      terms = text.split(/\s+/).filter(Boolean)
      results = result
      if (target) hot=false
      items = hot ? result.filter(x=>x.count>=4) : [...result]
      if (ascending) items.reverse()
      if (target) {
        if (!page) view='list'
        index=Math.max(0,items.findIndex(x=>x.id===target))
      }
      rows.scrollTop = 0
      $('[data-act=sort]').disabled = items.length < 2 || (page===1 && !standalone)
      renderList()
      if (target && items.length) {
        app.dataset.pane = 'detail'
        article.focus({preventScroll:true})
      }
    } catch (e) {
      if (!signal.aborted) rows.innerHTML = message(e)
    }
  }


  function switchTo(i, path={}) {
    const leaving = page===1 && !standalone && i===0
    if (page!==i) { query = ''; ascending = false; hot=false }
    page = i
    filters = path
    $('nav').hidden=true
    navigation()
    refresh(leaving)
    rows.focus()
  }
  if (bridge) bridge.switchPage = i => {
    if (!writing && !dialog.open) switchTo(i)
  }
  function choose(n) {
    const options=all('[data-choice]')
    if (!options.length) return
    options[commandIndex]?.classList.remove('chosen')
    commandIndex=(n+options.length)%options.length
    options[commandIndex].classList.add('chosen')
    options[commandIndex].scrollIntoView({block:'nearest'})
  }
  function commandResults(text,entries) {
    const actions = [
      ...(!page ? [[wall()?'list':'wall',wall()?'列表与详情':'主题卡片墙','V'],['hot',hot?'显示所有频次':'仅看高频问题','']] : []),
      ...names.map((s,i)=>['page'+i,s,'']).filter((_,i)=>i!==page),
      ['reload','刷新',''],...(standalone?[['theme','切换明暗主题','']]:[])
    ].filter(([,name])=>name.includes(text))
    commands = [
      ...(text?[{act:'search',title:'筛选「'+text+'」',glyph:'search'}]:[]),
      ...actions.map(([act,title,key])=>({act,title,key,glyph:act==='list'||act==='wall'?act:'right'})),
      ...entries.map(r=>({act:'jump',id:r.id,title:r.title,key:r.project||r.task,glyph:'doc',g:color(r)}))
    ]
    $('.choices').innerHTML = commands.map((r,i)=>
      `<button data-choice="${i}" data-g="${r.g??0}">${r.act==='jump'?'<i></i>':icon(r.glyph)}<span>${esc(r.title)}</span><small>${esc(r.key)}</small></button>`
    ).join('')
    commandIndex=0
    choose(0)
    $('.choices').scrollTop=0
  }
  function search() {
    clearTimeout(timer)
    lookup?.abort()
    const text=input.value.trim()
    if (page || !text) {
      commandResults(text,results.filter(x=>!text||Object.values(x).join(' ').includes(text)))
      return
    }
    commands=[]
    $('.choices').textContent='检索中…'
    const {signal}=lookup=new AbortController()
    timer=setTimeout(async()=>{
      try {
        const data=await api('search',{text,...filters},signal)
        if (!signal.aborted) commandResults(text,data.items)
      } catch(err) {
        if (!signal.aborted) $('.choices').textContent=failures[err.message]||'搜索失败'
      }
    },130)
  }
  function closePanel() {
    clearTimeout(timer)
    lookup?.abort()
    dialog.close()
  }
  function execute(n) {
    const cmd=commands[n], text=input.value.trim()
    if (!cmd && !text) return
    closePanel()
    if (!cmd || cmd.act==='search' || cmd.act==='jump') {
      query=text
      return refresh(false,cmd?.id)
    }
    if (cmd.act.startsWith('page')) return switchTo(+cmd.act.slice(-1))
    $('[data-act="'+cmd.act+'"]')?.click()
  }
  function openPanel() {
    if (dialog.open) return
    $('nav').hidden=true
    input.value=query
    dialog.showModal()
    input.focus()
    input.select()
    search()
  }
  input.oninput=search
  $('.choices').onpointermove = e => {
    const el=e.target.closest('[data-choice]')
    if (el&&!el.classList.contains('chosen')) choose(+el.dataset.choice)
  }

  app.onclick = async e => {
    if (e.target===dialog) return closePanel()
    const el = e.target.closest('button,[data-row]')
    if (!el || el.disabled || writing) return
    const {page:p,folder,fold,row,act} = el.dataset
    if (el.dataset.choice!==undefined) return execute(+el.dataset.choice)
    if (act==='command') return openPanel()
    if (act==='dismiss') return closePanel()
    if (act==='theme') {
      app.classList.toggle('dark')
      el.innerHTML=icon(app.classList.contains('dark')?'sun':'moon')
      return
    }
    if (act==='list'||act==='wall') return changeView(act)
    if (act==='hot'||act==='clear'||act==='all') {
      if (act!=='hot') query=''
      if (act!=='clear') hot=act==='hot'&&!hot
      if (act==='all') return switchTo(page)
      return refresh()
    }
    if (act==='menu'||act==='hide') {
      $('nav').hidden=act==='hide'||!$('nav').hidden
      if (!$('nav').hidden) $('nav button').focus()
      return
    }
    if (['fit','plus','minus','original'].includes(act)) {
      zoom=act==='fit'?null:act==='original'?1:Math.max(.5,Math.min(1.5,parseFloat($('.percent').textContent)/100+(act==='plus'?.1:-.1)))
      scale()
      if (act==='fit') rows.scrollTo(0,0)
      return
    }
    if (page===1 && !standalone && active?.library && !active.stale) {
      const labels = {accept:'合并整批', reject:'退回整批', apply:'应用目录调整'}
      if (Object.hasOwn(labels,act)) {
        $('.actions').innerHTML = '<button data-act="commit" data-mode="'+act+'">确认'+labels[act]+'</button><button data-act="cancel">取消</button>'
        $('.actions [data-act=cancel]').focus()
        return
      }
      if (act==='cancel') { renderDetail(active); return }
      if (act==='commit') {
        clearTimeout(timer)
        const mode = el.dataset.mode
        const {library,id} = active
        writing = true
        input.disabled = true
        $('.actions').textContent = '处理中…'
        try {
          const receipt = await api(mode, {library,batch:id})
          if (disposed) return
          notice = labels[mode] + '完成 · ' + receipt.count + (mode==='apply'?' 条':' 组')
          query = ''
          await refresh(true)
        } catch (err) {
          if (!disposed) $('.actions').innerHTML = '<span role="alert">'+
            (failures[err.message] || '结果未确认，请核对库状态')+'</span><button data-act="reload">重新读取</button>'
        } finally {
          writing = false
          input.disabled = false
          if (!disposed && app.dataset.pane === 'list') rows.focus()
        }
        return
      }
    }
    if (!page && el.dataset.source !== undefined) return toggleSource(el)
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
    if (act === 'back') { app.dataset.pane = 'list'; rows.focus(); $('#row'+index)?.scrollIntoView({block:'nearest'}) }
    if (act === 'prev' || act === 'next') select(index + (act==='next'?1:-1),true)
    if (act === 'sort') {
      ascending = !ascending
      items.reverse()
      selected=false
      index = 0
      renderList()
      rows.focus()
    }
    if ((act === 'copy' || act === 'cite') && active) {
      try {
        await navigator.clipboard.writeText(act === 'cite' ? (page ? el.previousElementSibling.textContent :
          el.previousElementSibling.querySelector('span').textContent) : !page ? pageText(active) :
          [active.title,active.body,active.source,...active.evidence].join('\n'))
        el.innerHTML = icon('tick')
        setTimeout(()=>el.innerHTML=icon('copy'),1300)
      } catch { el.textContent = '失败' }
    }
  }


  function walk(k) {
    let next=index+(['k','ArrowLeft','ArrowUp'].includes(k)?-1:1)
    if (wall() && !selected) next=index
    else if (wall() && k.startsWith('Arrow')) {
      const rect=$('#row'+index).getBoundingClientRect()
      const across=['ArrowLeft','ArrowRight'].includes(k), sign=next-index
      let best=Infinity
      next=index
      for (const el of all('[data-row]')) {
        const p=el.getBoundingClientRect(), dx=p.left-rect.left, dy=p.top-rect.top
        const a=sign*(across?dx:dy), b=Math.abs(across?dy:dx)
        if (a>5 && b<a && a+3*b<best) { next=+el.dataset.row; best=a+3*b }
      }
    }
    selected=true
    if (app.dataset.pane!=='detail'||host.clientWidth>=740) rows.focus({preventScroll:true})
    select(next,false,true)
  }
  function keyboard(e) {
    if (writing||disposed||e.isComposing||!host.isConnected||!host.clientWidth) return
    const k=e.key
    const command=(e.ctrlKey||e.metaKey)&&k.toLowerCase()==='k'
    if (e.target!==host && e.target!==document.body && !host.contains(e.target)) {
      if (!command||e.target.closest?.('input,textarea,[contenteditable=true],[role=dialog]')) return
    }
    if (dialog.open) {
      if (k==='Escape') closePanel()
      else if (k==='ArrowUp'||k==='ArrowDown') choose(commandIndex+(k==='ArrowUp'?-1:1))
      else if (k==='Enter' && root.activeElement===input) execute(commandIndex)
      else return
    } else if (command || k==='/') openPanel()
    else if (e.ctrlKey||e.altKey||e.metaKey) return
    else if (k==='Escape') {
      if (!$('nav').hidden) $('nav').hidden=true
      else if ($('[data-act=cancel]')) renderDetail(active)
      else if (app.dataset.pane==='detail'&&(page||host.clientWidth<740)) app.dataset.pane='list'
      else if (!page&&!wall()) changeView('wall')
      else if (query||hot) { query=''; hot=false; refresh() }
      else { selected=false; $('#row'+index)?.setAttribute('aria-selected','false') }
      rows.focus()
    } else if (!page&&k.toLowerCase()==='v') changeView(wall()?'list':'wall')
    else if (k==='Enter' && root.activeElement?.tagName!=='BUTTON' && root.activeElement?.tagName!=='SUMMARY' && e.target.tagName!=='BUTTON') select(index,true)
    else if (items.length && ['j','k','ArrowUp','ArrowDown','ArrowRight','ArrowLeft'].includes(k)) walk(k)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  app.onpointerdown = e => {
    if (!e.target.closest('nav,[data-act=menu]')) $('nav').hidden=true
  }
  rows.onpointerdown = e => {
    if (!wall()||e.pointerType==='touch'||e.target.closest('[data-row]')) return
    rows.setPointerCapture(e.pointerId)
    drag=[e.clientX+rows.scrollLeft,e.clientY+rows.scrollTop]
  }
  rows.onpointermove = e => {
    if (!drag) return
    rows.scrollLeft=drag[0]-e.clientX
    rows.scrollTop=drag[1]-e.clientY
  }
  rows.onlostpointercapture=()=>{ drag=null }
  let frame
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(scale)
  })
  observer.observe(host)
  window.addEventListener('keydown',keyboard,true)
  navigation()
  status()
  refresh(true)
  return () => {
    disposed=true
    observer.disconnect()
    cancelAnimationFrame(frame)
    window.removeEventListener('keydown',keyboard,true)
    request?.abort()
    detail?.abort()
    closePanel()
    clearTimeout(delay)
    if (bridge) bridge.switchPage=null
    root.replaceChildren()
  }
}
