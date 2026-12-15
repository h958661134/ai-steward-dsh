import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8')
const client = read('lib/client.js')
const context = {}
runInNewContext(read('src/panel.js'),context)

test('按主题聚合，保留频次顺序，缺失主题回退到任务', () => {
  const entries = [
    {sub:'重连'}, {sub:'缓存'}, {sub:'重连'}, {task:'验证'}, {},
    {sub:'__proto__'}, {sub:'缓存'}
  ]
  const groups = context.groupTopics(entries)
  assert.deepEqual(JSON.parse(JSON.stringify(groups)),[
    ['重连',[0,2]],['缓存',[1,6]],['验证',[3]],['未分类',[4]],['__proto__',[5]]
  ])
  assert.equal(context.weight(500),context.weight(6))
  assert(context.weight(4)>context.weight(3))
})

test('桌面客户端挂载宿主 Button，缺少组件时保留离线控件', () => {
  for(const native of [true,false]) {
    const Button = Symbol('Button')
    const React = {
      createElement: (type,props,children) => ({type,props,children}),
      useState: value => [value,()=>{}], useRef: current => ({current}), useEffect: ()=>{}
    }
    let Panel
    const load = ({factory}) => factory(id=>{
      if (id==='react') return React
      assert.equal(id,'@deepseek-ai/dsh-client-ui-primitives')
      if (!native) throw Error('Unavailable')
      return {Button}
    }).apply({effect:fn=>fn(),slots:{
      inject:(name,fn)=>fn(),
      register:(opts,component)=>{if(opts.name==='main') Panel=component}
    }})
    runInNewContext(client,{window:{__ModuleLoader__:{load}}})
    const pages = Panel().children
    if (!native) assert.equal(pages,undefined)
    else {
      assert.equal(pages.props.slot,'pages')
      assert.equal(pages.children.length,3)
      assert(pages.children.every(item=>item.type===Button))
      assert.equal(pages.children[0].props['aria-pressed'],true)
    }
  }
})

test('预览数据与发布客户端隔离，均保留许可并打入相同手册界面', () => {
  const preview = read('dist/preview.html')
  for (const source of [preview,client]) {
    assert(source.includes(read('docs/DeepSeek-MIT.txt').trim()))
    for (const path of ['panel.js','art.js']) assert(source.includes(read('src/'+path).trim()))
    assert(source.includes(JSON.stringify(read('src/theme.css'))))
    assert(!/<script\b[^>]*\bsrc=|@import\s|url\(https?:/i.test(source))
  }
  assert(!client.includes('地铁里离线收藏'))
  assert(!preview.includes('fetch('))
})

test('合并和目录调整保留批次标识、原文、证据与过期状态', () => {
  const rows=context.pendingRows({root:'样例库',library:'lib',batches:[
    {kind:'merge',batch:'abc',stale:false,groups:[{title:'重连',body:'新文',
      originals:[{id:'id',title:'原题',project:'测试',body:'原文正文',source:'trace',evidence:['截图']},null]}]},
    {kind:'layout',batch:'xyz',stale:true,changes:{id:['类别','新目录']},
      moves:[{title:'移动',from:'旧目录',to:'新目录'}]}
  ]})
  assert.equal(rows[0].id,'abc')
  assert.equal(rows[1].library,'lib')
  assert.equal(rows[1].stale,true)
  assert.match(rows[0].body,/原文正文[\s\S]*截图[\s\S]*原文已移除[\s\S]*新文/)
  assert.match(rows[1].body,/旧目录[\s\S]*新目录/)
})

test('底栏区分技能、内置及不兼容回退', () => {
  const label = source => context.coreStatus({version:'2.4',source})
  assert.equal(label('installed'),'核心 2.4 · 已装 skill')
  assert.equal(label('bundled'),'核心 2.4 · 插件内置')
  assert.equal(context.coreStatus({version:'2.4',source:'bundled',incompatible:'2.1'}),
    '核心 2.4 · 插件内置（已装版本不兼容：2.1）')
})

test('升级白名单限制检查与脚本执行，保留模型步骤和备份回执', async () => {
  const {command,validateCatalog}=await import('../lib/catalog.js')
  const library='a'.repeat(32)
  assert.deepEqual(command('upgrade-check',{library}),['upgrade','--check'])
  assert.deepEqual(command('upgrade-apply',{library}),['upgrade','--apply'])
  for(const input of [{},{library,root:'other'},{library,kind:'model'},{library,command:'--apply'}]) {
    assert.throws(()=>command('upgrade-apply',input),/INVALID_INPUT/)
  }
  const script={id:'catalog',title:'补目录',kind:'script',est:'12 页'}
  const model={id:'general',title:'补通用经验',kind:'model',est:'36 会话'}
  const check={ok:true,skill:'2.5.0',library:'2.4',pending:[script,model]}
  const applied={ok:true,done:[{...script,backup:'备份/示例'}],remaining:[model]}
  assert.deepEqual(validateCatalog('upgrade-check',check),check)
  assert.deepEqual(validateCatalog('upgrade-apply',applied),applied)
  assert.throws(()=>validateCatalog('upgrade-check',{...check,pending:[{...script,kind:'shell'}]}),/BAD_RESPONSE/)
  assert.throws(()=>validateCatalog('upgrade-apply',{...applied,done:[model]}),/BAD_RESPONSE/)
})
