// Brings the system back from a backup file made on Settings > Backup.
//
//   node restore-backup.js --file=shukuriyya-backup-2026-11-23-1530.json.gz --target=local
//   node restore-backup.js --file=... --target=supabase --confirm-restore [--replace]
//
// It REPLACES everything in the target database with the contents of the file, in ONE transaction: if anything fails,
// nothing is changed. Before touching a database that already holds records it writes a safety copy of them
// (scripts/migrate/backups/before-restore-*.json.gz) and refuses to go on unless --replace is given.
// The target must already have the database structure (node apply.js --target=... first).
// Staff sign-in passwords are not in a backup: profiles whose sign-in no longer exists are kept but left unlinked;
// give each person a new temporary password under Users & Roles (key button).
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { connectPg, parseTarget } from './lib.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const arg = (n) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').split('=').slice(1).join('=')
const target = parseTarget(process.argv)
const file = arg('file')
const replace = process.argv.includes('--replace')
if (!file || !fs.existsSync(file)) { console.error('Usage: node restore-backup.js --file=<backup file> --target=local|supabase [--confirm-restore] [--replace]'); process.exit(2) }
if (target === 'supabase' && !process.argv.includes('--confirm-restore')) { console.error('Refusing: restoring into the real database needs --confirm-restore'); process.exit(2) }

// ---- read and check the file
let raw = fs.readFileSync(file)
if (raw[0] === 0x1f && raw[1] === 0x8b) raw = zlib.gunzipSync(raw)
const bk = JSON.parse(raw.toString('utf8'))
if (bk?.format !== 'shukuriyya-backup' || bk.version !== 1) { console.error('This is not a Shukuriyya backup file.'); process.exit(2) }
let wanted = 0
for (const [name, count] of Object.entries(bk.counts)) {
  if (bk.tables[name]?.length !== count) { console.error(`The table ${name} has ${bk.tables[name]?.length ?? 0} records but the backup says ${count}: the file is incomplete.`); process.exit(2) }
  wanted += count
}
const sum = crypto.createHash('sha256').update(JSON.stringify({ counts: bk.counts, tables: bk.tables })).digest('hex')
if (sum !== bk.checksum) { console.error('The backup file has been changed or damaged: its checksum does not match.'); process.exit(2) }
console.log(`Backup of ${bk.created_at} by ${bk.created_by}: ${Object.keys(bk.counts).length} tables, ${wanted} records. File checks out.`)

