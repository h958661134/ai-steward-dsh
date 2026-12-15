import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const [repo, sha] = process.argv.slice(2)
if (!repo || !/^[a-f0-9]{40}$/.test(sha)) throw Error('node sync-core.js <repo> <sha>')
const file = name => execFileSync('git', ['-C', repo, 'show', sha + ':' + name])
const version = file('SKILL.md').toString().match(/skill_version: "([\d.]+)"/)[1]
const api = Number(file('scripts/browse.py').toString().match(/^API = (\d+)$/m)[1])
// Catalog operations require browse API 2.
const compatible = { minVersion: '2.5.0', api: [2, 2], reviewApi: [1, 1] }
const files = {}
mkdirSync('lib/core', { recursive: true })
const reviewApi = Number(file('scripts/review.py').toString().match(/^API = (\d+)$/m)[1])
for (const name of ['browse.py', 'memory.py', 'layout.py', 'steward.py', 'redact.py', 'review.py', 'curate.py','book_model.py','history.py','catalog.py','handbook.py']) {
  const data = file('scripts/' + name)
  files[name] = createHash('sha256').update(data).digest('hex')
  writeFileSync('lib/core/' + name, data)
}
writeFileSync('core.lock', JSON.stringify({ version, sha, api, reviewApi, compatible, files }, null, 2) + '\n')
