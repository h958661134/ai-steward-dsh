import { fixture } from './fixture.mjs'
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
const repo = process.cwd()
const homeKey = process.platform === 'win32' ? 'USERPROFILE' : 'HOME'
const original = { ...process.env }
const workspace = join(base, 'workspace')
const user = join(base, 'user')
const skillDir = root => join(root, '.agents', 'skills', 'ai-steward')
let catalog = []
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
  mkdirSync(workspace)
  mkdirSync(user)
  process.chdir(workspace)
  process.env[homeKey] = user
  delete process.env.AI_STEWARD_SKILL_DIR
  process.env.AI_STEWARD_HOME = base
  put('experience.json', {root:base})
  put('_config.json', cfg)
  mkdirSync(join(base, '_inbox'))
  mkdirSync(join(base, '_原始记录','projects','排障','相册'), { recursive:true })
  apply({ inject(names, init) {
    assert.deepEqual(names, ['skills'])
    init({ skills: { list: async () => catalog } })
  }, webServer: { register({path, handler}) { routes.set(path, handler) } } })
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
  process.chdir(repo)
  for (const key of [homeKey, 'AI_STEWARD_HOME', 'AI_STEWARD_SKILL_DIR']) {
    if (original[key] === undefined) delete process.env[key]
    else process.env[key] = original[key]
  }
  rmSync(base, {recursive:true,force:true})
})

test('空库和中文路径', async () => {
  assert.equal(routes.size, 22)
  const tree = await read('tree')
  assert.equal(tree.root, base)
  assert.equal(tree.layout,'repo-first')
  assert.equal(tree.ready,false)
  assert.equal(tree.version,'2.5.0')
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
  cpSync(join(repo,'lib/core'), old, {recursive:true})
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
  const src = readFileSync(join(repo,'lib/client.js'),'utf8')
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
  ], { cwd: repo })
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
  const other = join(base, '切换来源')
  install(other, '2.5.0')
  process.env.AI_STEWARD_SKILL_DIR = other
  assert.equal((await (await api('reject',payload)).json()).error, 'STALE')
  delete process.env.AI_STEWARD_SKILL_DIR
  await read('pending')
  assert.equal((await read('reject',payload)).count,1)
  assert.equal((await api('reject',payload)).status,409)
  assert.deepEqual((await read('pending')).batches,[])
})

test('T1 目录、分页、来源、逐次写入与撤销',async ()=>{
  fixture(base)
  execFileSync(process.platform==='win32'?'python.exe':'python3', [
    '-I','-B','-S','-X','utf8','-c',
    "import sys;sys.path.insert(0,'lib/core');import memory as m;m.indexes(m.config()[0])"
  ],{cwd:repo})
  const {nodes,library}=await read('catalog')
  assert.deepEqual(nodes.map(n=>n.name),['通用经验','工程'])
  assert.deepEqual(nodes.map(n=>n.unconfirmed),[1,1])
  const call=(key,args={})=>read(key,{...args,library})
  const {pending}=await call('upgrade-check')
  assert(pending.some(step=>step.kind==='script'))
  assert(pending.some(step=>step.kind==='model'))
  const {done,remaining}=await call('upgrade-apply')
  assert(done.length>0)
  for (const step of done) {
    assert.equal(step.kind,'script')
    assert.equal(readFileSync(join(base,step.backup)).subarray(0,2).toString(),'PK')
  }
  assert.deepEqual(remaining,pending.filter(step=>step.kind==='model'))
  assert.deepEqual((await call('upgrade-apply')).done,[])
  const {pages}=await call('pages')
  assert.equal(pages.length,4)
  const [a,b]=pages
  assert.equal((await call('pages',{path:'工程/相册',q:'首帧',limit:1,offset:1})).pages.length,1)
  assert.equal((await call('pages',{status:'unconfirmed'})).total,2)
  const {id}=a
  assert.equal((await call('show',{id})).entry.sources[0].source,'fixture-0#7')
  assert.equal((await api('move',{library,id,to:b.path,root:base})).status,400)
  assert.equal((await api('mark',{library,id,status:'merged'})).status,400)
  assert.equal((await api('pin',{library:'a'.repeat(32),id})).status,409)
  assert.equal((await api('open',{library,id,file:'../bad'})).status,400)
  const row=async()=> (await call('show',{id})).entry
  for(const [op,args,field,want] of [
    ['rename',{id,title:'全新名称'},'title','全新名称'],
    ['move',{id,to:b.path},'path',b.path],
    ['mark',{id,status:'confirmed'},'status','confirmed'],
    ['mark',{id,status:'outdated'},'status','outdated'],
    ['pin',{id},'pinned',true],
    ['merge',{id,into:b.id},'pending',true],
    ['folder-rename',{path:a.path,to:'新目录'},'path','工程/相册/排障/新目录'],
    ['folder-merge',{path:a.path,into:b.path},'path',b.path]
  ]) {
    const {changed,undo}=await call(op,args)
    assert(changed.includes(id))
    assert.equal((await row())[field],want)
    if(op==='pin') {
      assert.equal((await call('pages',{status:'pinned'})).pages[0].id,id)
      const off=await call('pin',{id,off:true})
      assert.equal((await row()).pinned,false)
      assert.equal((await api('undo',{library,undo})).status,409)
      await call('undo',{undo:off.undo})
    }
    await call('undo',{undo})
    assert.equal((await row())[field],a[field])
  }
})