const c = await connectPg(target)
try {
  // ---- is the target ready for it?
  const have = new Set((await c.query('SELECT name FROM app_private.applied_migrations')).rows.map((r) => r.name))
  const lacking = (bk.migrations || []).filter((m) => !have.has(m))
  if (lacking.length) throw new Error(`The target database is missing structure the backup needs (${lacking.join(', ')}). Run: node apply.js --target=${target}`)

  const publicTables = (await c.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`)).rows.map((r) => r.table_name)
  const unknown = Object.keys(bk.counts).filter((n) => n !== 'app_private.app_settings' && !publicTables.includes(n))
  if (unknown.length) throw new Error(`The backup has tables this database does not know: ${unknown.join(', ')}`)

  // ---- safety copy of what is there now
  const existing = Number((await c.query('SELECT count(*) n FROM db_sales')).rows[0].n) + Number((await c.query('SELECT count(*) n FROM db_customers')).rows[0].n)
  if (existing > 0) {
    if (!replace) throw new Error('The target database already holds records. Add --replace to overwrite them (a safety copy is written first).')
    const dump = {}
    for (const t of publicTables) dump[t] = (await c.query(`SELECT * FROM "${t}"`)).rows
    dump['app_private.app_settings'] = (await c.query('SELECT * FROM app_private.app_settings')).rows
    const dir = path.join(here, 'backups'); fs.mkdirSync(dir, { recursive: true })
    const out = path.join(dir, `before-restore-${target}-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)}.json.gz`)
    fs.writeFileSync(out, zlib.gzipSync(JSON.stringify(dump)))
    console.log(`Safety copy of the current data written: ${out}`)
  }

  // ---- table order: parents before children (foreign keys)
  const fks = (await c.query(`SELECT tc.table_name AS child, ccu.table_name AS parent FROM information_schema.table_constraints tc
      JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.constraint_schema
     WHERE tc.constraint_type='FOREIGN KEY' AND tc.table_schema='public'`)).rows
  const deps = new Map(publicTables.map((t) => [t, new Set()]))
  for (const { child, parent } of fks) if (child !== parent && deps.has(parent)) deps.get(child)?.add(parent)
  const order = []; const done = new Set()
  while (order.length < publicTables.length) {
    const ready = publicTables.filter((t) => !done.has(t) && [...deps.get(t)].every((p) => done.has(p)))
    if (!ready.length) throw new Error('Circular foreign keys, cannot order tables')
    for (const t of ready) { order.push(t); done.add(t) }
  }

  const authIds = new Set((await c.query('SELECT id::text FROM auth.users')).rows.map((r) => r.id))
  await c.query('BEGIN')
  await c.query(`SELECT set_config('app.bulk_import', 'on', true), set_config('app.audit_maint', 'on', true)`)
  await c.query(`TRUNCATE ${publicTables.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY`)

  let restored = 0
  let unlinked = 0
  for (const table of order) {
    const rows = bk.tables[table] || []
    if (!rows.length) continue
    const colInfo = (await c.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [table])).rows.map((r) => r.column_name)
    const cols = Object.keys(rows[0]).filter((k) => colInfo.includes(k))   // a column the database no longer has is skipped; a new one takes its default
    for (let i = 0; i < rows.length; i += 400) {
      const chunk = rows.slice(i, i + 400)
      const params = []
      const tuples = chunk.map((row) => `(${cols.map((k) => {
        let v = row[k] ?? null
        if (table === 'db_users' && k === 'auth_user_id' && v !== null && !authIds.has(v)) { v = null; unlinked++ }   // that sign-in no longer exists here
        params.push(v)
        return `$${params.length}`
      }).join(',')})`)
      await c.query(`INSERT INTO "${table}" (${cols.map((k) => `"${k}"`).join(',')}) VALUES ${tuples.join(',')}`, params)
    }
    restored += rows.length
  }
  await c.query('DELETE FROM app_private.app_settings')
  for (const r of bk.tables['app_private.app_settings'] || []) { await c.query('INSERT INTO app_private.app_settings (key, value) VALUES ($1, $2)', [r.key, r.value]); restored++ }

  // numbering continues after the highest restored id
  const idCols = await c.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public' AND is_identity='YES'`)
  for (const { table_name, column_name } of idCols.rows) {
    await c.query(`SELECT setval(pg_get_serial_sequence($1, $2), COALESCE(MAX("${column_name}"), 1), MAX("${column_name}") IS NOT NULL) FROM "${table_name}"`, [`"${table_name}"`, column_name])
  }
  await c.query(`SELECT set_config('app.audit_maint', 'off', true)`)

  // ---- prove it: every table must hold exactly what the backup says
  const bad = []
  for (const [name, count] of Object.entries(bk.counts)) {
    const sql = name === 'app_private.app_settings' ? 'SELECT count(*)::int n FROM app_private.app_settings' : `SELECT count(*)::int n FROM public."${name}"`
    const n = (await c.query(sql)).rows[0].n
    if (n !== count) bad.push(`${name}: ${n} instead of ${count}`)
  }
  if (bad.length) throw new Error('Counts do not match after restoring: ' + bad.join('; '))
  await c.query('COMMIT')
  console.log(`\nDONE: ${restored} records restored into ${Object.keys(bk.counts).length} tables on ${target}. Every table matches the backup.`)
  if (unlinked) console.log(`Note: ${unlinked} staff profile(s) had a sign-in that does not exist here. Give each a temporary password under Users & Roles (key button).`)
} catch (e) {
  await c.query('ROLLBACK').catch(() => {})
  console.error('\nFAILED, nothing was changed:', e.message)
  process.exitCode = 1
} finally {
  await c.end()
}
