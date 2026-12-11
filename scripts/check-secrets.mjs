// Fails if a secret has been put where it could be published.
//   node scripts/check-secrets.mjs            checks every file git tracks (what would be pushed)
//   node scripts/check-secrets.mjs --dist     also checks the built website in dist/ (what browsers download)
// The ONLY key allowed anywhere is the public "anon" key: it is meant to be in the website, and the database's access rules
// protect the data. A service_role key, a new-style secret key, a database password in a connection string, or a GitHub token
// is never allowed. Findings are reported by file and line only; the secret itself is never printed.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const withDist = process.argv.includes('--dist')

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(Boolean)
const files = tracked.map((f) => path.join(root, f))
if (withDist) {
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : files.push(p) } }
  if (fs.existsSync(path.join(root, 'dist'))) walk(path.join(root, 'dist'))
}

const problems = []
const flag = (f, text, i, why) => problems.push(`${path.relative(root, f).replace(/\\/g, '/')}:${text.slice(0, i).split('\n').length}  ${why}`)
const skip = /\.(png|jpe?g|webp|gif|ico|woff2?|ttf|gz|zip|dump|pdf)$/i
let scanned = 0

for (const f of files) {
  if (skip.test(f) || !fs.existsSync(f) || f.endsWith('package-lock.json')) continue
  const stat = fs.statSync(f)
  if (!stat.isFile() || stat.size > 8_000_000) continue
  const t = fs.readFileSync(f, 'utf8')
  scanned++

  // 1) any JWT: decode it; only role "anon" is allowed
  for (const m of t.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
    let role = '?'
    try { role = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')).role ?? '(none)' } catch { /* not a JWT after all */ continue }
    if (role !== 'anon') flag(f, t, m.index, `a key with role "${role}" (only the public anon key may appear)`)
  }
  // 2) new-style Supabase keys: publishable is public, secret is not
  for (const m of t.matchAll(/sb_secret_[A-Za-z0-9_-]{8,}/g)) flag(f, t, m.index, 'a Supabase secret key')
  // 3) database connection strings that carry a real password
  for (const m of t.matchAll(/postgres(?:ql)?:\/\/[^\s:@/'"`]+:([^\s'"`]+)@[a-z0-9.-]+/gi)) {
    if (!/^(YOUR[-_A-Z]*|PASSWORD|password|\*+|<[^>]*>|\$\{?[A-Z_]+\}?|xxx+|\.\.\.)$/i.test(m[1])) flag(f, t, m.index, 'a database connection string with a password')
  }
  // 4) GitHub / cloud tokens
  for (const m of t.matchAll(/\b(ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|gho_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|sk_live_[A-Za-z0-9]{16,})\b/g)) flag(f, t, m.index, 'an access token')
  // 5) a private key block
  for (const m of t.matchAll(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g)) flag(f, t, m.index, 'a private key')
}

// 6) files that must never be tracked at all
for (const f of tracked) {
  if (/(^|\/)\.env($|\.)/.test(f) && !f.endsWith('.env.example')) problems.push(`${f}  an environment file with secrets is tracked`)
  if (/\.(dump|bak)$/i.test(f) || /(^|\/)backups?\//i.test(f) || /\.sql\.gz$/i.test(f)) problems.push(`${f}  a data backup is tracked`)
}

if (problems.length) {
  console.log(`SECRETS CHECK FAILED (${problems.length}):\n` + problems.map((p) => ' - ' + p).join('\n'))
  process.exit(1)
}
console.log(`Secrets check passed: ${scanned} files scanned${withDist ? ' (including the built website)' : ''}; no secret key, password, token or data file found.`)
