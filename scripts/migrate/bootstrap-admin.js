// Creates (or repairs) the first Super Admin staff profile and links it to a Supabase login.
//   node bootstrap-admin.js --username=Admin [--email=someone@example.com]
// With no --email it uses the ONLY login that exists in Supabase Auth, and refuses if there is more than one.
// Passwords are never handled here: the login is created by its owner in the Supabase dashboard.
import { connectPg } from './lib.js'

const arg = (n) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').split('=').slice(1).join('=')
const username = arg('username')
if (!username) { console.error('Usage: node bootstrap-admin.js --username=NAME [--email=EMAIL]'); process.exit(2) }
const mask = (e) => e.replace(/^(.{2}).*(@.*)$/, '$1***$2')

const c = await connectPg('supabase')
try {
  await c.query('BEGIN')
  const logins = (await c.query(`SELECT id, email, email_confirmed_at FROM auth.users ORDER BY created_at`)).rows
  const wantEmail = arg('email').toLowerCase()
  const login = wantEmail ? logins.find((l) => (l.email || '').toLowerCase() === wantEmail) : logins.length === 1 ? logins[0] : null
  if (!login) throw new Error(wantEmail ? 'No Supabase login with that email.' : `Expected exactly 1 login in Supabase Auth, found ${logins.length}. Pass --email=...`)
  if (!login.email_confirmed_at) throw new Error('That login\'s email is not confirmed yet (create it with "Auto Confirm User" ticked).')

  const role = (await c.query(`SELECT id FROM public.db_roles WHERE is_super LIMIT 1`)).rows[0]
  if (!role) throw new Error('Super Admin role missing: apply migrations first.')
  const taken = (await c.query(`SELECT id, username FROM public.db_users WHERE auth_user_id = $1`, [login.id])).rows[0]
  if (taken) {
    await c.query(`UPDATE public.db_users SET role_id=$1, status=1 WHERE id=$2`, [role.id, taken.id])
    console.log(`Updated existing profile "${taken.username}" -> Super Admin.`)
  } else if ((await c.query(`SELECT id FROM public.db_users WHERE lower(username)=lower($1) AND auth_user_id IS NULL`, [username])).rows[0]) {
    // A profile with this username already exists but is not linked to any login: link it, never duplicate it.
    await c.query(`UPDATE public.db_users SET auth_user_id=$1, email=$2, role_id=$3, status=1 WHERE lower(username)=lower($4) AND auth_user_id IS NULL`, [login.id, login.email, role.id, username])
    console.log(`Linked existing profile "${username}" -> Super Admin.`)
  } else {
    await c.query(
      `INSERT INTO public.db_users (username, email, role_id, status, auth_user_id, created_date, created_by) VALUES ($1,$2,$3,1,$4,CURRENT_DATE,'bootstrap')`,
      [username, login.email, role.id, login.id],
    )
    console.log(`Created Super Admin profile "${username}".`)
  }
  await c.query('COMMIT')
  console.log(`Linked to login ${mask(login.email)}. Sign in with that email and the password you set in Supabase.`)
} catch (e) {
  await c.query('ROLLBACK').catch(() => {})
  console.error('FAILED, nothing changed:', e.message)
  process.exitCode = 1
} finally {
  await c.end()
}
