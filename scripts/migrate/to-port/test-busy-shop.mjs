// A busy day: many people selling, paying and printing AT THE SAME TIME on the private local copy.
//   node test-busy-shop.mjs [people=30] [rounds=4]
// Every sale runs on its own connection and its own transaction, touching the same items (in different orders),
// the same customers, and the walk-in customer. Looks for deadlocks, lost updates and wrong totals.
// Leaves test sales behind: rebuild the local copy afterwards (bash rebuild-local.sh).
import pg from 'pg'
import { connectPg } from '../lib.js'

const PEOPLE = Number(process.argv[2] || 30)
const ROUNDS = Number(process.argv[3] || 4)
const admin = await connectPg('local')
const super_ = (await admin.query(`SELECT r.id FROM db_roles r WHERE r.is_super LIMIT 1`)).rows[0].id
let uid = (await admin.query(`SELECT id FROM auth.users WHERE email = 'busy@test.invalid'`)).rows[0]?.id
if (!uid) {
  uid = (await admin.query(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), 'busy@test.invalid', now()) RETURNING id`)).rows[0].id
  await admin.query(`INSERT INTO db_users (username, email, role_id, status, auth_user_id) VALUES ('busy_shop', 'busy@test.invalid', $1, 1, $2)`, [super_, uid])
}
const items = (await admin.query(`SELECT id, stock, sales_price, final_price FROM db_items WHERE status = 1 ORDER BY id LIMIT 4`)).rows
const customers = (await admin.query(`SELECT id FROM db_customers WHERE status = 1 ORDER BY id LIMIT 4`)).rows.map((r) => r.id)
const before = Object.fromEntries((await admin.query(`SELECT item_id, coalesce(sum(sales_qty),0) q FROM db_salesitems WHERE sales_status='Final' GROUP BY item_id`)).rows.map((r) => [r.item_id, Number(r.q)]))
const pool = new pg.Pool({ connectionString: process.env.PG_URL || 'postgresql://postgres@127.0.0.1:5433/shukuriyya', max: PEOPLE })

async function oneSale(n) {
  const c = await pool.connect()
  try {
    await c.query(`SELECT set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false)`, [JSON.stringify({ sub: uid, role: 'authenticated' }), uid])
    const order = [...items].sort(() => Math.random() - 0.5).slice(0, 2 + (n % 3))       // different items, different order each time
    const lines = order.map((i) => ({ item_id: i.id, qty: 1 + (n % 5), price: 100 + (n % 7) }))
    const total = lines.reduce((s, l) => s + l.qty * l.price, 0)
    const cust = n % 3 === 0 ? 1 : customers[n % customers.length]
    const t0 = Date.now()
    const r = (await c.query(`SELECT public.save_sale($1::jsonb) r`, [JSON.stringify({ mode: 'sale', sales_status: 'Final', customer_id: cust, items: lines, payments: [{ amount: total, payment_type: 'Cash' }] })])).rows[0].r
    const t1 = Date.now()
    await c.query(`SELECT public.get_print_doc('sale', $1)`, [r.id])                       // the receipt, like the POS prints
    return { ok: true, ms: t1 - t0, lines, total, id: r.id, grand: Number(r.grand_total) }
  } catch (e) { return { ok: false, err: e.message } } finally { c.release() }
}

let results = []
const t0 = Date.now()
for (let round = 0; round < ROUNDS; round++) results.push(...await Promise.all(Array.from({ length: PEOPLE }, (_, i) => oneSale(round * PEOPLE + i))))
const wall = Date.now() - t0
const ok = results.filter((r) => r.ok)
const errs = [...new Set(results.filter((r) => !r.ok).map((r) => r.err))]
const ms = ok.map((r) => r.ms).sort((a, b) => a - b)
console.log(`${results.length} sales by up to ${PEOPLE} people at once in ${(wall / 1000).toFixed(1)} s  (${(results.length / (wall / 1000)).toFixed(0)} sales per second)`)
console.log(`completed: ${ok.length}   failed: ${results.length - ok.length}${errs.length ? '\n  errors: ' + errs.join(' | ') : ''}`)
console.log(`time per sale (database side): median ${ms[Math.floor(ms.length / 2)]} ms, slowest ${ms[ms.length - 1]} ms`)

// ---- nothing lost: stock and totals add up exactly
let bad = 0
for (const i of items) {
  const sold = ok.reduce((s, r) => s + r.lines.filter((l) => l.item_id === i.id).reduce((a, l) => a + l.qty, 0), 0)
  const row = (await admin.query(`SELECT coalesce(sum(sales_qty),0) q FROM db_salesitems WHERE item_id = $1 AND sales_status = 'Final'`, [i.id])).rows[0]
  const stock = Number((await admin.query(`SELECT stock FROM db_items WHERE id = $1`, [i.id])).rows[0].stock)
  const recomputed = Number((await admin.query(`SELECT (SELECT coalesce(sum(qty),0) FROM db_stockentry WHERE item_id=$1) + (SELECT coalesce(sum(purchase_qty),0) FROM db_purchaseitems WHERE item_id=$1 AND purchase_status='Received') - (SELECT coalesce(sum(sales_qty),0) FROM db_salesitems WHERE item_id=$1 AND sales_status='Final') + (SELECT coalesce(sum(return_qty),0) FROM db_salesitemsreturn WHERE item_id=$1) - (SELECT coalesce(sum(return_qty),0) FROM db_purchaseitemsreturn WHERE item_id=$1) AS s`, [i.id])).rows[0].s)
  const qtyOk = Number(row.q) - (before[i.id] ?? 0) === sold
  const stockOk = Math.abs(stock - recomputed) < 0.001
  if (!qtyOk || !stockOk) { bad++; console.log(`  ITEM ${i.id}: sold in the sales ${Number(row.q) - (before[i.id] ?? 0)} vs expected ${sold}; stock ${stock} vs recomputed ${recomputed}`) }
}
const mismatched = (await admin.query(`SELECT count(*)::int n FROM db_sales s WHERE s.id = ANY($1) AND (round(s.paid_amount,2) <> round(s.grand_total,2) OR s.payment_status <> 'Paid')`, [ok.map((r) => r.id)])).rows[0].n
const dupCodes = (await admin.query(`SELECT count(*)::int n FROM (SELECT sales_code FROM db_sales GROUP BY sales_code HAVING count(*) > 1) x`)).rows[0].n
const wrongTotal = ok.filter((r) => Math.abs(r.grand - r.total) > 0.01).length
console.log(`stock and sold quantities exact for all items: ${bad === 0 ? 'yes' : 'NO'}   every sale fully paid: ${mismatched === 0 ? 'yes' : 'NO (' + mismatched + ')'}   duplicate invoice numbers: ${dupCodes}   wrong totals: ${wrongTotal}`)
await pool.end(); await admin.end()
const good = ok.length === results.length && bad === 0 && mismatched === 0 && dupCodes === 0 && wrongTotal === 0
console.log(good ? '\nRESULT: A BUSY SHOP IS HANDLED CORRECTLY.' : '\nRESULT: PROBLEMS FOUND')
process.exit(good ? 0 : 1)
