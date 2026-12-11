// Applies the SQL files in supabase/migrations/ in order, once each.
//   node apply.js --target=local|supabase
// Applied files are recorded in app_private.applied_migrations (a schema the web API does not expose).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectPg, parseTarget } from './lib.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const dir = path.resolve(here, '../../supabase/migrations')
const target = parseTarget(process.argv)
const pgc = await connectPg(target)

try {
  await pgc.query(`CREATE SCHEMA IF NOT EXISTS app_private;
    CREATE TABLE IF NOT EXISTS app_private.applied_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());`)
  const done = new Set((await pgc.query('SELECT name FROM app_private.applied_migrations')).rows.map((r) => r.name))
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
  let applied = 0
  for (const f of files) {
    if (done.has(f)) { console.log(`skip   ${f} (already applied)`); continue }
    const sql = fs.readFileSync(path.join(dir, f), 'utf8')
    await pgc.query('BEGIN')
    try {
      await pgc.query(sql)
      await pgc.query('INSERT INTO app_private.applied_migrations (name) VALUES ($1)', [f])
      await pgc.query('COMMIT')
      console.log(`apply  ${f}`)
      applied++
    } catch (e) {
      await pgc.query('ROLLBACK')
      throw new Error(`${f}: ${e.message}`)
    }
  }
  console.log(`\n${applied} migration(s) applied to ${target}.`)
} catch (e) {
  console.error('FAILED:', e.message)
  process.exitCode = 1
} finally {
  await pgc.end()
}
