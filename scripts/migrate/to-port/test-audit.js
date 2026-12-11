// Proves the audit trail: the old system's history is carried over exactly, new activity is recorded by the
// database, and only people with the audit_view permission can read it (nobody can change it).
//   node test-audit.js --target=local|supabase
// Runs inside a transaction that is ROLLED BACK. MUTATE=1 weakens two rules; the run must then report failures.
import { connectPg, parseTarget } from '../lib.js'

const target = parseTarget(process.argv)
const c = await connectPg(target)
let pass = 0
const fails = []
const check = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++
  else fails.push(`${name}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`)
}
async function attempt(sql, params = []) {
  await c.query('SAVEPOINT a')
  try {
    const r = await c.query(sql, params)
    await c.query('RELEASE SAVEPOINT a')
    return { ok: true, n: r.rowCount, rows: r.rows }
  } catch (e) {
    await c.query('ROLLBACK TO a')
    return { ok: false, err: e.message }
  }
}
async function as(p, fn) {
  if (p.anon) await c.query('SET LOCAL ROLE anon')
  else {
    await c.query('SET LOCAL ROLE authenticated')
    await c.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
      [JSON.stringify({ sub: p.uid, email: p.email, role: 'authenticated' }), p.uid])
  }
  try { return await fn() } finally { await c.query('RESET ROLE') }
}
const rows = async (sql, params = []) => (await c.query(sql, params)).rows
const one = async (sql, params = []) => (await rows(sql, params))[0]
const HEADERS = JSON.stringify({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'user-agent': 'AuditTest/1.0' })

