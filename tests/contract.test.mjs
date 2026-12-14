import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'node:http'
import { runInNewContext } from 'node:vm'
import { execFileSync } from 'node:child_process'
import { apply, validate, verifyCore } from '../lib/host.js'

const base = mkdtempSync(join(tmpdir(), '管家 临时库-'))
const home = process.env.AI_STEWARD_HOME
const routes = new Map()
const page = {
  ids:['EXP-1'],sourceIds:['EXP-1'],repo:'云端相册',task:'排障',topic:'横屏与旋转',
  title:'切换横屏时应用闪退',summary:'等待首帧后释放旧画面。',count:1,
  trigger:'旋转设备',cause:'重复释放',steps:['检查生命周期','等待首帧'],
  verify:'重复横竖屏切换',pitfall:'勿重复释放',scope:'相册 3.2',date:'2026-12-01'
}
let url, server
const cfg = { version:2, threshold:3, stale_days:90, top_k:5, layout:'task-first' }
const put = (path, data) => writeFileSync(join(base, path), JSON.stringify(data))
const headers = { 'content-type':'application/json', 'x-ai-steward':'1' }
const api = (route, body = {}, extra = {}) => fetch(url + '/' + route, {
  method:'POST', headers, body:JSON.stringify(body), ...extra
})
async function read(route, body) {
  const res = await api(route, body)
  const data = await res.json()
  assert.equal(res.status, 200, JSON.stringify(data))
  return data
}

