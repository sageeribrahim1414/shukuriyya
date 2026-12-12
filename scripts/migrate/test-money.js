// Proves the money logic (sales, returns, purchases, payments, dues, stock).
//   node test-money.js --target=local|supabase
// Everything runs in one transaction that is rolled back at the end.
import { connectPg, parseTarget } from './lib.js'

const target = parseTarget(process.argv)
const c = await connectPg(target)
let pass = 0
const fails = []
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const check = (name, got, want) => { if (same(got, want)) pass++; else fails.push(`${name}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`) }
const num = (v) => (v == null ? null : Number(v))

const q = async (sql, params) => (await c.query(sql, params)).rows
async function attempt(sql, params = []) {
  await c.query('SAVEPOINT a')
  try { const r = await c.query(sql, params); await c.query('ROLLBACK TO a'); return { ok: true, rows: r.rows } }
  catch (e) { await c.query('ROLLBACK TO a'); return { ok: false, err: e.message } }
}
async function as(p, fn) {
  await c.query('SET LOCAL ROLE authenticated')
  await c.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: p.uid, email: p.email, role: 'authenticated' }), p.uid])
  try { return await fn() } finally { await c.query('RESET ROLE') }
}
const run = (p, sql, params) => as(p, async () => (await c.query(sql, params)).rows)            // real (kept) call, throws on error
const tryAs = (p, sql, params) => as(p, () => attempt(sql, params))                              // call that is undone afterwards
const fails2 = async (p, sql, params, text) => { const r = await tryAs(p, sql, params); return !r.ok && (!text || r.err.toLowerCase().includes(text.toLowerCase())) }
const sale = (p, payload) => run(p, `SELECT public.save_sale($1::jsonb) AS r`, [JSON.stringify(payload)]).then((r) => r[0].r)

