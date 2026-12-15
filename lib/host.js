import {catalogRoutes,command,mutating,validateCatalog,libraryToken,verifyUndo,openDocument} from './catalog.js'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { lock, bundled, flags, python, selectCore } from './select-core.js'
import { promisify } from 'node:util'

export const name = 'dsh-ai-steward-host'
export const inject = ['webServer']
const execute = promisify(execFile)
const writeFields = ['library', 'batch']
const routes = { ...catalogRoutes, tree: [], search: ['text', 'project', 'task', 'sub'], detail: ['id'], source: ['id', 'record'],
  pending: [], accept: writeFields, reject: writeFields, apply: writeFields }
const catalogAction = key => Object.hasOwn(catalogRoutes,key)
const writing = action => catalogAction(action)?mutating(action):routes[action] === writeFields
const review = action => action === 'pending' || routes[action] === writeFields
const token = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const fault = (status, code) => Object.assign(new Error(code), { status })
const errors = new Set(['NOT_FOUND', 'INVALID_LIBRARY', 'ACCESS_DENIED', 'RELOCATING', 'STALE'])

function guard(req) {
  const h = req.headers
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress) ||
      !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(h.host || '') ||
      (h.origin && h.origin !== (req.socket.encrypted ? 'https://' : 'http://') + h.host) ||
      (h['sec-fetch-site'] && !['same-origin', 'none'].includes(h['sec-fetch-site'])) ||
      req.method !== 'POST' || h['x-ai-steward'] !== '1' ||
      !/^application\/json(?:;|$)/i.test(h['content-type'] || '')) throw fault(403, 'DENIED')
}

async function argumentsFor(req, action) {
  guard(req)
  let size = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if ((size += chunk.length) > 8192) {
      req.resume()
      throw fault(413, 'TOO_LARGE')
    }
    chunks.push(chunk)
  }
  let body
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw fault(400, 'INVALID_INPUT') }
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      (routes[action]===writeFields && !writeFields.every(k => token(body[k]))) ||
      (['detail','source'].includes(action) && !/^KB-[a-f0-9]{24}$/.test(body.id)) ||
      (action === 'source' && !/^EXP-[\p{L}\p{N}_-]+$/u.test(body.record))) throw fault(400, 'INVALID_INPUT')
  if (catalogAction(action)) return {args:command(action,body),body}
  const args = Object.entries(body).map(([key, value]) => {
    if (!routes[action].includes(key) || typeof value !== 'string' ||
        value.length > 512 || /[\x00-\x1f]/.test(value)) throw fault(400, 'INVALID_INPUT')
    return '--' + key + '=' + value
  })
  return { args, body }
}

export function verifyCore(dir = bundled) {
  try {
    for (const [file, expected] of Object.entries(lock.files)) {
      const hash = createHash('sha256').update(readFileSync(new URL(file, dir))).digest('hex')
      if (hash !== expected) throw Error()
    }
  } catch { throw fault(409, 'INCOMPATIBLE') }
}

export function validate(data, action, selected = lock) {
  if (catalogAction(action)) return validateCatalog(action,data,selected.api)
  if (data?.api !== (review(action) ? selected.reviewApi : selected.api) || data.version !== selected.version) throw fault(409, 'INCOMPATIBLE')
  if (!data.ok && errors.has(data.error)) throw fault(422, data.error)
  if (action === 'pending') {
    if (data.ok !== true || !token(data.library) || typeof data.root !== 'string' ||
      !Array.isArray(data.batches) || !data.batches.every(b => token(b.batch) && typeof b.stale === 'boolean' &&
        (b.kind === 'merge' ? Array.isArray(b.groups) : b.kind === 'layout' && Array.isArray(b.moves)))) {
      throw fault(502,'BAD_RESPONSE')
    }
    return data
  }
  if (writing(action)) {
    if (data.ok !== true || data.action !== action || !token(data.batch) || !Number.isInteger(data.count)) throw fault(502,'BAD_RESPONSE')
    return data
  }
  const strings = (row, keys) => row && keys.every(key => typeof row[key] === 'string')
  const list = values => Array.isArray(values) && values.every(s => typeof s === 'string')
  const source = r => strings(r,['id','title','date','source']) && r.id.startsWith('EXP-')
  const item = r => strings(r,['project','task','sub']) && Number.isInteger(r.count) && r.count > 0 &&
    (action === 'tree' || (strings(r,['title','summary','date','id']) && /^KB-[a-f0-9]{24}$/.test(r.id)))
  const {entry} = data
  const items = action === 'tree' ? data.groups : action === 'search' ? data.items : [entry]
  if (data.ok !== true || typeof data.root !== 'string' || !Number.isInteger(data.total) ||
      typeof data.ready !== 'boolean' || !Array.isArray(items) ||
      (action === 'source' ? !source(entry) || !list(entry.evidence) || typeof entry.body !== 'string' :
        !items.every(item)) ||
      (action === 'detail' && (!strings(entry,['trigger','cause','verify','pitfall','scope']) ||
        !list(entry.steps) || !Array.isArray(entry.sources) || !entry.sources.every(source)))) {
    throw fault(502, 'BAD_RESPONSE')
  }
  return data
}

