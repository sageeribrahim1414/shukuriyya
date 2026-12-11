import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const here = path.dirname(fileURLToPath(import.meta.url))

// Return dates as plain 'YYYY-MM-DD' text instead of JS Date objects (which shift with timezones).
pg.types.setTypeParser(1082, (v) => v)

/** Reads KEY=VALUE pairs from the project's .env.local (never printed). */
export function loadEnv() {
  const file = path.resolve(here, '../../.env.local')
  const env = {}
  if (!fs.existsSync(file)) return env
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = raw.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  return env
}

export function parseTarget(argv) {
  const t = (argv.find((a) => a.startsWith('--target=')) || '--target=local').split('=')[1]
  if (!['local', 'supabase'].includes(t)) throw new Error('--target must be local or supabase')
  return t
}

export async function connectPg(target) {
  let cfg
  if (target === 'local') {
    cfg = { connectionString: process.env.PG_URL || 'postgresql://postgres@127.0.0.1:5433/shukuriyya' }
  } else {
    const url = loadEnv().SUPABASE_DB_URL
    if (!url || !/^postgres(ql)?:\/\//.test(url)) {
      throw new Error('SUPABASE_DB_URL in .env.local is missing or is not a postgresql:// connection string.')
    }
    // Split by hand: the LAST @ ends the password, so a password containing @ (or other symbols) still works.
    const rest = url.slice(url.indexOf('://') + 3)
    const at = rest.lastIndexOf('@')
    const cred = rest.slice(0, at)
    const hostPart = rest.slice(at + 1)
    const colon = cred.indexOf(':')
    const hostPort = hostPart.split('/')[0]
    const [host, port] = hostPort.split(':')
    const dec = (v) => { try { return decodeURIComponent(v) } catch { return v } }
    cfg = {
      host, port: Number(port || 5432), database: (hostPart.split('/')[1] || 'postgres').split('?')[0],
      user: dec(cred.slice(0, colon)), password: /%[0-9A-Fa-f]{2}/.test(cred.slice(colon + 1)) ? dec(cred.slice(colon + 1)) : cred.slice(colon + 1),
      ssl: { rejectUnauthorized: false },
    }
  }
  const client = new pg.Client(cfg)
  await client.connect()
  return client
}