try {
  await c.query('BEGIN')

  if (process.env.MUTATE) {
    await c.query(`DROP POLICY audit_log_read ON public.audit_log; CREATE POLICY audit_log_read ON public.audit_log FOR SELECT TO authenticated USING ((SELECT app_private.is_active()))`)
    await c.query(`DROP TRIGGER trg_audit_immutable ON public.audit_log`)
  }

  // ------------------------------------------------------------ 1. the old system's history
  const old = await one(`SELECT
      (SELECT count(*) FROM public.db_sales WHERE created_date IS NOT NULL AND created_date::text <= app_private.legacy_cutoff()::text) sales,
      (SELECT count(*) FROM public.db_salespayments WHERE created_date IS NOT NULL AND created_date::text <= app_private.legacy_cutoff()::text) salespay,
      (SELECT count(*) FROM public.db_purchase WHERE created_date IS NOT NULL AND created_date::text <= app_private.legacy_cutoff()::text) purchase,
      (SELECT count(*) FROM public.db_expense WHERE created_date IS NOT NULL AND created_date::text <= app_private.legacy_cutoff()::text) expense,
      (SELECT count(*) FROM public.db_items WHERE created_date IS NOT NULL AND created_date::text <= app_private.legacy_cutoff()::text) items,
      (SELECT count(*) FROM public.db_customers WHERE created_date IS NOT NULL AND created_date::text <= app_private.legacy_cutoff()::text) customers,
      (SELECT count(*) FROM public.db_users WHERE created_date IS NOT NULL AND created_date::text <= app_private.legacy_cutoff()::text) users`)
  const leg = async (t) => Number((await one(`SELECT count(*) n FROM public.audit_log WHERE source='legacy' AND table_name=$1`, [t])).n)
  check('legacy: every sale has a "created" line', await leg('db_sales'), Number(old.sales))
  check('legacy: every sales payment', await leg('db_salespayments'), Number(old.salespay))
  check('legacy: every purchase', await leg('db_purchase'), Number(old.purchase))
  check('legacy: every expense', await leg('db_expense'), Number(old.expense))
  check('legacy: every item', await leg('db_items'), Number(old.items))
  check('legacy: every customer', await leg('db_customers'), Number(old.customers))
  check('legacy: every user', await leg('db_users'), Number(old.users))

  // each line carries who / when / where exactly as the original record did
  const bad = await one(`SELECT count(*) n FROM public.db_sales s JOIN public.audit_log a ON a.table_name='db_sales' AND a.record_id=s.id::text AND a.source='legacy'
      WHERE a.username IS DISTINCT FROM s.created_by OR a.ip IS DISTINCT FROM s.system_ip OR a.device IS DISTINCT FROM s.system_name
         OR (a.at AT TIME ZONE app_private.site_tz())::date IS DISTINCT FROM s.created_date
         OR to_char(a.at AT TIME ZONE app_private.site_tz(), 'HH12:MI:SS am') IS DISTINCT FROM lower(btrim(s.created_time))
         OR a.record_label IS DISTINCT FROM s.sales_code`)
  check('legacy: sale lines match who / date / time / IP / computer / invoice number', Number(bad.n), 0)
  const mapped = await one(`SELECT count(*) n FROM public.audit_log a WHERE source='legacy' AND username <> 'Unknown' AND user_id IS NULL AND EXISTS (SELECT 1 FROM public.db_users u WHERE upper(u.username)=upper(a.username))`)
  check('legacy: lines point to the staff profile when the user still exists', Number(mapped.n), 0)
  const tzTrim = await one(`SELECT app_private.site_tz() tz`)
  check('time zone ignores stray line breaks', tzTrim.tz === 'UTC' ? 'UTC' : 'real', 'real')

  // rebuilding is repeatable and never touches new activity
  await c.query(`INSERT INTO public.audit_log (source, action, summary, username) VALUES ('app','login','keep me','x')`)
  const before = Number((await one(`SELECT count(*) n FROM public.audit_log WHERE source='legacy'`)).n)
  const n1 = (await one(`SELECT app_private.rebuild_legacy_audit() n`)).n
  const n2 = (await one(`SELECT app_private.rebuild_legacy_audit() n`)).n
  check('rebuild gives the same count each time', [Number(n1), Number(n2)], [before, before])
  check('rebuild keeps new activity', Number((await one(`SELECT count(*) n FROM public.audit_log WHERE summary='keep me'`)).n), 1)

  // ------------------------------------------------------------ 2. people
  const mkRole = async (name, perms) => {
    const id = (await one(`INSERT INTO public.db_roles (role_name, status) VALUES ($1,1) RETURNING id`, [name])).id
    for (const k of perms) await c.query(`INSERT INTO public.db_permissions (role_id, permissions) VALUES ($1,$2)`, [id, k])
    return id
  }
  const mk = async (name, roleId) => {
    const email = `aud_${name}@test.invalid`
    const uid = (await one(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id`, [email])).id
    await c.query(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`aud_${name}`, email, roleId, uid])
    return { name, uid, email }
  }
  const superRole = (await one(`SELECT id FROM public.db_roles WHERE is_super LIMIT 1`)).id
  const clerk = await mk('clerk', await mkRole('aud_clerk', ['expense_add', 'expense_edit', 'expense_delete', 'expense_view', 'roles_add', 'roles_edit', 'roles_view']))
  const auditor = await mk('auditor', await mkRole('aud_auditor', ['audit_view']))
  const boss = await mk('boss', superRole)
  const stranger = { name: 'stranger', uid: (await one(`INSERT INTO auth.users (id,email,email_confirmed_at) VALUES (gen_random_uuid(),'aud_stranger@test.invalid',now()) RETURNING id`)).id, email: 'aud_stranger@test.invalid' }
  const readCount = (p) => as(p, async () => { const r = await attempt(`SELECT count(*)::int n FROM public.audit_log`); return r.ok ? r.rows[0].n : 'ERR' })
  const mark = Number((await one(`SELECT coalesce(max(id),0) m FROM public.audit_log`)).m)

  // ------------------------------------------------------------ 3. new activity is recorded by the database
  await c.query(`SELECT set_config('request.headers', $1, true)`, [HEADERS])
  let id
  await as(clerk, async () => {
    id = (await one(`INSERT INTO public.db_expense (expense_for, expense_amt, expense_date, category_id) VALUES ('audit test', 1500, current_date, (SELECT id FROM public.db_expense_category LIMIT 1)) RETURNING id`)).id
    await c.query(`UPDATE public.db_expense SET expense_amt = 2000 WHERE id = $1`, [id])
    await c.query(`UPDATE public.db_expense SET note = 'x' WHERE id = $1`, [id])
    await c.query(`DELETE FROM public.db_expense WHERE id = $1`, [id])
    await c.query(`SELECT public.audit_event('login')`)
  })
  const lines = await rows(`SELECT * FROM public.audit_log WHERE id > $1 AND table_name='db_expense' ORDER BY id`, [mark])
  check('expense: created, changed twice, deleted = 4 lines', lines.map((l) => l.action), ['created', 'updated', 'updated', 'deleted'])
  check('lines name the person who did it', [...new Set(lines.map((l) => l.username))], ['aud_clerk'])
  check('lines carry the real IP and device', [lines[0].ip, lines[0].device], ['203.0.113.9', 'AuditTest/1.0'])
  check('lines point to the staff profile', lines.every((l) => l.user_id != null), true)
  check('lines are marked as new activity', [...new Set(lines.map((l) => l.source))], ['app'])
  check('amount change recorded as 1500 -> 2000', lines[1].details.expense_amt.map(Number), [1500, 2000])
  check('only the changed fields are listed', Object.keys(lines[1].details), ['expense_amt'])
  check('delete keeps a copy of what was removed', Number(lines[3].details.expense_amt), 2000)
  check('summary is readable', lines[0].summary.startsWith('Created expense '), true)
  const login = await one(`SELECT * FROM public.audit_log WHERE id > $1 AND action='login'`, [mark])
  check('sign-in recorded for the person', [login.username, login.summary, login.ip], ['aud_clerk', 'Signed in', '203.0.113.9'])

  // derived figures changing on their own are not events
  const item = await one(`SELECT id FROM public.db_items LIMIT 1`)
  const m2 = Number((await one(`SELECT max(id) m FROM public.audit_log`)).m)
  await c.query(`UPDATE public.db_items SET stock = coalesce(stock,0) + 5 WHERE id = $1`, [item.id])
  check('stock recalculation is not logged', Number((await one(`SELECT count(*) n FROM public.audit_log WHERE id > $1`, [m2])).n), 0)
  await c.query(`UPDATE public.db_items SET item_name = item_name || ' x' WHERE id = $1`, [item.id])
  check('renaming an item is logged', Number((await one(`SELECT count(*) n FROM public.audit_log WHERE id > $1 AND table_name='db_items' AND action='updated'`, [m2])).n), 1)

  // keys never reach the trail
  const uidRow = await one(`SELECT id FROM public.db_users WHERE username='aud_clerk'`)
  await c.query(`UPDATE public.db_users SET mobile = '0800' WHERE id = $1`, [uidRow.id])
  const um = await one(`SELECT details::text t FROM public.audit_log WHERE table_name='db_users' AND record_id=$1 AND action='updated' ORDER BY id DESC LIMIT 1`, [String(uidRow.id)])
  check('user change is logged', um.t.includes('mobile'), true)
  const api = await one(`SELECT id FROM public.db_smsapi ORDER BY id LIMIT 1`)
  if (api) {
    await c.query(`UPDATE public.db_smsapi SET key_value = 'SecretValue123', info = coalesce(info,'') || ' z' WHERE id = $1`, [api.id])
    const k = await one(`SELECT details::text t FROM public.audit_log WHERE table_name='db_smsapi' AND record_id=$1 ORDER BY id DESC LIMIT 1`, [String(api.id)])
    check('SMS API key is never written to the trail', [k.t.includes('SecretValue123'), k.t.includes('key_value')], [false, false])
    check('...but the change itself is', k.t.includes('info'), true)
  }

  // bulk import (the data loader) stays silent
  const m3 = Number((await one(`SELECT max(id) m FROM public.audit_log`)).m)
  await c.query(`SELECT set_config('app.bulk_import','on',true)`)
  await c.query(`UPDATE public.db_items SET item_name = item_name || 'y' WHERE id = $1`, [item.id])
  await c.query(`SELECT set_config('app.bulk_import','off',true)`)
  check('bulk import writes no lines', Number((await one(`SELECT count(*) n FROM public.audit_log WHERE id > $1`, [m3])).n), 0)

  // role permission changes
  const m4 = Number((await one(`SELECT max(id) m FROM public.audit_log`)).m)
  let roleId
  await as(boss, async () => {
    roleId = (await one(`SELECT public.save_role(NULL, 'aud_newrole', 'd', 1, ARRAY['items_view','sales_view']) id`)).id
    await c.query(`SELECT public.save_role($1, 'aud_newrole', 'd', 1, ARRAY['items_view','items_add'])`, [roleId])
    await c.query(`SELECT public.save_role($1, 'aud_newrole', 'd', 1, ARRAY['items_view','items_add'])`, [roleId])
  })
  const pl = await rows(`SELECT details, summary FROM public.audit_log WHERE id > $1 AND action='permissions' ORDER BY id`, [m4])
  check('role: permission lines for create + one real change (the no-change save adds none)', pl.length, 2)
  check('role: says what was added and removed', [pl[1].details.added, pl[1].details.removed], [['items_add'], ['sales_view']])
  check('role: the role itself is logged too', Number((await one(`SELECT count(*) n FROM public.audit_log WHERE id > $1 AND table_name='db_roles' AND action='created'`, [m4])).n), 1)

  // ------------------------------------------------------------ 4. who may read, nobody may change
  check('auditor (audit_view) can read', (await readCount(auditor)) > 0, true)
  check('Super Admin can read', (await readCount(boss)) > 0, true)
  check('clerk without audit_view sees nothing', await readCount(clerk), 0)
  check('person with no staff profile sees nothing', await readCount(stranger), 0)
  check('signed-out visitor is refused', await readCount({ anon: true }), 'ERR')
  const filt = (p) => as(p, async () => (await attempt(`SELECT public.audit_filters()`)).ok)
  check('filters: auditor yes / clerk no / visitor no', [await filt(auditor), await filt(clerk), await filt({ anon: true })], [true, false, false])
  const ev = (p, a) => as(p, async () => (await attempt(`SELECT public.audit_event($1)`, [a])).ok)
  check('only login/logout events can be sent by the app', [await ev(clerk, 'login'), await ev(clerk, 'logout'), await ev(clerk, 'deleted')], [true, true, false])
  check('visitor cannot send events', await ev({ anon: true }, 'login'), false)
  // the automatic sign-out after inactivity says so; nothing else may be attached to an event
  const mIdle = Number((await one(`SELECT max(id) m FROM public.audit_log`)).m)
  check('inactivity sign-out accepted', (await as(clerk, () => attempt(`SELECT public.audit_event('logout', 'inactive')`))).ok, true)
  check('...and recorded as such', (await one(`SELECT summary FROM public.audit_log WHERE id > $1 AND action = 'logout'`, [mIdle])).summary, 'Signed out automatically after 3 minutes of inactivity')
  check('free-text notes are refused', [(await as(clerk, () => attempt(`SELECT public.audit_event('logout', 'whatever I like')`))).ok, (await as(clerk, () => attempt(`SELECT public.audit_event('login', 'inactive')`))).ok], [false, false])
  const m5 = Number((await one(`SELECT max(id) m FROM public.audit_log`)).m)
  await as(stranger, () => attempt(`SELECT public.audit_event('login')`))
  check('person with no profile leaves no line', Number((await one(`SELECT count(*) n FROM public.audit_log WHERE id > $1`, [m5])).n), 0)

  for (const p of [auditor, boss, clerk]) {
    check(`${p.name}: cannot insert`, (await as(p, () => attempt(`INSERT INTO public.audit_log (action, summary) VALUES ('login','forged')`))).ok, false)
    check(`${p.name}: cannot edit`, (await as(p, () => attempt(`UPDATE public.audit_log SET summary = 'x'`))).ok && (await as(p, () => attempt(`UPDATE public.audit_log SET summary = 'x'`))).n > 0, false)
    check(`${p.name}: cannot delete`, (await as(p, () => attempt(`DELETE FROM public.audit_log`))).ok, false)
  }
  const owner = await attempt(`DELETE FROM public.audit_log WHERE id = (SELECT max(id) FROM public.audit_log)`)
  check('even the database owner cannot delete a line', owner.ok, false)
  check('...or edit one', (await attempt(`UPDATE public.audit_log SET summary='x' WHERE id = (SELECT max(id) FROM public.audit_log)`)).ok, false)
  check('...or empty the trail', (await attempt(`TRUNCATE public.audit_log`)).ok, false)
  check('app code cannot call the internal writer', (await as(boss, () => attempt(`SELECT app_private.audit_write('login','x','x','1','x','forged',NULL)`))).ok, false)

  // the legacy lines are visible to the auditor with the original who / when
  const sample = await as(auditor, async () => (await attempt(`SELECT username, summary FROM public.audit_log WHERE source='legacy' AND table_name='db_sales' ORDER BY at LIMIT 1`)).rows[0])
  check('auditor sees old history', Boolean(sample && sample.summary.startsWith('Created sale ')), true)
} finally {
  await c.query('ROLLBACK').catch(() => {})
  await c.end()
}

console.log(`\n${pass} checks passed, ${fails.length} failed.`)
if (fails.length) { console.log(fails.map((f) => ' - ' + f).join('\n')); console.log('\nRESULT: PROBLEMS FOUND'); process.exit(1) }
console.log('\nRESULT: THE AUDIT TRAIL WORKS AS DESIGNED.')
