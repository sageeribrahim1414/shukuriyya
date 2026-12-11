// Static check: everything the web app asks the database for must exist.
//   node check-api.mjs --target=local|supabase   (the schema is the same on both)
// Looks at src/**/*.ts(x): tables in .from('x'), their selected columns, filter columns, rpc('fn', {args}),
// the tables and functions named in docConfigs, and every permission key used by pages and the menu.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectPg, parseTarget } from './lib.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const src = path.resolve(here, '../../src')
const files = []
;(function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (f.name !== 'dev') walk(p) } else if (/\.tsx?$/.test(f.name)) files.push(p) } })(src)
const text = new Map(files.map((f) => [f, fs.readFileSync(f, 'utf8')]))

const c = await connectPg(parseTarget(process.argv))
const cols = new Map()
for (const r of (await c.query(`select table_name, column_name from information_schema.columns where table_schema='public'`)).rows) {
  if (!cols.has(r.table_name)) cols.set(r.table_name, new Set())
  cols.get(r.table_name).add(r.column_name)
}
const fns = new Map()
for (const r of (await c.query(`select p.proname, pg_get_function_arguments(p.oid) args from pg_proc p where p.pronamespace='public'::regnamespace`)).rows) fns.set(r.proname, r.args)
await c.end()

const problems = []
const rel = (f) => path.relative(src, f).replace(/\\/g, '/')
const line = (t, i) => t.slice(0, i).split('\n').length
let checked = { tables: 0, columns: 0, rpcs: 0, args: 0, perms: 0 }