before(async () => {
  process.env.AI_STEWARD_HOME = base
  put('experience.json', {root:base})
  put('_config.json', cfg)
  mkdirSync(join(base, '_inbox'))
  mkdirSync(join(base, '_原始记录','projects','排障','相册'), { recursive:true })
  apply({ webServer: { register({path, handler}) { routes.set(path, handler) } } })
  server = createServer((req,res) => {
    const handler = routes.get(req.url)
    if (handler) return handler(req,res)
    res.writeHead(404).end()
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  url = 'http://127.0.0.1:' + server.address().port + '/api/dsh-plugin-ai-steward'
})
after(() => {
  server.close()
  if (home === undefined) delete process.env.AI_STEWARD_HOME
  else process.env.AI_STEWARD_HOME = home
  rmSync(base, {recursive:true,force:true})
})

test('空库和中文路径', async () => {
  assert.equal(routes.size, 8)
  const tree = await read('tree')
  assert.equal(tree.root, base)
  assert.equal(tree.layout,'repo-first')
  assert.equal(tree.ready,false)
  assert.equal(tree.version,'2.4')
  assert.deepEqual(tree.groups, [])
  assert.deepEqual((await read('search')).items, [])
  assert.equal((await (await api('detail',{id:'KB-'+'a'.repeat(24)})).json()).error, 'NOT_FOUND')
})

test('真实 Host 与 Python 往返，检索不消耗提醒', async () => {
  put('_inbox/shown.json', {before:1})
  writeFileSync(join(base,'_原始记录','projects','排障','相册','EXP-1.md'), [
    '---','id: EXP-1','title: 横屏闪退','project: 相册','type: 项目经验',
    'status: confirmed','date: 2026-12-01','source: trace#7','confidence: 高',
    'tags: []','evidence: ["case-1"]','---','Surface 已回收'
  ].join('\n'))
  assert.deepEqual((await read('search')).items,[])
  put('_inbox/handbook-pages.json',[page])
  const tree = await read('tree')
  assert.equal(tree.ready,true)
  assert.deepEqual(tree.groups,[{project:'云端相册',task:'排障',sub:'横屏与旋转',count:1}])
  const result = await read('search',{text:'首帧 横屏',project:'云端相册',sub:'横屏与旋转'})
  assert.equal(result.items.length,1)
  const [head] = result.items
  assert.equal(head.summary,page.summary)
  assert.equal(head.count,1)
  assert(!JSON.stringify(head).includes('EXP-1'))
  assert.equal((await read('search',{text:'Surface'})).items.length,0)
  assert.equal((await read('search',{text:'--root=其他'})).items.length,0)
  const {id} = head
  const {entry} = await read('detail',{id})
  for (const field of ['trigger','cause','steps','verify','pitfall','scope']) assert.deepEqual(entry[field],page[field])
  assert.equal(entry.sources[0].source,'trace#7')
  assert(!JSON.stringify(entry).includes('Surface'))
  assert.equal((await read('source',{id,record:'EXP-1'})).entry.body,'Surface 已回收')
  assert.equal((await (await api('source',{id,record:'EXP-2'})).json()).error,'NOT_FOUND')
  assert.equal((await api('detail',{id:'EXP-1'})).status,400)
  assert.equal((await api('source',{record:'EXP-1'})).status,400)
  assert.equal((await api('source',{id,record:'../EXP-1'})).status,400)
  assert.equal((await api('source',{id,record:'EXP-1',path:'elsewhere'})).status,400)
  assert.equal(readFileSync(join(base,'_inbox/shown.json'),'utf8'),'{"before":1}')
})

test('旧库、旧协议、版本失配或文件被改动时拒绝', async () => {
  put('_config.json',{...cfg,version:1})
  assert.equal((await (await api('tree')).json()).error,'INVALID_LIBRARY')
  put('_config.json',cfg)
  for (const data of [{version:'2.2',api:1},{version:'2.3',api:1},{version:'2.4',api:0}]) {
    assert.throws(()=>validate(data,'tree'),/INCOMPATIBLE/)
  }
  const old = join(base,'old')
  cpSync('lib/core', old, {recursive:true})
  writeFileSync(join(old,'browse.py'),'')
  assert.throws(()=>verifyCore(pathToFileURL(old + '/')),/INCOMPATIBLE/)
})

test('仅同源、定长 JSON、限定字段和动作', async () => {
  for (const changes of [{origin:'https://invalid.test'}, {'x-ai-steward':'0'}, {'content-type':'text/plain'}]) {
    assert.equal((await api('tree',{}, {headers:{...headers,...changes}})).status,403)
  }
  assert.equal((await fetch(url + '/tree')).status,403)
  assert.equal((await api('apply')).status,400)
  assert.equal((await api('archive')).status,404)
  assert.equal((await api('accept',{batch:'a'.repeat(24),library:'b'.repeat(24)})).status,409)
  assert.equal((await api('detail',{id:'../EXP-1'})).status,400)
  assert.equal((await api('tree',{root:'elsewhere'})).status,400)
  assert.equal((await api('search',{text:'x'.repeat(9000)})).status,413)
  assert.equal((await api('search',{text:'x'.repeat(513)})).status,400)
})

test('桌面模块工厂与入口配对，未加载预览库', () => {
  const src = readFileSync('lib/client.js','utf8')
  assert(!src.includes('地铁里离线收藏'))
  const slots = []
  runInNewContext(src, {window:{__ModuleLoader__:{load({id,factory}) {
    assert.equal(id,'dsh-plugin-ai-steward')
    factory(()=>({})).apply({
      effect:fn=>fn(), slots:{inject:(name,fn)=>fn(),register:opts=>slots.push(opts)}
    })
  }}}})
  assert.equal(slots[0].name,'main')
  assert.equal(slots[1].name,'sidebar.panellist')
  assert.equal(slots[0].key, slots[1].id)
})

test('整批需先读取，拒绝跨库、额外字段、过期和重复提交', async () => {
  const seed = () => execFileSync(process.platform==='win32'?'python.exe':'python3', [
    '-I', '-B', '-S', '-X', 'utf8', '-c',
    "import sys;sys.path.insert(0,'lib/core');import memory as m;" +
    "root,cfg=m.config();rows=m.read_rows(root);" +
    "m.save(root/m.INBOX/'merge.json',[dict(key=m.key(rows),ids=[r['id'] for r in rows],title='预览',body='正文')])"
  ])
  seed()
  const { batches, library } = await read('pending')
  const payload = { library, batch:batches[0].batch }
  assert.equal(batches[0].groups[0].originals[0].source,'trace#7')
  assert.equal((await api('accept',{...payload,root:'other'})).status,400)
  assert.equal((await api('accept',{...payload,library:'a'.repeat(24)})).status,409)
  assert.equal((await api('apply',payload)).status,409)
  put('_inbox/merge.json',[])
  assert.equal((await (await api('accept',payload)).json()).error,'STALE')
  seed()
  await read('pending')
  assert.equal((await read('reject',payload)).count,1)
  assert.equal((await api('reject',payload)).status,409)
  assert.deepEqual((await read('pending')).batches,[])
})
