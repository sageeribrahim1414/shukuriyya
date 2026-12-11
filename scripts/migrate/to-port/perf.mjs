// Times the app's most used database calls as a signed-in Super Admin (server-side time, no network).
//   node perf.mjs --target=local|supabase
import { connectPg, parseTarget } from '../lib.js'
const c = await connectPg(parseTarget(process.argv))
const boss = (await c.query(`select u.auth_user_id uid, u.email from db_users u join db_roles r on r.id=u.role_id where r.is_super and u.auth_user_id is not null limit 1`)).rows[0]
await c.query('BEGIN')
await c.query('SET LOCAL ROLE authenticated')
await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [JSON.stringify({ sub: boss.uid, email: boss.email, role: 'authenticated' }), boss.uid])
const time = async (name, sql, n = 5) => { const t = []; for (let i = 0; i < n; i++) { const s = process.hrtime.bigint(); await c.query(sql); t.push(Number(process.hrtime.bigint() - s) / 1e6) } t.sort((a, b) => a - b); console.log(name.padEnd(46), `median ${t[Math.floor(n / 2)].toFixed(0).padStart(5)} ms   worst ${t[n - 1].toFixed(0).padStart(5)} ms`) }
await time('my_profile', `select public.my_profile()`)
await time('dashboard_summary', `select public.dashboard_summary()`)
await time('sales list (15, newest first, count)', `select *, count(*) over() from db_sales order by id desc limit 15`)
await time('sales list filtered by customer', `select * from db_sales where customer_id=16 order by id desc limit 15`)
await time('sales search by code', `select * from db_sales where sales_code ilike '%158%' or reference_no ilike '%158%' or created_by ilike '%158%' order by id desc limit 15`)
await time('items list (all, for POS)', `select id,item_name,item_code,stock,sales_price from db_items where status<>0 order by item_name limit 1000`)
await time('items search by name', `select id,item_name from db_items where item_name ilike '%fin%' or item_code ilike '%fin%' or custom_barcode ilike '%fin%' limit 15`)
await time('customers search', `select id,customer_name from db_customers where customer_name ilike '%ya%' or mobile ilike '%ya%' limit 20`)
await time('one invoice: lines + payments', `select (select count(*) from db_salesitems where sales_id=1500), (select count(*) from db_salespayments where sales_id=1500)`)
await time('audit trail page (25)', `select * from audit_log order by at desc, id desc limit 25`)
await time('report: sales (all dates)', `select public.report_sales(null,null,null,null,0,25)`).catch(() => {})
await time('report: stock', `select public.report_stock(null,null,false,0,25)`).catch(() => {})
await c.query('ROLLBACK'); await c.end()