async function invoke(action, args, selected) {
  const cwd = selected.path
  let stdout
  try {
    ;({ stdout } = await execute(python,
      [...flags, ...(catalogAction(action) ? ['-c', "import runpy,sys;sys.path.insert(0,'.');runpy.run_path('steward.py',run_name='__main__')",'--json'] : review(action) ? ['review.py',action] : ['browse.py','--json','book-'+action]), ...args],
      { cwd, windowsHide: true, timeout: writing(action) ? 0 : 12000, maxBuffer: 8 * 1024 * 1024 }))
  } catch (e) {
    if (e.code === 1 && e.stdout) {
      try {
        const data = JSON.parse(e.stdout)
        if (data.ok === false) validate(data, action, selected)
      } catch (err) { if (err.status) throw err }
    }
    throw fault(503, e.killed ? 'TIMEOUT' : 'CLI_FAILED')
  }
  return validate(JSON.parse(stdout), action, selected)
}

export function apply(ctx) {
  let catalog = ctx.inject ? undefined : ctx.skills
  ctx.inject?.(['skills'], scoped => {
    catalog = scoped.skills
    return () => { catalog = undefined }
  })
  let compatible = true
  try { verifyCore() } catch { compatible = false }
  let pending = 0
  const seen = new Map()
  let snapshot
  let busy = false
  for (const action of Object.keys(routes)) {
    ctx.webServer.register({
      kind: 'exact', path: '/api/dsh-plugin-ai-steward/' + action,
      handler: async (req, res) => {
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        let core
        try {
          const { args, body } = await argumentsFor(req, action)
          if (pending >= 4 || busy) throw fault(429, 'BUSY')
          let batch
          if (routes[action]===writeFields) {
            const key = body.library + ':' + body.batch
            batch = seen.get(key)
            if (!batch || Date.now() > batch.until || (action === 'apply') !== (batch.kind === 'layout')) {
              throw fault(409, 'STALE')
            }
            seen.clear()
            busy = true
          }
          if(writing(action)) busy=true
          pending++
          try {
            core = await selectCore(catalog)
            if (core.source === 'bundled' && !compatible) throw fault(409, 'INCOMPATIBLE')
            const identity = JSON.stringify([core.path, core.version, core.api, core.reviewApi])
            if (batch && batch.identity !== identity) throw fault(409, 'STALE')
            let data
            if(catalogAction(action)) {
              // Reuse the selected root for pages of the same read. Recheck before any mutation.
              const reuse=['pages','show'].includes(action) && snapshot?.identity===identity &&
                snapshot.library===body.library && Date.now()<snapshot.until
              const {root,version,total,ready}=reuse?snapshot:await invoke('tree',[],core)
              const library=libraryToken(identity,root)
              if(action!=='catalog' && body.library!==library) throw fault(409,'STALE')
              if(action==='undo') await verifyUndo(root,body.undo)
              data=await invoke(action,['--root',root,...args],core)
              if(action==='catalog') {
                snapshot={root,identity,library,until:Date.now()+60000}
                Object.assign(data,{root,version,total,ready,library})
              }
              if(action==='open') await openDocument(root,data.entry.file)
            } else data=await invoke(action,args,core)
            if (action === 'pending') {
              seen.clear()
              for (const b of data.batches) if (!b.stale) {
                seen.set(data.library + ':' + b.batch, { identity, kind:b.kind, until:Date.now()+15*60000 })
              }
            }
            res.end(JSON.stringify({ ...data, core }))
          } finally {
            if (writing(action)) { busy = false; seen.clear() }
            pending--
          }
        } catch (e) {
          res.statusCode = e.status || 500
          res.end(JSON.stringify({ ok: false, core, error: e.status ? e.message : 'CLI_FAILED' }))
        }
      }
    })
  }
}