function install(dir, version, reviewApi = 1) {
  const scripts = join(dir, 'scripts')
  cpSync(join(repo,'lib/core'), scripts, { recursive:true })
  writeFileSync(join(dir, 'SKILL.md'), '---\r\nname: "ai-steward"\r\nmetadata:\r\n  skill_version: "' + version + '"\r\n---\r\n')
  const change = (file, from, to) => {
    const path = join(scripts, file)
    writeFileSync(path, readFileSync(path,'utf8').replace(from,to))
  }
  change('browse.py','VERSION = "2.5.0"', 'VERSION = "' + version + '"')
  change('review.py','API = 1','API = ' + reviewApi)
  return scripts
}

test('未安装时使用内置核心', async () => {
  const tree = await read('tree')
  assert.equal(tree.core.source, 'bundled')
  assert.equal(tree.version, '2.5.0')
  assert.equal(join(tree.core.path,'browse.py'), join(repo,'lib/core/browse.py'))
})

test('兼容用户技能优先于内置核心，工作区更新立即生效', async () => {
  const personal = install(skillDir(user),'2.5.0')
  assert.equal((await read('tree')).core.path, personal)
  const dir = skillDir(workspace)
  const local = install(dir,'2.6')
  const tree = await read('tree')
  assert.equal(tree.core.source,'installed')
  assert.equal(tree.core.path,local)
  assert.equal(tree.version,'2.6')
  install(dir,'2.10')
  assert.equal((await read('pending')).version,'2.10')
})

test('首个技能接口不兼容或缺手册协议时直接回退内置', async () => {
  for (const [version, api] of [['2.7',2],['2.3',1]]) {
    install(skillDir(workspace),version,api)
    const tree = await read('tree')
    assert.equal(tree.core.source,'bundled')
    assert.equal(tree.version,'2.5.0')
    assert.equal(tree.core.incompatible,version)
  }
})

test('环境变量指定的技能覆盖工作区和用户技能', async () => {
  const dir = join(base,'指定 技能')
  process.env.AI_STEWARD_SKILL_DIR = dir
  try {
    const scripts = install(dir,'2.8')
    const result = await read('search')
    assert.equal(result.version,'2.8')
    assert.equal(result.core.path,scripts)
    assert.equal(result.core.source,'installed')
  } finally { delete process.env.AI_STEWARD_SKILL_DIR }
})

test('名称错误及缺 scripts 的目录跳过，读取 dsh 本地注册目录，支持 2.5.0', async () => {
  writeFileSync(join(skillDir(workspace),'SKILL.md'),'---\nname: other\n---\nname: ai-steward')
  rmSync(join(skillDir(user),'scripts'),{recursive:true})
  const dir = join(base,'dsh')
  const scripts = install(dir,'2.5.0')
  catalog = [{name:'ai-steward', resourceBase:{kind:'directory',path:dir}}]
  assert.equal((await read('tree')).core.path,scripts)
  catalog[0].resourceBase.host = 'remote'
  assert.equal((await read('tree')).core.source,'bundled')
})