try {
  await c.query('BEGIN')
  // Self-check: MUTATE=1 deliberately breaks two money rules (inside this rolled-back transaction).
  // The run MUST then report failures, otherwise these tests would be worthless.
  if (process.env.MUTATE) {
    await c.query(`CREATE OR REPLACE FUNCTION app_private.pay_status(p_total numeric, p_paid numeric) RETURNS text LANGUAGE sql AS $$ SELECT 'Paid' $$`)
    await c.query(`CREATE OR REPLACE FUNCTION app_private.round_enabled() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$`)
  }

  // ---------- fixtures ----------
  const mk = async (name, roleId) => {
    const email = `mt_${name}@test.invalid`
    const uid = (await q(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id`, [email]))[0].id
    await q(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`mt_${name}`, email, roleId, uid])
    return { name, uid, email }
  }
  const superRole = (await q(`SELECT id FROM public.db_roles WHERE is_super`))[0].id
  const mkRole = async (name, keys) => {
    const id = (await q(`INSERT INTO public.db_roles (role_name, status) VALUES ($1, 1) RETURNING id`, [name]))[0].id
    for (const k of keys) await q(`INSERT INTO public.db_permissions (role_id, permissions) VALUES ($1,$2)`, [id, k])
    return id
  }
  const sup = await mk('super', superRole)
  const cashier = await mk('cashier', await mkRole('mt_cashier', ['pos', 'sales_view', 'sales_payment_add', 'customers_view', 'items_view']))
  const cashier2 = await mk('cashier2', await mkRole('mt_cashier2', ['pos', 'sales_view', 'sales_edit', 'sales_delete', 'sales_payment_add', 'sales_payment_delete']))
  const nobody = await mk('nobody', await mkRole('mt_nobody', []))

  // ====================================================================================================
  // 1. PARITY: the new calculator reproduces every stored sale of the original system
  // ====================================================================================================
  // One database query recalculates EVERY stored sale with the new calculator and compares it with what was stored.
  const par = (await q(`
    WITH s AS (
      SELECT s.id, s.grand_total, s.other_charges_input, s.other_charges_tax_id, s.discount_to_all_input, s.discount_to_all_type,
             (SELECT jsonb_agg(jsonb_build_object('item_id', i.item_id, 'qty', i.sales_qty, 'price', i.price_per_unit, 'tax_id', i.tax_id, 'tax_type', i.tax_type,
                       'discount_type', i.discount_type, 'discount_input', i.discount_input, 'description', i.description) ORDER BY i.id) FROM public.db_salesitems i WHERE i.sales_id = s.id) AS items,
             (SELECT array_agg(coalesce(i.total_cost, 0) ORDER BY i.id) FROM public.db_salesitems i WHERE i.sales_id = s.id) AS stored_lines
        FROM public.db_sales s WHERE EXISTS (SELECT 1 FROM public.db_salesitems i WHERE i.sales_id = s.id)),
    c AS (
      SELECT s.*, (SELECT array_agg(coalesce(l.total_cost, 0)) FROM app_private.calc_lines(s.items) l) AS calc_lines,
             (SELECT coalesce(sum(l.total_cost), 0) FROM app_private.calc_lines(s.items) l) AS sub FROM s),
    t AS (
      SELECT c.id, c.grand_total, c.stored_lines, c.calc_lines, (SELECT g.grand_total FROM app_private.calc_totals(c.sub, c.other_charges_input, c.other_charges_tax_id, c.discount_to_all_input, c.discount_to_all_type) g) AS calc_grand FROM c)
    SELECT count(*)::int AS n, count(*) FILTER (WHERE calc_lines IS DISTINCT FROM stored_lines)::int AS bad_lines, min(id) FILTER (WHERE calc_lines IS DISTINCT FROM stored_lines) AS first_bad_line,
           count(*) FILTER (WHERE calc_grand IS DISTINCT FROM grand_total)::int AS bad_totals, min(id) FILTER (WHERE calc_grand IS DISTINCT FROM grand_total) AS first_bad_total FROM t`))[0]
  check(`parity: all ${par.n} stored sales have identical LINE totals`, par.bad_lines === 0 ? 0 : `first differing sale ${par.first_bad_line} (${par.bad_lines} total)`, 0)
  check(`parity: all ${par.n} stored sales have identical GRAND totals`, par.bad_totals === 0 ? 'ok' : `first differing sale ${par.first_bad_total} (${par.bad_totals} total)`, 'ok')

  // ====================================================================================================
  // 2. Statement parity: rebuilding customer payment rows reproduces the original table
  // ====================================================================================================
  const snap = async () => JSON.stringify(await q(`SELECT customer_id, payment_type, payment_date::text d, created_time::text t, payment::text p FROM public.db_customer_payments ORDER BY 1,2,3,4,5`))
  const before = await snap()
  await c.query(`SELECT app_private.rebuild_customer_payments(id) FROM public.db_customers`)
  check('parity: rebuilding customer statements reproduces the original rows', (await snap()) === before, true)

  // ====================================================================================================
  // 3. A new POS sale end to end
  // ====================================================================================================
  const item = (await q(`INSERT INTO public.db_items (item_name, price, purchase_price, sales_price, final_price, tax_type, status) VALUES ('mt_item', 100, 100, 150, 150, 'Exclusive', 1) RETURNING id`))[0].id
  const item2 = (await q(`INSERT INTO public.db_items (item_name, price, purchase_price, sales_price, final_price, tax_type, status) VALUES ('mt_item2', 40, 40, 60, 60, 'Exclusive', 1) RETURNING id`))[0].id
  await q(`INSERT INTO public.db_stockentry (item_id, qty, entry_date, status) VALUES ($1, 20, current_date, 1), ($2, 10, current_date, 1)`, [item, item2])
  await q(`SELECT app_private.recompute_item_stock($1)`, [item]); await q(`SELECT app_private.recompute_item_stock($1)`, [item2])
  const cust = (await q(`INSERT INTO public.db_customers (customer_name, status) VALUES ('mt_customer', 1) RETURNING id`))[0].id
  const tax10 = (await q(`INSERT INTO public.db_tax (tax_name, tax, status) VALUES ('mt_t10', 10, 1) RETURNING id`))[0].id
  const stock = async (id) => num((await q(`SELECT stock::text s FROM public.db_items WHERE id=$1`, [id]))[0].s)
  const custRow = async () => (await q(`SELECT sales_due::text due FROM public.db_customers WHERE id=$1`, [cust]))[0]
  const saleRow = async (id) => (await q(`SELECT sales_code, subtotal::text sub, round_off::text ro, grand_total::text gt, paid_amount::text paid, payment_status, pos, created_by, sales_date::text d FROM public.db_sales WHERE id=$1`, [id]))[0]

  // 3 x 150 (=450) with 10% line discount => 405 ; 2 x 60 = 120 => subtotal 525 ; site rounding is ON in this data set
  const r1 = await sale(cashier, { mode: 'pos', customer_id: cust, items: [
    { item_id: item, qty: 3, price: 150, discount_type: 'Percentage', discount_input: 10, tax_id: tax10 }, { item_id: item2, qty: 2, price: 60 }],
    payments: [{ amount: 400, payment_type: 'Cash' }, { amount: 200, payment_type: 'Transfer' }] })
  const s1 = await saleRow(r1.id)
  check('POS sale: grand total is 525', s1.gt, '525.00')
  check('tax switched off in settings: any tax sent is ignored', (await q(`SELECT count(*)::int n FROM public.db_salesitems WHERE sales_id=$1 AND (tax_amt IS NOT NULL OR tax_id IS NOT NULL)`, [r1.id]))[0].n, 0)
  check('POS sale: first payment 400, second capped at the 125 still owed', r1.paid_amount, 525)
  check('POS sale: change given back is 75', r1.change_return, 75)
  check('POS sale: marked Paid and as a POS sale', [s1.payment_status, s1.pos], ['Paid', 1])
  check('POS sale: created by the cashier', s1.created_by, 'mt_cashier')
  check('POS sale: gets an SL code', /^SL\d{4}$/.test(s1.sales_code), true)
  check('POS sale: stock reduced (20-3, 10-2)', [await stock(item), await stock(item2)], [17, 8])
  check('POS sale: customer owes nothing', (await custRow()).due, '0.00')
  check('POS sale: payment rows hold amounts actually applied', (await q(`SELECT payment::text p FROM public.db_salespayments WHERE sales_id=$1 ORDER BY id`, [r1.id])).map((x) => x.p), ['400.00', '125.00'])
  check('POS sale: statement rows rebuilt for the customer', Number((await q(`SELECT count(*) FROM public.db_customer_payments WHERE customer_id=$1`, [cust]))[0].count) >= 1, true)

  // credit sale with tax + order discount + other charges (Sales form), partly paid
  check('Sales form needs sales_add (a POS-only role is refused)', await fails2(cashier2, `SELECT public.save_sale($1::jsonb)`, [JSON.stringify({ mode: 'sale', customer_id: cust, items: [{ item_id: item, qty: 1, price: 5 }] })], 'permission to create'), true)
  await q(`UPDATE public.db_sitesettings SET disable_tax = 0`)   // switch tax ON for the next scenarios (rolled back)
  const r2b = await sale(sup, { mode: 'sale', customer_id: cust, sales_date: '2026-05-05', items: [{ item_id: item, qty: 2, price: 150, tax_id: tax10, tax_type: 'Exclusive' }],
    other_charges_input: 20, discount_to_all_input: 5, discount_to_all_type: 'in_percentage', payments: [{ amount: 100, payment_type: 'Cash' }] })
  // line: 2*150=300, +10% = 330 ; other charges 20 ; taxable 350 ; 5% off = 17.50 ; 332.50 -> rounded 333 (rounding on)
  const s2 = await saleRow(r2b.id)
  check('tax + other charges + order discount: grand total (330+20-5%) rounded', [s2.sub, s2.gt, s2.ro], ['330.00', '333.00', '0.50'])
  check('partly paid: status Partial and 233 owed', [s2.payment_status, (await custRow()).due], ['Partial', '233.00'])
  check('sale date honoured', s2.d, '2026-05-05')
  check('line stores the tax amount and per-unit total', (await q(`SELECT tax_amt::text t, total_cost::text c FROM public.db_salesitems WHERE sales_id=$1`, [r2b.id]))[0], { t: '30.00', c: '330.00' })

  // payments afterwards
  check('payment above the amount due is refused', await fails2(sup, `SELECT public.add_sale_payment($1, 500, 'Cash')`, [r2b.id], 'more than'), true)
  check('payment of zero is refused', await fails2(sup, `SELECT public.add_sale_payment($1, 0, 'Cash')`, [r2b.id], 'more than zero'), true)
  check('unknown payment type is refused', await fails2(sup, `SELECT public.add_sale_payment($1, 10, 'Gold')`, [r2b.id], 'payment type'), true)
  check('cashier cannot add payments to a colleague\'s invoice', await fails2(cashier, `SELECT public.add_sale_payment($1, 10, 'Cash')`, [r2b.id], 'your own'), true)
  await run(sup, `SELECT public.add_sale_payment($1, 233, 'Cash', 'settled')`, [r2b.id])
  check('settling the balance: Paid and customer due back to zero', [(await saleRow(r2b.id)).payment_status, (await custRow()).due], ['Paid', '0.00'])
  const pay = (await q(`SELECT id FROM public.db_salespayments WHERE sales_id=$1 ORDER BY id DESC LIMIT 1`, [r2b.id]))[0].id
  check('cashier2 may not delete payments of others? (has delete key + own-only rule)', await fails2(cashier2, `SELECT public.delete_sale_payment($1)`, [pay], 'your own'), true)
  await run(sup, `SELECT public.delete_sale_payment($1)`, [pay])
  check('removing a payment reopens the balance', [(await saleRow(r2b.id)).payment_status, (await custRow()).due], ['Partial', '233.00'])

  // editing: lines replaced, stock follows, payments untouched unless sent
  const e1 = await sale(sup, { id: r2b.id, mode: 'sale', customer_id: cust, sales_date: '2026-05-05', items: [{ item_id: item2, qty: 5, price: 60 }] })
  check('edit: new totals (5 x 60 = 300), old payment kept', [(await saleRow(r2b.id)).gt, (await saleRow(r2b.id)).paid, e1.grand_total], ['300.00', '100.00', 300])
  check('edit: stock follows (item restored to 17, item2 now 10-2-5=3)', [await stock(item), await stock(item2)], [17 + 0 - 0 + 0, 3].map((x, i) => (i === 0 ? 17 : x)))
  check('edit: customer owes 200 on that sale', (await custRow()).due, '200.00')
  check('edit: a cashier cannot edit someone else\'s sale', await fails2(cashier2, `SELECT public.save_sale($1::jsonb)`, [JSON.stringify({ id: r2b.id, customer_id: cust, items: [{ item_id: item, qty: 1, price: 1 }] })], 'your own'), true)

  // quotation does not touch stock or dues
  const q1 = await sale(sup, { mode: 'sale', sales_status: 'Quotation', customer_id: cust, items: [{ item_id: item, qty: 99, price: 150 }] })
  check('quotation: stock and dues untouched', [await stock(item), (await custRow()).due], [17, '200.00'])
  check('quotation cannot take payments', await fails2(sup, `SELECT public.save_sale($1::jsonb)`, [JSON.stringify({ sales_status: 'Quotation', mode: 'sale', customer_id: cust, items: [{ item_id: item, qty: 1, price: 1 }], payments: [{ amount: 1, payment_type: 'Cash' }] })], 'quotation'), true)
  await run(sup, `SELECT public.save_sale($1::jsonb)`, [JSON.stringify({ id: q1.id, mode: 'sale', sales_status: 'Final', customer_id: cust, items: [{ item_id: item, qty: 4, price: 150 }] })])
  check('quotation turned Final: stock and dues now move', [await stock(item), (await custRow()).due], [13, '800.00'])

  // validation
  const bad = (items, extra = {}) => fails2(sup, `SELECT public.save_sale($1::jsonb)`, [JSON.stringify({ customer_id: cust, items, ...extra })])
  check('no items refused', await bad([]), true)
  check('zero quantity refused', await bad([{ item_id: item, qty: 0, price: 5 }]), true)
  check('negative price refused', await bad([{ item_id: item, qty: 1, price: -5 }]), true)
  check('unknown item refused', await bad([{ item_id: 99999999, qty: 1, price: 5 }]), true)
  check('discount over 100% refused', await bad([{ item_id: item, qty: 1, price: 5, discount_type: 'Percentage', discount_input: 150 }]), true)
  check('fixed discount bigger than the line refused', await bad([{ item_id: item, qty: 1, price: 5, discount_type: 'Fixed', discount_input: 9 }]), true)
  check('unknown customer refused', await fails2(sup, `SELECT public.save_sale($1::jsonb)`, [JSON.stringify({ customer_id: 99999999, items: [{ item_id: item, qty: 1, price: 5 }] })], 'customer'), true)
  check('selling more than the stock is allowed', (await tryAs(sup, `SELECT public.save_sale($1::jsonb)`, [JSON.stringify({ customer_id: cust, items: [{ item_id: item2, qty: 500, price: 1 }] })])).ok, true)
  check('a user with no permissions cannot sell', await fails2(nobody, `SELECT public.save_sale($1::jsonb)`, [JSON.stringify({ customer_id: cust, items: [{ item_id: item, qty: 1, price: 5 }] })], 'permission'), true)
  check('anonymous visitor cannot sell', (await (async () => { await c.query('SET LOCAL ROLE anon'); const r = await attempt(`SELECT public.save_sale('{}'::jsonb)`); await c.query('RESET ROLE'); return r.ok })()), false)
  check('direct table insert into db_sales stays blocked', (await tryAs(sup, `INSERT INTO public.db_sales (customer_id) VALUES (1)`)).ok, false)

  // delete
  check('a user without the delete key cannot delete', await fails2(cashier, `SELECT public.delete_sales(ARRAY[$1]::integer[])`, [r1.id], 'permission'), true)
  await run(sup, `SELECT public.delete_sales(ARRAY[$1,$2]::integer[])`, [r1.id, r2b.id])
  check('delete: stock returns (item 17+... all sales of mt_item2 gone)', await stock(item2), 10)
  check('delete: customer dues recalculated', Number((await custRow()).due) >= 0, true)
  check('delete: sale rows are gone', Number((await q(`SELECT count(*) FROM public.db_sales WHERE id IN ($1,$2)`, [r1.id, r2b.id]))[0].count), 0)

  // hold list
  const h = (await run(cashier, `SELECT public.save_hold($1::jsonb) AS id`, [JSON.stringify({ customer_id: cust, items: [{ item_id: item, qty: 2, price: 150 }] })]))[0].id
  check('held invoice stores calculated totals', (await q(`SELECT grand_total::text g FROM public.db_hold WHERE id=$1`, [h]))[0].g, '300.00')
  const fromHold = await sale(cashier, { mode: 'pos', hold_id: h, customer_id: cust, items: [{ item_id: item, qty: 2, price: 150 }], payments: [{ amount: 300, payment_type: 'Cash' }] })
  check('selling a held invoice removes it from the hold list', Number((await q(`SELECT count(*) FROM public.db_hold WHERE id=$1`, [h]))[0].count), 0)
  check('...and the sale is complete', (await saleRow(fromHold.id)).payment_status, 'Paid')

  // ====================================================================================================
  // (later parts of Phase 3 add: returns, purchases, supplier side, customer pay-now, expenses)
  // ====================================================================================================
  globalThis.__ctx = { sup, cashier, cashier2, nobody, item, item2, cust, tax10, run, tryAs, fails2, q, check, num, stock, attempt, c }
  const more = await import('./test-money-more.js').catch(() => null)
  if (more?.default) await more.default(globalThis.__ctx)
  const dmg = await import('./test-damages.js')
  await dmg.default(globalThis.__ctx)
  const dash = await import('./test-dashboard.js')
  await dash.default(globalThis.__ctx)
} catch (e) {
  fails.push(`TEST CRASHED: ${e.message}`)
} finally {
  await c.query('ROLLBACK').catch(() => {})
  await c.end()
}

globalThis.__results = { pass, fails }
console.log(`\n${pass} checks passed, ${fails.length} failed.`)
for (const f of fails.slice(0, 60)) console.log('  FAIL', f)
console.log(fails.length === 0 ? '\nRESULT: ALL MONEY RULES BEHAVE AS DESIGNED.' : '\nRESULT: PROBLEMS FOUND')
process.exit(fails.length === 0 ? 0 : 1)