for (const [f, t] of text) {
  // ---- .from('table') ... .select('a, b') / .eq('col') / .order('col') / .or('col.ilike...') in the same chain
  for (const m of t.matchAll(/\.from\(\s*(['"`])([a-z_0-9]+)\1\s*\)/g)) {
    const table = m[2]
    checked.tables++
    if (!cols.has(table)) { problems.push(`${rel(f)}:${line(t, m.index)} table "${table}" does not exist`); continue }
    // this call only: up to the next .from( / supabase / blank line / statement end
    let chain = t.slice(m.index + m[0].length, m.index + 900)
    for (const stop of [/\.from\(/, /\bsupabase\b/, /;\s*\n/, /\n\s*\n/, /\bawait\b/, /\]\)/]) { const x = stop.exec(chain); if (x) chain = chain.slice(0, x.index) }
    chain = m[0] + chain
    const sel = /\.select\(\s*(['"`])([^'"`]*)\1/.exec(chain)
    if (sel && sel[2] !== '*' && !sel[2].includes('(') && !sel[2].includes('${')) {
      for (const col of sel[2].split(',').map((s) => s.trim().split(/\s+/)[0].replace(/:.*/, '')).filter(Boolean)) {
        checked.columns++
        if (!cols.get(table).has(col)) problems.push(`${rel(f)}:${line(t, m.index)} ${table}.${col} does not exist (select)`)
      }
    }
    for (const e of chain.matchAll(/\.(eq|neq|gte|lte|gt|lt|is|in|ilike|order)\(\s*(['"`])([a-z_0-9]+)\2/g)) {
      checked.columns++
      if (!cols.get(table).has(e[3])) problems.push(`${rel(f)}:${line(t, m.index)} ${table}.${e[3]} does not exist (${e[1]})`)
    }
  }
  // ---- rpc('fn', { p_x: ... })
  for (const m of t.matchAll(/\.rpc\(\s*(['"`])([a-z_0-9]+)\1\s*(,\s*\{)?/g)) {
    const fn = m[2]
    checked.rpcs++
    if (!fns.has(fn)) { problems.push(`${rel(f)}:${line(t, m.index)} function "${fn}" does not exist`); continue }
    // keys at the top level of the object literal (balanced braces), ignoring nested objects
    let top = null
    if (m[3]) {
      let depth = 1, i = m.index + m[0].length, level = 0
      top = ''
      while (i < t.length && depth > 0) {
        const ch = t[i]
        if (ch === '{') { depth++; level++ } else if (ch === '}') { depth--; if (depth > 0) level-- } else if (ch === '[' || ch === '(') level++
        else if (ch === ']' || ch === ')') level--
        else if (level === 0) top += ch
        if (level === 0 && (ch === '{' || ch === '}')) top += ' '
        i++
      }
    }
    if (top) {
      const names = new Set([...fns.get(fn).matchAll(/(?:^|, )(?:IN |INOUT )?([a-z_0-9]+) /g)].map((x) => x[1]))
      for (const k of top.matchAll(/(?:^|,)\s*([a-z_0-9]+)\s*(?::|,|$)/g)) {
        checked.args++
        if (!names.has(k[1])) problems.push(`${rel(f)}:${line(t, m.index)} ${fn}() has no argument "${k[1]}" (it has: ${[...names].join(', ')})`)
      }
    }
  }
}

// ---- reports: the page calls the function by a variable name (rpc(def.fn, ...)), so the check above cannot see it.
// For every report definition: each argument it sends must exist, and the page adds p_limit/p_offset, so a function without
// them (Profit & Loss summary) must be opened with paging off (useReport(def, f, 0, 0)). This is the bug the live site showed
// as "Could not find the function public.report_profit_loss(p_from, p_limit, p_offset, p_to)".
for (const [f, t] of text) {
  if (!rel(f).startsWith('pages/reports/')) continue
  for (const m of t.matchAll(/\bfn:\s*'([a-z_0-9]+)'/g)) {
    const fn = m[1]
    checked.rpcs++
    if (!fns.has(fn)) { problems.push(`${rel(f)}:${line(t, m.index)} report function "${fn}" does not exist`); continue }
    const names = new Set([...fns.get(fn).matchAll(/(?:^|, )(?:IN |INOUT )?([a-z_0-9]+) /g)].map((x) => x[1]))
    const p = /params:\s*\(f\)\s*=>\s*\(\{([^}]*)\}\)/.exec(t.slice(m.index, m.index + 900))
    if (!p) { problems.push(`${rel(f)}:${line(t, m.index)} report "${fn}": cannot find its params`); continue }
    for (const k of p[1].matchAll(/\b(p_[a-z_0-9]+)\s*:/g)) { checked.args++; if (!names.has(k[1])) problems.push(`${rel(f)}:${line(t, m.index)} report ${fn}() has no argument "${k[1]}"`) }
    if (!names.has('p_limit') && !/useReport\(\w+,\s*f,\s*0,\s*0\)/.test(t)) problems.push(`${rel(f)}:${line(t, m.index)} report ${fn}() takes no paging arguments but the page sends p_limit/p_offset`)
  }
}

// ---- tables / functions named in docConfigs
const dc = text.get(path.join(src, 'pages/docs/docConfigs.ts')) ?? ''
for (const m of dc.matchAll(/\b(header|lines|payments|table|linesTable):\s*'([a-z_0-9]+)'/g)) { checked.tables++; if (!cols.has(m[2])) problems.push(`docConfigs: table "${m[2]}" does not exist`) }
for (const m of dc.matchAll(/\b(save|remove|addPayment|removePayment):\s*'([a-z_0-9]+)'/g)) { checked.rpcs++; if (!fns.has(m[2])) problems.push(`docConfigs: function "${m[2]}" does not exist`) }
for (const m of dc.matchAll(/\b(codeCol|dateCol|noteCol|statusCol|nameCol|idCol|qtyCol):\s*'([a-z_0-9]+)'/g)) checked.columns++

// ---- permission keys: every key used must be one the role editor can grant
const perm = text.get(path.join(src, 'config/permissions.ts')) ?? ''
const known = new Set([...perm.matchAll(/key:\s*['"`]([a-z_]+)['"`]/g)].map((m) => m[1]))
for (const m of perm.matchAll(/crud\('([a-z_]+)'/g)) for (const s of ['add', 'edit', 'delete', 'view']) known.add(`${m[1]}_${s}`)
const used = new Map()
for (const [f, t] of text) {
  if (f.endsWith('permissions.ts')) continue
  for (const m of t.matchAll(/\bcan\(([^)]*)\)/g)) for (const k of m[1].matchAll(/['"`]([a-z_]+)['"`]/g)) used.set(k[1], `${rel(f)}:${line(t, m.index)}`)
  for (const m of t.matchAll(/perms:\s*\[([^\]]*)\]/g)) for (const k of m[1].matchAll(/['"`]([a-z_]+)['"`]/g)) used.set(k[1], `${rel(f)}:${line(t, m.index)}`)
  for (const m of t.matchAll(/(?:payAdd|payDelete|payView|add|edit|delete|view):\s*['"`]([a-z_]+)['"`]/g)) used.set(m[1], `${rel(f)}:${line(t, m.index)}`)
}
for (const [k, where] of used) { checked.perms++; if (!known.has(k)) problems.push(`${where} permission key "${k}" is not in the role editor (nobody but a Super Admin could ever use it)`) }

console.log(`Checked ${checked.tables} table references, ${checked.columns} column references, ${checked.rpcs} function calls (${checked.args} arguments), ${checked.perms} permission keys.`)
if (problems.length) { console.log('\nPROBLEMS:\n' + problems.map((p) => ' - ' + p).join('\n')); process.exit(1) }
console.log('RESULT: everything the app asks for exists.')
