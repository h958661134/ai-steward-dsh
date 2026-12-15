import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpath, stat, readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'

const run = promisify(execFile)
const fail = (message='INVALID_INPUT', status=400) => { throw Object.assign(Error(message),{status}) }
const id = value => typeof value==='string' && /^KB-[a-f0-9]{24}$/.test(value)
const text = value => typeof value==='string' && value.length<=512 && !/[\x00-\x1f]/.test(value)
const directory = value => text(value) && /^(工程|通用经验)(\/[^/\\]+)*$/.test(value)
const title = value => text(value) && value.trim().length>0
const target = value => directory(value) && value.includes('/')
const mark = value => ['confirmed','outdated'].includes(value)
const natural = value => Number.isSafeInteger(value) && value>=0
const optional = check => value => value===undefined || check(value)
const receipt = value => typeof value==='string' && /^[a-f0-9]{32}$/.test(value)

export const catalogRoutes = {
  catalog:{},
  pages:{path:optional(directory),q:optional(text),status:optional(v=>mark(v)||['unconfirmed','pinned'].includes(v)),
    offset:optional(natural),limit:optional(v=>natural(v)&&v>0&&v<=200)},
  show:{id},open:{id},move:{id,to:directory},rename:{id,title},mark:{id,status:mark},
  pin:{id,off:optional(v=>typeof v==='boolean')},merge:{id,into:id},
  'folder-rename':{path:target,to:title},'folder-merge':{path:target,into:directory},
  undo:{undo:receipt},'upgrade-check':{},'upgrade-apply':{}
}
export const mutating = key => !['catalog','pages','show','open','upgrade-check'].includes(key)
export function command(key,body) {
  const fields=catalogRoutes[key]
  if (!fields || Object.keys(body).some(k=>k!=='library'&&!Object.hasOwn(fields,k)) ||
      Object.entries(fields).some(([k,check])=>!check(body[k])) ||
      (key!=='catalog'&&!receipt(body.library))) fail()
  const {path,to,into,id,status,title,off}=body
  switch(key) {
    case 'catalog': return ['tree']
    case 'pages': return ['pages',...Object.keys(fields).filter(k=>body[k]!==undefined).map(k=>'--'+k+'='+body[k])]
    case 'show': case 'open': return ['page','show',id]
    case 'move': return ['page','move',id,'--to='+to]
    case 'rename': return ['page','rename',id,'--title='+title]
    case 'mark': return ['page','mark',id,'--status='+status]
    case 'pin': return ['page','pin',id,...(off?['--off']:[])]
    case 'merge': return ['page','merge',id,into]
    case 'folder-rename': return ['folder','rename',path,'--to='+to]
    case 'folder-merge': return ['folder','merge',path,'--into='+into]
    case 'undo': return ['undo']
    case 'upgrade-check': return ['upgrade','--check']
    case 'upgrade-apply': return ['upgrade','--apply']
    default: fail()
  }
}
export function validateCatalog(key,data,api) {
  if(data?.ok===false && typeof data.error==='string') fail(data.error,422)
  const page = r => r && id(r.id) && directory(r.path) && title(r.title) && typeof r.summary==='string' &&
    natural(r.occurrences) && typeof r.pinned==='boolean' && text(r.file)
  const node = n => n && directory(n.path) && title(n.name) && natural(n.count) && natural(n.unconfirmed) &&
    Array.isArray(n.children) && n.children.every(node)
  if(data?.ok!==true) fail('BAD_RESPONSE',502)
  const step = s => s && title(s.id) && title(s.title) && ['script','model'].includes(s.kind) &&
    (s.est===undefined || text(s.est))
  const valid = key==='catalog'?data.interface===api&&Array.isArray(data.nodes)&&data.nodes.every(node):
    key==='pages'?natural(data.total)&&Array.isArray(data.pages)&&data.pages.every(page):
    key==='show'||key==='open'?page(data.entry)&&Array.isArray(data.entry.steps)&&Array.isArray(data.entry.sources):
    key==='upgrade-check'?text(data.skill)&&text(data.library)&&Array.isArray(data.pending)&&data.pending.every(step):
    key==='upgrade-apply'?Array.isArray(data.done)&&data.done.every(s=>text(s)||(s&&s.kind!=='model'))&&
      Array.isArray(data.remaining)&&data.remaining.every(step)&&(data.undo===undefined||receipt(data.undo)):
    receipt(data.undo)&&Array.isArray(data.changed)&&data.changed.every(id)
  if(!valid) fail('BAD_RESPONSE',502)
  return data
}

export function libraryToken(identity,root) {
  return createHash('sha256').update(JSON.stringify([identity,root])).digest('hex').slice(0,32)
}
export async function verifyUndo(root,token) {
  // Guard against undoing a newer edit by a different client.
  const history=JSON.parse(await readFile(resolve(root,'_inbox','book-undo.json'),'utf8'))
  if(history.at(-1)?.token!==token) fail('STALE',409)
}
export async function openDocument(root,file) {
  const book=resolve(root,'手册')
  const path=resolve(book,file)
  if (!path.startsWith(book+sep)||!path.endsWith('.md')||file.includes(':')||
      await realpath(path)!==path || !(await stat(path)).isFile()) fail('ACCESS_DENIED',403)
  const program=process.platform==='win32'?'explorer.exe':process.platform==='darwin'?'open':'xdg-open'
  try { await run(program,[path],{windowsHide:true,timeout:8000}) }
  catch(e) { if(program!=='explorer.exe'||e.code!==1) throw e }
}
