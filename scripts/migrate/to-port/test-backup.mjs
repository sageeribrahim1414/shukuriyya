// Proves the backup button and the restore tool end to end.
//   node --experimental-strip-types test-backup.mjs --source=local|supabase
// 1. Who may take a backup (checked in a rolled-back transaction on the local copy).
// 2. A backup is taken exactly as the Settings > Backup page takes it (the same code), from the chosen database, read-only.
// 3. It is restored into a brand-new empty database, and every table is compared value by value with the source.
// 4. Damaged or incomplete files are refused and leave the database untouched; an overwrite needs --replace.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import pg from 'pg'
import { connectPg } from '../lib.js'
import { collectBackup, encodeBackup, verifyBackup } from '../../src/lib/backup.ts'

const here = import.meta.dirname
const source = (process.argv.find((a) => a.startsWith('--source=')) || '--source=local').split('=')[1]
let pass = 0
const fails = []
const check = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else fails.push(`${name}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`) }
const run = (script, args, env = {}) => spawnSync('node', [path.join(here, script), ...args], { encoding: 'utf8', env: { ...process.env, ...env } })

// ================================================================ 1. permissions (local copy, rolled back)
{
  const c = await connectPg('local')
  async function attempt(sql, p = []) { await c.query('SAVEPOINT a'); try { const r = await c.query(sql, p); await c.query('RELEASE SAVEPOINT a'); return { ok: true, rows: r.rows } } catch (e) { await c.query('ROLLBACK TO a'); return { ok: false, err: e.message } } }
  async function as(p, fn) {
    if (p.anon) await c.query('SET LOCAL ROLE anon')
    else { await c.query('SET LOCAL ROLE authenticated'); await c.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: p.uid, role: 'authenticated' }), p.uid]) }
    try { return await fn() } finally { await c.query('RESET ROLE') }
  }
  const call = (p, sql, params) => as(p, () => attempt(sql, params))
  await c.query('BEGIN')
  const mkRole = async (name, perms) => { const id = (await c.query(`INSERT INTO db_roles (role_name, status) VALUES ($1,1) RETURNING id`, [name])).rows[0].id; for (const k of perms) await c.query(`INSERT INTO db_permissions (role_id, permissions) VALUES ($1,$2)`, [id, k]); return id }
  const mk = async (name, roleId) => { const uid = (await c.query(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id`, [`bk_${name}@test.invalid`])).rows[0].id; await c.query(`INSERT INTO db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`bk_${name}`, `bk_${name}@test.invalid`, roleId, uid]); return { uid } }
  const superRole = (await c.query(`SELECT id FROM db_roles WHERE is_super LIMIT 1`)).rows[0].id
  const boss = await mk('boss', superRole)
  const holder = await mk('holder', await mkRole('bk_holder', ['backup_download']))
  const staff = await mk('staff', await mkRole('bk_staff', ['sales_view', 'users_view', 'audit_view']))
  const anon = { anon: true }
  const fns = [['backup_manifest()', []], ['backup_rows($1, 0, 10)', ['db_items']], ['record_backup(1, 1)', []], ['last_backup()', []]]
  for (const [sig, params] of fns) {
    check(`${sig}: staff without the permission refused`, (await call(staff, `SELECT public.${sig}`, params)).ok, false)
    check(`${sig}: visitor refused`, (await call(anon, `SELECT public.${sig}`, params)).ok, false)
    check(`${sig}: Super Admin allowed`, (await call(boss, `SELECT public.${sig}`, params)).ok, true)
    check(`${sig}: a holder of backup_download allowed`, (await call(holder, `SELECT public.${sig}`, params)).ok, true)
  }
  check('unknown table refused', (await call(boss, `SELECT public.backup_rows('pg_catalog.pg_user', 0, 10)`)).ok, false)
  check('SQL-looking table name refused', (await call(boss, `SELECT public.backup_rows('db_items; drop table db_items', 0, 10)`)).ok, false)
  check('page size above 2000 refused', (await call(boss, `SELECT public.backup_rows('db_items', 0, 5000)`)).ok, false)
  check('the audit log may not be read through a back door by staff', (await call(staff, `SELECT public.backup_rows('audit_log', 0, 10)`)).ok, false)
  const man = (await call(boss, `SELECT public.backup_manifest() AS m`)).rows[0].m
  const live = (await c.query(`SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`)).rows[0].n
  check('manifest lists every public table plus the app settings', man.tables.length, live + 1)
  let countsOk = true
  for (const t of man.tables) { const n = Number((await c.query(t.name.includes('.') ? `SELECT count(*) n FROM ${t.name}` : `SELECT count(*) n FROM public."${t.name}"`)).rows[0].n); if (n !== Number(t.rows)) countsOk = false }
  check('manifest counts equal the real counts', countsOk, true)
  await call(boss, `SELECT public.record_backup(3, 1234)`)
  check('a download is written to the audit trail', Number((await c.query(`SELECT count(*) n FROM audit_log WHERE entity='Backup' AND summary = 'Downloaded a backup (3 tables, 1234 records)'`)).rows[0].n), 1)
  check('last_backup tells who and when', (await call(boss, `SELECT public.last_backup() AS r`)).rows[0].r.summary, 'Downloaded a backup (3 tables, 1234 records)')
  await c.query('ROLLBACK'); await c.end()
}

