// Proves creating staff and their sign-ins from the app: who may do it, what is written, password rules,
// forced password change, and clean removal. Runs inside a transaction that is ROLLED BACK.
//   node test-staff.js --target=local|supabase       MUTATE=1 weakens two rules; the run must then fail.
import { connectPg, parseTarget } from './lib.js'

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
  try { const r = await c.query(sql, params); await c.query('RELEASE SAVEPOINT a'); return { ok: true, rows: r.rows } }
  catch (e) { await c.query('ROLLBACK TO a'); return { ok: false, err: e.message } }
}
async function as(p, fn) {
  if (p.anon) await c.query('SET LOCAL ROLE anon')
  else {
    await c.query('SET LOCAL ROLE authenticated')
    await c.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: p.uid, email: p.email, role: 'authenticated' }), p.uid])
  }
  try { return await fn() } finally { await c.query('RESET ROLE') }
}
const rows = async (s, p = []) => (await c.query(s, p)).rows
const one = async (s, p = []) => (await rows(s, p))[0]
const n = async (s, p = []) => Number((await one(s, p)).n)
const rpc = (p, fn, ...args) => as(p, () => attempt(`SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) AS r`, args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a))))
const GOOD = 'Temp-Pass-2026'

try {
  await c.query('BEGIN')
  const mkRole = async (name, perms) => {
    const id = (await one(`INSERT INTO public.db_roles (role_name, status) VALUES ($1,1) RETURNING id`, [name])).id
    for (const k of perms) await c.query(`INSERT INTO public.db_permissions (role_id, permissions) VALUES ($1,$2)`, [id, k])
    return id
  }
  const mk = async (name, roleId) => {
    const email = `st_${name}@test.invalid`
    const uid = (await one(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id`, [email])).id
    await c.query(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`st_${name}`, email, roleId, uid])
    return { name, uid, email, id: (await one(`SELECT id FROM public.db_users WHERE username=$1`, [`st_${name}`])).id }
  }
  const superRole = (await one(`SELECT id FROM public.db_roles WHERE is_super LIMIT 1`)).id
  const staffRole = await mkRole('st_staff', ['items_view'])
  const mgr = await mk('mgr', await mkRole('st_mgr', ['users_add', 'users_edit', 'users_delete', 'users_view']))
  const viewer = await mk('viewer', await mkRole('st_viewer', ['users_view']))
  const boss = await mk('boss', superRole)
  const anon = { anon: true }
  if (process.env.MUTATE) {
    await c.query(`INSERT INTO public.db_permissions (role_id, permissions) SELECT role_id, k FROM public.db_users u CROSS JOIN (VALUES ('users_add'),('users_edit'),('users_delete')) v(k) WHERE u.username='st_viewer'`)
  }
  const person = { username: 'st_new_one', email: 'New.One@Test.invalid', firstname: 'New', lastname: 'One', mobile: '0800', role_id: staffRole, password: GOOD, make_login: true }

  // ---------------------------------------------------------------- who may create
  check('visitor refused', (await rpc(anon, 'create_staff', person)).ok, false)
  check('viewer (no users_add) refused', (await rpc(viewer, 'create_staff', person)).ok, false)
  check('super role cannot be given by a non-super', (await rpc(mgr, 'create_staff', { ...person, role_id: superRole, username: 'st_x', email: 'x@test.invalid' })).ok, false)

  // ---------------------------------------------------------------- password rules
  check('short password refused', (await rpc(mgr, 'create_staff', { ...person, password: 'short' })).ok, false)
  check('password equal to email refused', (await rpc(mgr, 'create_staff', { ...person, password: 'new.one@test.invalid' })).ok, false)
  check('bad email refused', (await rpc(mgr, 'create_staff', { ...person, email: 'nope' })).ok, false)
  check('no role refused', (await rpc(mgr, 'create_staff', { ...person, role_id: null })).ok, false)
  check('nothing was created by the refused tries', await n(`SELECT count(*) n FROM public.db_users WHERE username IN ('st_new_one','st_x')`), 0)

  // ---------------------------------------------------------------- create with a sign-in
  const made = await rpc(mgr, 'create_staff', person)
  check('created', [made.ok, made.rows?.[0]?.r?.login_created], [true, true])
  const prof = await one(`SELECT * FROM public.db_users WHERE username='st_new_one'`)
  check('profile: email lower-cased, active, must change password, owner recorded', [prof.email, prof.status, prof.must_change_password, prof.created_by], ['new.one@test.invalid', 1, true, 'st_mgr'])
  const au = await one(`SELECT * FROM auth.users WHERE id = $1`, [prof.auth_user_id])
  check('sign-in row has the same shape Supabase writes', [au.aud, au.role, au.email, au.confirmation_token, au.recovery_token, au.email_change, au.raw_app_meta_data, au.raw_user_meta_data.email_verified, au.email_confirmed_at !== null], ['authenticated', 'authenticated', 'new.one@test.invalid', '', '', '', { provider: 'email', providers: ['email'] }, true, true])
  check('password is stored hashed (bcrypt) and checks out', [au.encrypted_password.startsWith('$2'), (await one(`SELECT extensions.crypt($1, $2) = $2 AS ok`, [GOOD, au.encrypted_password])).ok, au.encrypted_password.includes(GOOD)], [true, true, false])
  const idn = await one(`SELECT * FROM auth.identities WHERE user_id = $1`, [au.id])
  check('identity row: email provider, id = login id', [idn.provider, idn.provider_id, idn.identity_data.sub, idn.identity_data.email, idn.email], ['email', au.id, au.id, 'new.one@test.invalid', 'new.one@test.invalid'])
  check('profile is linked to the login', prof.auth_user_id, au.id)
  check('duplicate username refused (any case)', (await rpc(mgr, 'create_staff', { ...person, username: 'ST_NEW_ONE', email: 'other@test.invalid' })).ok, false)
  check('duplicate email refused (any case)', (await rpc(mgr, 'create_staff', { ...person, username: 'st_other', email: 'NEW.ONE@test.invalid' })).ok, false)
  check('nothing leaked into the audit trail', (await one(`SELECT count(*) = 0 AS ok FROM public.audit_log WHERE details::text LIKE '%' || $1 || '%' OR summary LIKE '%' || $1 || '%'`, [GOOD])).ok, true)
  check('creation is in the audit trail', await n(`SELECT count(*) n FROM public.audit_log WHERE summary = 'Created a sign-in for st_new_one'`), 1)

  // ---------------------------------------------------------------- a profile without a sign-in, then give it one
  const nolog = await rpc(mgr, 'create_staff', { username: 'st_nologin', email: 'nologin@test.invalid', role_id: staffRole, make_login: false })
  check('profile without sign-in created', [nolog.ok, nolog.rows?.[0]?.r?.login_created], [true, false])
  const nl = await one(`SELECT id, auth_user_id, must_change_password FROM public.db_users WHERE username='st_nologin'`)
  check('...with no login and no forced change', [nl.auth_user_id, nl.must_change_password], [null, false])
  check('viewer cannot set passwords', (await rpc(viewer, 'set_staff_password', nl.id, GOOD)).ok, false)
  check('weak password refused', (await rpc(mgr, 'set_staff_password', nl.id, 'abc')).ok, false)
  const giveLogin = await rpc(mgr, 'set_staff_password', nl.id, GOOD)
  check('set password creates a sign-in when none exists', [giveLogin.ok, giveLogin.rows?.[0]?.r?.login_created], [true, true])
  const nl2 = await one(`SELECT auth_user_id, must_change_password FROM public.db_users WHERE id=$1`, [nl.id])
  check('...and links it, forcing a change', [nl2.auth_user_id !== null, nl2.must_change_password], [true, true])

  // ---------------------------------------------------------------- reset an existing sign-in
  await c.query(`INSERT INTO auth.sessions (id, user_id) VALUES (gen_random_uuid(), $1), (gen_random_uuid(), $1)`, [au.id])
  const oldHash = au.encrypted_password
  const reset = await rpc(mgr, 'set_staff_password', prof.id, 'Another-Pass-77')
  check('reset works', [reset.ok, reset.rows?.[0]?.r?.login_created], [true, false])
  check('hash changed and matches the new password', [(await one(`SELECT encrypted_password <> $2 AS changed, extensions.crypt('Another-Pass-77', encrypted_password) = encrypted_password AS ok FROM auth.users WHERE id=$1`, [au.id, oldHash]))], [{ changed: true, ok: true }])
  check('other devices were signed out', await n(`SELECT count(*) n FROM auth.sessions WHERE user_id=$1`, [au.id]), 0)
  check('nobody resets their own password this way', (await rpc(mgr, 'set_staff_password', mgr.id, GOOD)).ok, false)
  check('non-super cannot reset a Super Admin', (await rpc(mgr, 'set_staff_password', boss.id, GOOD)).ok, false)
  check('Super Admin can reset anyone', (await rpc(boss, 'set_staff_password', prof.id, 'Boss-Reset-123')).ok, true)

  // a login made elsewhere (e.g. the Supabase dashboard) gets connected
  const elseAuth = (await one(`INSERT INTO auth.users (id, email, email_confirmed_at, encrypted_password) VALUES (gen_random_uuid(), 'dash@test.invalid', now(), 'x') RETURNING id`)).id
  await c.query(`INSERT INTO public.db_users (username, email, role_id, status) VALUES ('st_dash', 'dash@test.invalid', $1, 1)`, [staffRole])
  const dashId = (await one(`SELECT id FROM public.db_users WHERE username='st_dash'`)).id
  check('a sign-in made elsewhere is connected, not duplicated', [(await rpc(mgr, 'set_staff_password', dashId, GOOD)).rows[0].r.login_created, (await one(`SELECT auth_user_id = $2 AS linked FROM public.db_users WHERE id=$1`, [dashId, elseAuth])).linked, await n(`SELECT count(*) n FROM auth.users WHERE lower(email)='dash@test.invalid'`)], [false, true, 1])
  check('creating a person whose email already has a sign-in is refused', (await rpc(mgr, 'create_staff', { ...person, username: 'st_dup', email: 'dash@test.invalid' })).ok, false)

  // ---------------------------------------------------------------- the person's own side
  const newbie = { uid: au.id, email: 'new.one@test.invalid' }
  const mp = (await as(newbie, () => attempt(`SELECT public.my_profile() AS r`))).rows[0].r
  check('my_profile tells the app a new password is required', [mp.must_change_password, mp.username], [true, 'st_new_one'])
  await as(newbie, () => attempt(`SELECT public.password_changed()`))
  check('password_changed clears it for that person only', [await n(`SELECT count(*) n FROM public.db_users WHERE username='st_new_one' AND NOT must_change_password`), await n(`SELECT count(*) n FROM public.db_users WHERE username='st_nologin' AND must_change_password`)], [1, 1])

  // ---------------------------------------------------------------- list shows it
  const list = (await rpc(mgr, 'list_staff')).rows
  check('list_staff works and shows the flag', [Array.isArray(list), (await as(mgr, () => attempt(`SELECT username, must_change FROM public.list_staff() WHERE username = 'st_nologin'`))).rows[0]], [true, { username: 'st_nologin', must_change: true }])

  // ---------------------------------------------------------------- delete
  check('viewer cannot delete', (await rpc(viewer, 'delete_staff', prof.id)).ok, false)
  check('nobody deletes themselves', (await rpc(mgr, 'delete_staff', mgr.id)).ok, false)
  check('non-super cannot delete a Super Admin', (await rpc(mgr, 'delete_staff', boss.id)).ok, false)
  check('Super Admin cannot be deleted even by a Super Admin', (await rpc(boss, 'delete_staff', boss.id)).ok, false)
  const del = await rpc(mgr, 'delete_staff', prof.id)
  check('delete works', del.ok, true)
  check('profile and sign-in are both gone', [await n(`SELECT count(*) n FROM public.db_users WHERE id=$1`, [prof.id]), await n(`SELECT count(*) n FROM auth.users WHERE id=$1`, [au.id]), await n(`SELECT count(*) n FROM auth.identities WHERE user_id=$1`, [au.id])], [0, 0, 0])
} finally {
  await c.query('ROLLBACK').catch(() => {})
  await c.end()
}
console.log(`\n${pass} checks passed, ${fails.length} failed.`)
if (fails.length) { console.log(fails.map((f) => ' - ' + f).join('\n')); console.log('\nRESULT: PROBLEMS FOUND'); process.exit(1) }
console.log('\nRESULT: STAFF LOGINS WORK AS DESIGNED.')
