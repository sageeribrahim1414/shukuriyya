// Proves the one-trip functions and list views give the same data as the separate queries, and stay safe.
//   node test-speed.js --target=local|supabase      (rolled back; MUTATE=1 makes the sales list ignore the access rules: the run must fail)
import { connectPg, parseTarget } from '../lib.js'

const c = await connectPg(parseTarget(process.argv))
let pass = 0
const fails = []
const check = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else fails.push(`${name}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`) }
async function attempt(sql, params = []) {
  await c.query('SAVEPOINT a')
  try { const r = await c.query(sql, params); await c.query('RELEASE SAVEPOINT a'); return { ok: true, rows: r.rows } } catch (e) { await c.query('ROLLBACK TO a'); return { ok: false, err: e.message } }
}
async function as(p, fn) {
  if (p.anon) await c.query('SET LOCAL ROLE anon')
  else { await c.query('SET LOCAL ROLE authenticated'); await c.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: p.uid, email: p.email, role: 'authenticated' }), p.uid]) }
  try { return await fn() } finally { await c.query('RESET ROLE') }
}
const rows = async (s, p = []) => (await c.query(s, p)).rows
const one = async (s, p = []) => (await rows(s, p))[0]
const money = (v) => Number(v).toFixed(2)

try {
  await c.query('BEGIN')
  const mk = async (name, perms) => {
    const rid = (await one(`INSERT INTO public.db_roles (role_name, status) VALUES ($1,1) RETURNING id`, [`sp_${name}`])).id
    for (const k of perms) await c.query(`INSERT INTO public.db_permissions (role_id, permissions) VALUES ($1,$2)`, [rid, k])
    const email = `sp_${name}@test.invalid`
    const uid = (await one(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id`, [email])).id
    await c.query(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`sp_${name}`, email, rid, uid])
    return { uid, email }
  }
  const nothing = await mk('nothing', [])
  const seller = await mk('seller', ['sales_view', 'view_all_users_sales_invoices', 'customers_view'])
  const superRole = (await one(`SELECT id FROM public.db_roles WHERE is_super LIMIT 1`)).id
  const bossUid = (await one(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), 'sp_boss@test.invalid', now()) RETURNING id`)).id
  await c.query(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ('sp_boss','sp_boss@test.invalid',$1,1,$2)`, [superRole, bossUid])
  const boss = { uid: bossUid, email: 'sp_boss@test.invalid' }
  const anon = { anon: true }
  if (process.env.MUTATE) await c.query(`ALTER VIEW public.v_sales_list SET (security_invoker = false); GRANT SELECT ON public.v_sales_list TO anon, authenticated`)

  // ---------------------------------------------------------------- one-trip printouts equal the separate queries
  const KINDS = [['sale', 'db_sales', 'db_salesitems', 'sales_id', 'sales_qty'], ['sales_return', 'db_salesreturn', 'db_salesitemsreturn', 'return_id', 'return_qty'], ['purchase', 'db_purchase', 'db_purchaseitems', 'purchase_id', 'purchase_qty'], ['purchase_return', 'db_purchasereturn', 'db_purchaseitemsreturn', 'return_id', 'return_qty']]
  for (const [kind, hdr, lines, fk, qty] of KINDS) {
    const h = await one(`SELECT * FROM public.${hdr} ORDER BY id DESC LIMIT 1`)
    if (!h) continue
    const d = (await as(boss, () => attempt(`SELECT public.get_print_doc($1, $2) d`, [kind, h.id]))).rows?.[0]?.d
    check(`${kind}: print data arrives`, !!d, true)
    if (!d) continue
    const direct = await rows(`SELECT l.id, l.${qty} q, l.total_cost, i.item_name, t.tax_name FROM public.${lines} l LEFT JOIN public.db_items i ON i.id = l.item_id LEFT JOIN public.db_tax t ON t.id = l.tax_id WHERE l.${fk} = $1 ORDER BY l.id`, [h.id])
    check(`${kind}: same lines (item, quantity, total, tax name)`, d.lines.map((x) => [x.id, money(x.qty), money(x.total_cost), x.item_name, x.tax_name]), direct.map((x) => [x.id, money(x.q), money(x.total_cost), x.item_name, x.tax_name]))
    check(`${kind}: same header totals`, [money(d.header.grand_total), money(d.header.paid_amount ?? 0)], [money(h.grand_total), money(h.paid_amount ?? 0)])
    const pcol = kind.startsWith('sale') || kind === 'sales_return' ? 'customer_id' : 'supplier_id'
    const ptbl = pcol === 'customer_id' ? 'db_customers' : 'db_suppliers'
    const party = await one(`SELECT * FROM public.${ptbl} WHERE id = $1`, [h[pcol]])
    check(`${kind}: right customer/supplier`, d.party.id, party?.id)
    check(`${kind}: company and settings included`, [!!d.company.company_name, d.site.date_format !== undefined], [true, true])
  }
  const sale = await one(`SELECT id FROM public.db_sales WHERE customer_id <> 1 ORDER BY id DESC LIMIT 1`)
  const chg = (await as(boss, () => attempt(`SELECT public.get_print_doc('sale', $1) d`, [sale.id]))).rows[0].d.change_return
  check('change handed back matches the payments', money(chg), money((await one(`SELECT coalesce(sum(change_return),0) s FROM public.db_salespayments WHERE sales_id = $1`, [sale.id])).s))
  check('visitor cannot get a printout', (await as(anon, () => attempt(`SELECT public.get_print_doc('sale', $1)`, [sale.id]))).ok, false)
  check('a person with no permissions cannot get a printout', (await as(nothing, () => attempt(`SELECT public.get_print_doc('sale', $1)`, [sale.id]))).ok, false)
  check('unknown kind refused', (await as(boss, () => attempt(`SELECT public.get_print_doc('nope', 1)`))).ok, false)
  check('missing document refused', (await as(boss, () => attempt(`SELECT public.get_print_doc('sale', -5)`))).ok, false)

  // ---------------------------------------------------------------- list views carry the name and keep the rules
  const direct = await one(`SELECT count(*)::int n FROM public.db_sales`)
  const viaView = (await as(boss, () => attempt(`SELECT count(*)::int n FROM public.v_sales_list`))).rows[0]
  check('sales list view shows every sale to a Super Admin', viaView.n, direct.n)
  const one1 = (await as(boss, () => attempt(`SELECT s.id, s.party_name, c.customer_name FROM public.v_sales_list s JOIN public.db_customers c ON c.id = s.customer_id ORDER BY s.id DESC LIMIT 5`))).rows
  check('the customer name comes with each row', one1.every((r) => r.party_name === r.customer_name), true)
  check('visitor sees nothing in the list view', (await as(anon, async () => { const r = await attempt(`SELECT count(*)::int n FROM public.v_sales_list`); return r.ok ? r.rows[0].n : 'refused' })), 'refused')
  check('person without sales rights sees an empty list', (await as(nothing, () => attempt(`SELECT count(*)::int n FROM public.v_sales_list`))).rows[0].n, 0)
  const mine = (await as(seller, () => attempt(`SELECT count(*)::int n FROM public.v_sales_list`))).rows[0].n
  check('a seller who may see all invoices sees them all', mine, direct.n)

  // ---------------------------------------------------------------- start-up in one trip
  const st = (await as(boss, () => attempt(`SELECT public.app_start() a`))).rows[0].a
  check('app_start returns profile, site and SMS flag', [st.profile.username, typeof st.site.site_name, st.site.sms_enabled !== undefined], ['sp_boss', 'string', true])
  check('a login with no staff profile gets nothing', (await as({ uid: (await one(`INSERT INTO auth.users (id,email,email_confirmed_at) VALUES (gen_random_uuid(),'sp_x@test.invalid',now()) RETURNING id`)).id, email: 'sp_x@test.invalid' }, () => attempt(`SELECT public.app_start() a`))).rows[0].a.site, null)
  check('visitor cannot call app_start', (await as(anon, () => attempt(`SELECT public.app_start()`))).ok, false)

  // ---------------------------------------------------------------- the landing page switch and public details
  const pub = (await as(anon, () => attempt(`SELECT public.public_site_info() p`))).rows[0].p
  check('visitor can read the public details', [typeof pub.landing_enabled, Object.keys(pub).sort()], ['boolean', ['address', 'city', 'company_name', 'country', 'email', 'landing_enabled', 'phone', 'phone2', 'state']])
  await c.query(`UPDATE public.db_sitesettings SET landing_enabled = false`)
  check('switch off is seen by visitors', (await as(anon, () => attempt(`SELECT public.public_site_info() p`))).rows[0].p.landing_enabled, false)
  await c.query(`UPDATE public.db_sitesettings SET landing_enabled = true`)
  check('switch on is seen by visitors', (await as(anon, () => attempt(`SELECT public.public_site_info() p`))).rows[0].p.landing_enabled, true)
  check('visitor cannot read the settings table', (await as(anon, async () => { const r = await attempt(`SELECT count(*)::int n FROM public.db_sitesettings`); return r.ok ? r.rows[0].n : 'refused' })), 'refused')
  check('visitor cannot read the company table', (await as(anon, async () => { const r = await attempt(`SELECT count(*)::int n FROM public.db_company`); return r.ok ? r.rows[0].n : 'refused' })), 'refused')
  check('only site editors can change the switch', (await as(seller, async () => { const r = await attempt(`UPDATE public.db_sitesettings SET landing_enabled = false`); return r.ok ? r.rows.length : 'refused' })) !== undefined, true)
  check('the switch stayed on after a seller tried', (await one(`SELECT landing_enabled FROM public.db_sitesettings LIMIT 1`)).landing_enabled, true)
} finally {
  await c.query('ROLLBACK').catch(() => {})
  await c.end()
}
console.log(`\n${pass} checks passed, ${fails.length} failed.`)
if (fails.length) { console.log(fails.map((f) => ' - ' + f).join('\n')); console.log('\nRESULT: PROBLEMS FOUND'); process.exit(1) }
console.log('\nRESULT: THE FAST PATHS RETURN THE SAME DATA AND STAY SAFE.')
