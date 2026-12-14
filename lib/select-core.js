import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

export const lock = JSON.parse(readFileSync(new URL('../core.lock', import.meta.url)))
export const bundled = new URL('./core/', import.meta.url)
export const python = process.platform === 'win32' ? 'python.exe' : 'python3'
export const flags = ['-B', '-I', '-S', '-X', 'utf8']
const execute = promisify(execFile)
const versionPattern = /^\d{1,6}\.\d{1,6}(?:\.\d{1,6})?$/

async function* candidates(catalog) {
  const cwd = process.cwd()
  if (process.env.AI_STEWARD_SKILL_DIR) yield resolve(process.env.AI_STEWARD_SKILL_DIR)
  for (const root of [cwd, homedir()]) yield join(root, '.agents', 'skills', 'ai-steward')
  // Let dsh resolve its own customSkillDirs, home overrides and provider ordering.
  try {
    const skills = await catalog?.list({ cwd, signal: AbortSignal.timeout(2000) })
    const skill = skills?.find(s => s.name === 'ai-steward')
    const base = skill?.resourceBase
    if (base?.kind === 'directory' && !base.host && isAbsolute(base.path)) yield base.path
    else if (!base && skill?.path && isAbsolute(skill.path)) yield dirname(skill.path)
  } catch { /* Optional catalog unavailable. */ }
}

async function installed(catalog) {
  for await (const root of candidates(catalog)) {
    try {
      const md = await readFile(join(root, 'SKILL.md'), 'utf8')
      const header = md.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)?.[1]
      if (!header || !/^name:[ \t]*(["']?)ai-steward\1[ \t]*(?:#.*)?$/m.test(header)) continue
      const path = join(root, 'scripts')
      if ((await stat(path)).isDirectory()) {
        return { path, version: header.match(/^\s*skill_version:\s*["']?([\d.]+)/m)?.[1] }
      }
    } catch { /* Not an installed skill. */ }
  }
}

async function probe(path) {
  try {
    const { stdout } = await execute(python, [...flags, 'steward.py', 'version', '--json'],
      { cwd: path, windowsHide: true, timeout: 3000, maxBuffer: 16384 })
    return JSON.parse(stdout)
  } catch (e) {
    // Original 2.4 rejects the version subcommand with argparse exit 2.
    if (e.code !== 2 || !e.stderr?.includes('invalid choice')) throw e
    const browse = await readFile(join(path, 'browse.py'), 'utf8')
    const review = await readFile(join(path, 'review.py'), 'utf8')
    const api = source => Number(source.match(/^API = (\d+)$/m)?.[1])
    return { version: browse.match(/^VERSION = "([\d.]+)"$/m)?.[1], api: api(browse), reviewApi: api(review) }
  }
}

function compatible(info) {
  if (typeof info?.version !== 'string' || !versionPattern.test(info.version)) return false
  const { minVersion, api, reviewApi } = lock.compatible
  const within = (n, [low, high]) => Number.isInteger(n) && n >= low && n <= high
  return info.version.localeCompare(minVersion, 'en', { numeric: true }) >= 0 &&
    within(info.api, api) && within(info.reviewApi, reviewApi)
}

export async function selectCore(catalog) {
  const fallback = { source: 'bundled', path: fileURLToPath(bundled), version: lock.version,
    api: lock.api, reviewApi: lock.reviewApi }
  const skill = await installed(catalog)
  if (!skill) return fallback
  let version = skill.version
  try {
    const info = await probe(skill.path)
    if (typeof info?.version === 'string' && versionPattern.test(info.version)) version = info.version
    if (compatible(info)) {
      for (const file of ['browse.py', 'review.py']) {
        if (!(await stat(join(skill.path, file))).isFile()) throw Error()
      }
      return { source: 'installed', path: skill.path, version, api: info.api, reviewApi: info.reviewApi }
    }
  } catch { /* Missing, broken or unresponsive version probe. */ }
  return { ...fallback, incompatible: versionPattern.test(version) ? version : '未知' }
}