// ================================================================ 2. take a backup the way the page does
const src = await connectPg(source)
await src.query(`SET TimeZone = 'UTC'`)
let sup = (await src.query(`SELECT u.auth_user_id FROM db_users u JOIN db_roles r ON r.id = u.role_id WHERE r.is_super AND u.auth_user_id IS NOT NULL AND u.status = 1 ORDER BY u.id LIMIT 1`)).rows[0]
let borrowed = false
if (!sup && source === 'local') {
  // the pristine local copy has no sign-ins: lend it a temporary Super Admin, undone at the end (the comparison below sees it on both sides)
  await src.query('BEGIN'); borrowed = true
  const uid = (await src.query(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), 'bk_src@test.invalid', now()) RETURNING id`)).rows[0].id
  await src.query(`INSERT INTO db_users (username, email, role_id, status, auth_user_id) VALUES ('bk_src', 'bk_src@test.invalid', (SELECT id FROM db_roles WHERE is_super LIMIT 1), 1, $1)`, [uid])
  sup = { auth_user_id: uid }
}
if (!sup) { console.log('No linked Super Admin in the source database; cannot take a backup as one.'); process.exit(2) }
await src.query(`SELECT set_config('request.jwt.claim.sub', $1, false)`, [sup.auth_user_id])
const rpc = async (fn, args = {}) => {
  const keys = Object.keys(args)
  const r = await src.query(`SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) AS r`, keys.map((k) => args[k]))
  return r.rows[0].r
}
const t0 = Date.now()
const file = await collectBackup(rpc, 'test-backup', () => undefined)
const proof = await verifyBackup(file)
const { blob, name } = await encodeBackup(file)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shukuriyya-bk-'))
const bkPath = path.join(tmp, name)
fs.writeFileSync(bkPath, Buffer.from(await blob.arrayBuffer()))
console.log(`Backup of ${source}: ${proof.tables} tables, ${proof.records} records, ${(fs.statSync(bkPath).size / 1024).toFixed(0)} KB (${name}) in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
check('backup file passes its own checks', proof.records > 0 && proof.tables >= 45, true)
check('file is gzip', fs.readFileSync(bkPath).subarray(0, 2).toString('hex'), '1f8b')

// ================================================================ 3. restore into a brand-new empty database
const admin = new pg.Client({ connectionString: 'postgresql://postgres@127.0.0.1:5433/postgres' })
await admin.connect()
await admin.query(`DROP DATABASE IF EXISTS shukuriyya_restore WITH (FORCE)`)
await admin.query(`CREATE DATABASE shukuriyya_restore`)
await admin.end()
const URL = 'postgresql://postgres@127.0.0.1:5433/shukuriyya_restore'
{
  const s = new pg.Client({ connectionString: URL }); await s.connect()
  await s.query(fs.readFileSync(path.join(here, 'local-auth-stub.sql'), 'utf8'))
  await s.end()
}
const applied = run('apply.js', ['--target=local'], { PG_URL: URL })
check('empty database gets the structure', applied.status, 0)

const noConfirm = run('restore-backup.js', [`--file=${bkPath}`, '--target=supabase'], { PG_URL: URL })
check('restoring into the real database needs --confirm-restore', noConfirm.status, 2)

const r1 = run('restore-backup.js', [`--file=${bkPath}`, '--target=local'], { PG_URL: URL })
check('restore into the empty database succeeds', r1.status, 0)
console.log((r1.stdout || '').split('\n').filter((l) => /DONE|Note|File checks/.test(l)).join('\n'))

