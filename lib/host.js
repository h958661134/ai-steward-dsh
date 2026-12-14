import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

export const name = 'dsh-ai-steward-host'
export const inject = ['webServer']
const lock = JSON.parse(readFileSync(new URL('../core.lock', import.meta.url)))
const core = new URL('./core/', import.meta.url)
const execute = promisify(execFile)
const routes = { tree: [], search: ['text', 'project', 'task', 'sub'], detail: ['id'] }
const fault = (status, code) => Object.assign(new Error(code), { status })
const errors = new Set(['NOT_FOUND', 'INVALID_LIBRARY', 'ACCESS_DENIED', 'RELOCATING'])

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
      (action === 'detail' && !/^EXP-[\p{L}\p{N}_-]+$/u.test(body.id))) throw fault(400, 'INVALID_INPUT')
  return Object.entries(body).map(([key, value]) => {
    if (!routes[action].includes(key) || typeof value !== 'string' ||
        value.length > 512 || /[\x00-\x1f]/.test(value)) throw fault(400, 'INVALID_INPUT')
    return '--' + key + '=' + value
  })
}

export function verifyCore(dir = core) {
  try {
    for (const [file, expected] of Object.entries(lock.files)) {
      const hash = createHash('sha256').update(readFileSync(new URL(file, dir))).digest('hex')
      if (hash !== expected) throw Error()
    }
  } catch { throw fault(409, 'INCOMPATIBLE') }
}

export function validate(data, action) {
  if (data?.api !== lock.api || data.version !== lock.version) throw fault(409, 'INCOMPATIBLE')
  if (!data.ok && errors.has(data.error)) throw fault(422, data.error)
  const items = action === 'tree' ? data.groups : action === 'search' ? data.items : [data.entry]
  if (data.ok !== true || typeof data.root !== 'string' || !Number.isInteger(data.total) ||
      !Array.isArray(items) || !items.every(row => row &&
        ['project', 'task', 'sub'].every(k => typeof row[k] === 'string') &&
        (action === 'tree' ? Number.isInteger(row.count) :
          ['id', 'title', 'date', 'type', 'status'].every(k => typeof row[k] === 'string'))) ||
      (action === 'detail' && (typeof data.entry.body !== 'string' ||
        typeof data.entry.source !== 'string' || !Array.isArray(data.entry.evidence)))) {
    throw fault(502, 'BAD_RESPONSE')
  }
  return data
}

async function read(action, args) {
  const python = process.platform === 'win32' ? 'python.exe' : 'python3'
  const cwd = fileURLToPath(core)
  let stdout
  try {
    ;({ stdout } = await execute(python,
      ['-B', '-I', '-S', '-X', 'utf8', 'browse.py', '--json', action, ...args],
      { cwd, windowsHide: true, timeout: 12000, maxBuffer: 8 * 1024 * 1024 }))
  } catch (e) {
    if (e.code === 1 && e.stdout) {
      try {
        const data = JSON.parse(e.stdout)
        if (data.ok === false) validate(data, action)
      } catch (err) { if (err.status) throw err }
    }
    throw fault(503, e.killed ? 'TIMEOUT' : 'CLI_FAILED')
  }
  return validate(JSON.parse(stdout), action)
}

export function apply(ctx) {
  let compatible = true
  try { verifyCore() } catch { compatible = false }
  let pending = 0
  for (const action of Object.keys(routes)) {
    ctx.webServer.register({
      kind: 'exact', path: '/api/dsh-plugin-ai-steward/' + action,
      handler: async (req, res) => {
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        try {
          const args = await argumentsFor(req, action)
          if (!compatible) throw fault(409, 'INCOMPATIBLE')
          if (pending >= 4) throw fault(429, 'BUSY')
          pending++
          try { res.end(JSON.stringify(await read(action, args))) }
          finally { pending-- }
        } catch (e) {
          res.statusCode = e.status || 500
          res.end(JSON.stringify({ ok: false, error: e.status ? e.message : 'CLI_FAILED' }))
        }
      }
    })
  }
}