const dst = new pg.Client({ connectionString: URL }); await dst.connect()
await dst.query(`SET TimeZone = 'UTC'`)
const tables = Object.keys(file.counts)
let identical = 0
const different = []
for (const t of tables) {
  const isApp = t === 'app_private.app_settings'
  const from = isApp ? 'app_private.app_settings' : `public."${t}"`
  // the only expected difference: a restored profile is not tied to a sign-in that does not exist in the new database
  const expr = t === 'db_users' ? `to_jsonb(x) - 'auth_user_id'` : `to_jsonb(x)`
  const q = `SELECT count(*)::int n, md5(coalesce(string_agg((${expr})::text, '|' ORDER BY ${isApp ? 'x.key' : 'x.id'}), '')) h FROM ${from} x`
  const a = (await src.query(q)).rows[0]
  const b = (await dst.query(q)).rows[0]
  if (a.n === b.n && a.h === b.h) identical++; else different.push(`${t}: source ${a.n} rows, restored ${b.n} rows${a.h === b.h ? '' : ' (values differ)'}`)
}
check(`every one of the ${tables.length} tables is identical value by value`, different, [])
check('tables identical', identical, tables.length)
// money totals as a business check
const money = `SELECT (SELECT round(sum(grand_total),2) FROM db_sales)::text s, (SELECT round(sum(payment),2) FROM db_salespayments)::text p, (SELECT round(sum(grand_total),2) FROM db_purchase)::text u, (SELECT count(*) FROM audit_log)::text a`
check('money totals and audit-trail size match', (await dst.query(money)).rows[0], (await src.query(money)).rows[0])
// numbering continues
const seq = (await dst.query(`INSERT INTO db_expense_category (category_name, status) VALUES ('seq probe', 1) RETURNING id`)).rows[0].id
const maxSrc = Number((await src.query(`SELECT max(id) m FROM db_expense_category`)).rows[0].m)
check('new records continue the numbering after a restore', Number(seq) > maxSrc, true)
await dst.query(`DELETE FROM db_expense_category WHERE id = $1`, [seq])
// the restored system works: the audit trail still guards itself
check('restored audit trail is still append-only', (await dst.query(`UPDATE audit_log SET summary = 'x' WHERE id = (SELECT max(id) FROM audit_log)`).then(() => 'edited', () => 'refused')), 'refused')

// ================================================================ 4. bad files and safety
const before = (await dst.query(`SELECT count(*)::int n FROM db_sales`)).rows[0].n
const again = run('restore-backup.js', [`--file=${bkPath}`, '--target=local'], { PG_URL: URL })
check('overwriting a database that has records needs --replace', [again.status, /--replace/.test(again.stderr)], [1, true])
const text = zlib.gunzipSync(fs.readFileSync(bkPath)).toString('utf8')
const w = (n, s) => { const p = path.join(tmp, n); fs.writeFileSync(p, zlib.gzipSync(s)); return p }
const damaged = JSON.parse(text); const firstSale = damaged.tables.db_sales[0]; firstSale.grand_total = '999999.99'
const incomplete = JSON.parse(text); incomplete.tables.db_sales.pop()
const notBackup = '{"hello": "world"}'
for (const [label, p] of [['a changed value (damaged file)', w('damaged.json.gz', JSON.stringify(damaged))], ['a missing record (incomplete file)', w('incomplete.json.gz', JSON.stringify(incomplete))], ['a file that is not a backup', w('other.json.gz', notBackup)]]) {
  const r = run('restore-backup.js', [`--file=${p}`, '--target=local', '--replace'], { PG_URL: URL })
  check(`refused: ${label}`, r.status, 2)
}
check('refused files changed nothing', (await dst.query(`SELECT count(*)::int n FROM db_sales`)).rows[0].n, before)
const replaced = run('restore-backup.js', [`--file=${bkPath}`, '--target=local', '--replace'], { PG_URL: URL })
check('--replace restores again and writes a safety copy first', [replaced.status, /Safety copy of the current data written/.test(replaced.stdout)], [0, true])
const sc = fs.readdirSync(path.join(here, 'backups')).filter((f) => f.startsWith('before-restore-local-'))
check('safety copy exists', sc.length > 0, true)
for (const f of sc) fs.rmSync(path.join(here, 'backups', f))
// a restore that dies halfway leaves the database as it was: break one value so an insert fails
const poisoned = JSON.parse(text); poisoned.tables.db_sales[poisoned.tables.db_sales.length - 1].sales_date = 'not a date'
poisoned.checksum = (await import('node:crypto')).createHash('sha256').update(JSON.stringify({ counts: poisoned.counts, tables: poisoned.tables })).digest('hex')
const rp = run('restore-backup.js', [`--file=${w('poisoned.json.gz', JSON.stringify(poisoned))}`, '--target=local', '--replace'], { PG_URL: URL })
check('a restore that fails midway changes nothing (all or nothing)', [rp.status, (await dst.query(`SELECT count(*)::int n FROM db_sales`)).rows[0].n], [1, before])
for (const f of fs.readdirSync(path.join(here, 'backups')).filter((f) => f.startsWith('before-restore-local-'))) fs.rmSync(path.join(here, 'backups', f))

await dst.end()
if (borrowed) await src.query('ROLLBACK')
await src.end()
fs.rmSync(tmp, { recursive: true, force: true })
const admin2 = new pg.Client({ connectionString: 'postgresql://postgres@127.0.0.1:5433/postgres' }); await admin2.connect()
await admin2.query(`DROP DATABASE IF EXISTS shukuriyya_restore WITH (FORCE)`); await admin2.end()

console.log(`\n${pass} checks passed, ${fails.length} failed.`)
if (fails.length) { console.log(fails.map((f) => ' - ' + f).join('\n')); console.log('\nRESULT: PROBLEMS FOUND'); process.exit(1) }
console.log('\nRESULT: A BACKUP RESTORES EXACTLY, AND BAD FILES ARE REFUSED.')
