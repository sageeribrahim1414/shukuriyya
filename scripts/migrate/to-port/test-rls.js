// Proves the access rules (Row Level Security) behave as designed, for every role.
//   node test-rls.js --target=local|supabase
// Runs entirely inside a transaction that is ROLLED BACK: temporary logins/rows leave no trace.
import { connectPg, parseTarget } from '../lib.js'

const target = parseTarget(process.argv)
const c = await connectPg(target)
let pass = 0
const fails = []
const check = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++
  else fails.push(`${name}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`)
}

// Try a statement; always undo it so tests do not affect each other.
async function attempt(sql, params = []) {
  await c.query('SAVEPOINT a')
  try {
    const r = await c.query(sql, params)
    await c.query('ROLLBACK TO a')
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
const count = async (p, t) => as(p, async () => { const r = await attempt(`SELECT count(*)::int n FROM public.${t}`); return r.ok ? r.rows[0].n : 'ERR' })

const any = (perms, keys) => keys.some((k) => perms.has(k))
const SALES = ['sales_view','sales_add','sales_edit','sales_payment_view','sales_payment_add','sales_return_view','sales_return_add','sales_return_payment_view','pos','customers_view','dashboard_view','sales_report','item_sales_report','sales_payments_report','sales_return_report','profit_report','stock_report']
const SALES_ALL = ['view_all_users_sales_invoices','view_all_users_sales_return_invoices','customers_view','dashboard_view','sales_report','item_sales_report','sales_payments_report','sales_return_report','profit_report','stock_report']
const PURCH = ['purchase_view','purchase_add','purchase_edit','purchase_payment_view','purchase_payment_add','purchase_return_view','purchase_return_add','purchase_return_payment_view','suppliers_view','dashboard_view','purchase_report','item_purchase_report','purchase_payments_report','purchase_return_report','profit_report','stock_report','expired_items_report']
const PURCH_ALL = ['view_all_users_purchase_invoices','view_all_users_purchase_return_invoices','suppliers_view','dashboard_view','purchase_report','item_purchase_report','purchase_payments_report','purchase_return_report','profit_report','stock_report','expired_items_report']

// table, insert keys, update keys, delete keys, how the table is read
const MASTER = [
  ['db_items', ['items_add','import_items'], ['items_edit'], ['items_delete'], 'A'],
  ['db_stockentry', ['items_add','items_edit'], ['items_edit'], ['items_edit','items_delete'], 'A'],
  ['db_category', ['items_category_add'], ['items_category_edit'], ['items_category_delete'], 'A'],
  ['db_brands', ['brand_add'], ['brand_edit'], ['brand_delete'], 'A'],
  ['db_units', ['units_add'], ['units_edit'], ['units_delete'], 'A'],
  ['db_tax', ['tax_add'], ['tax_edit'], ['tax_delete'], 'A'],
  ['db_paymenttypes', ['payment_types_add'], ['payment_types_edit'], ['payment_types_delete'], 'A'],
  ['db_currency', ['currency_add'], ['currency_edit'], ['currency_delete'], 'A'],
  ['db_country', ['places_add'], ['places_edit'], ['places_delete'], 'A'],
  ['db_states', ['places_add'], ['places_edit'], ['places_delete'], 'A'],
  ['db_expense_category', ['expense_category_add'], ['expense_category_edit'], ['expense_category_delete'], 'A'],
  ['db_smstemplates', ['sms_template_add'], ['sms_template_edit'], ['sms_template_delete'], 'A'],
  ['db_company', [], ['company_edit'], [], 'A'],
  ['db_sitesettings', [], ['site_edit'], [], 'A'],
  ['db_warehouse', ['site_edit'], ['site_edit'], ['site_edit'], 'A'],
  ['db_customers', ['customers_add','import_customers'], ['customers_edit'], ['customers_delete'], 'CUST'],
  ['db_suppliers', ['suppliers_add','import_suppliers'], ['suppliers_edit'], ['suppliers_delete'], 'SUPP'],
  ['db_expense', ['expense_add'], ['expense_edit'], ['expense_delete'], 'EXP'],
]
const canRead = (kind, P) => ({
  A: true,
  CUST: any(P, [...SALES, ...PURCH, 'customers_add','customers_edit','import_customers']),
  SUPP: any(P, [...SALES, ...PURCH, 'suppliers_add','suppliers_edit','import_suppliers']),
  EXP: any(P, ['expense_view','expense_add','expense_edit','expense_report','profit_report','dashboard_view']),
}[kind])

try {
  await c.query('BEGIN')

  // Self-check of the tests themselves: MUTATE=1 deliberately weakens two rules (inside this rolled-back
  // transaction). The run MUST then report failures, otherwise the tests would be worthless.
  if (process.env.MUTATE) {
    await c.query(`DROP POLICY db_brands_del ON public.db_brands; CREATE POLICY db_brands_del ON public.db_brands FOR DELETE TO authenticated USING (true)`)
    await c.query(`DROP POLICY db_smsapi_read ON public.db_smsapi; CREATE POLICY db_smsapi_read ON public.db_smsapi FOR SELECT TO authenticated USING ((SELECT app_private.is_active()))`)
  }

  // ---- fixtures (owner-level, rolled back at the end) ----
  const mk = async (name, roleId, confirmed = true) => {
    const email = `rls_${name}@test.invalid`
    const uid = (await c.query(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, ${confirmed ? 'now()' : 'NULL'}) RETURNING id`, [email])).rows[0].id
    await c.query(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`rls_${name}`, email, roleId, uid])
    return { name, uid, email, roleId }
  }
  const superRole = (await c.query(`SELECT id FROM public.db_roles WHERE is_super LIMIT 1`)).rows[0].id
  const noPermRole = (await c.query(`INSERT INTO public.db_roles (role_name, status) VALUES ('rls_noperm',1) RETURNING id`)).rows[0].id
  const adminTestRole = (await c.query(`INSERT INTO public.db_roles (role_name, status) VALUES ('rls_admintest',1) RETURNING id`)).rows[0].id
  for (const k of ['users_view','users_add','users_edit','users_delete','roles_view','roles_add','roles_edit','roles_delete'])
    await c.query(`INSERT INTO public.db_permissions (role_id, permissions) VALUES ($1,$2)`, [adminTestRole, k])

  const personas = [
    { ...(await mk('super', superRole)), label: 'Super Admin' },
    { ...(await mk('role2', 2)), label: 'Clerk (role 2)' },
    { ...(await mk('role3', 3)), label: 'Cashier (role 3)' },
    { ...(await mk('role4', 4)), label: 'Manager (role 4)' },
    { ...(await mk('role5', 5)), label: 'Admin. (role 5)' },
    { ...(await mk('noperm', noPermRole)), label: 'Active user, no permissions' },
    { ...(await mk('admintest', adminTestRole)), label: 'User/role manager (not super)' },
  ]
  for (const p of personas) {
    p.isSuper = p.roleId === superRole
    p.perms = new Set((await c.query(`SELECT permissions FROM public.db_permissions WHERE role_id=$1`, [p.roleId])).rows.map((r) => r.permissions))
    p.has = (keys) => p.isSuper || any(p.perms, keys)
  }
  const stranger = { name: 'stranger', uid: (await c.query(`INSERT INTO auth.users (id,email,email_confirmed_at) VALUES (gen_random_uuid(),'rls_stranger@test.invalid',now()) RETURNING id`)).rows[0].id, email: 'rls_stranger@test.invalid' }
  const dummy = {}
  for (const [t] of MASTER) dummy[t] = (await c.query(`INSERT INTO public.${t} DEFAULT VALUES RETURNING id`)).rows[0].id
  const totals = {
    sales: Number((await c.query(`SELECT count(*) FROM public.db_sales`)).rows[0].count),
    salesitems: Number((await c.query(`SELECT count(*) FROM public.db_salesitems`)).rows[0].count),
    purchase: Number((await c.query(`SELECT count(*) FROM public.db_purchase`)).rows[0].count),
    purchaseitems: Number((await c.query(`SELECT count(*) FROM public.db_purchaseitems`)).rows[0].count),
    users: Number((await c.query(`SELECT count(*) FROM public.db_users`)).rows[0].count),
  }

  // ---- per-role checks ----
  for (const p of personas) {
    const P = p.perms
    // reference data readable by every active user
    for (const t of ['db_items', 'db_tax', 'db_currency', 'db_sitesettings', 'db_roles']) check(`${p.label}: read ${t}`, (await count(p, t)) > 0, true)

    // master-data write matrix
    for (const [t, ins, upd, del, kind] of MASTER) {
      const rd = p.isSuper || canRead(kind, P)
      const r1 = await as(p, () => attempt(`INSERT INTO public.${t} DEFAULT VALUES`))
      check(`${p.label}: INSERT ${t}`, r1.ok, ins.length > 0 && p.has(ins))
      const r2 = await as(p, () => attempt(`UPDATE public.${t} SET id = id WHERE id = $1`, [dummy[t]]))
      check(`${p.label}: UPDATE ${t}`, r2.ok && r2.n === 1, upd.length > 0 && p.has(upd) && rd)
      const r3 = await as(p, () => attempt(`DELETE FROM public.${t} WHERE id = $1`, [dummy[t]]))
      check(`${p.label}: DELETE ${t}`, r3.ok && r3.n === 1, del.length > 0 && p.has(del) && rd)
    }

    // sensitive reads
    check(`${p.label}: read db_smsapi`, (await count(p, 'db_smsapi')) > 0, p.has(['sms_api_view', 'sms_api_edit']))
    check(`${p.label}: read db_users count`, await count(p, 'db_users'), p.has(['users_view','users_add','users_edit','users_delete','roles_view']) ? totals.users : 1)
    // invoices: sees all rows only with a "view all"/report key; otherwise only own (test users own none)
    const seesSales = p.has(SALES), allSales = p.has(SALES_ALL)
    check(`${p.label}: read db_sales`, await count(p, 'db_sales'), seesSales && allSales ? totals.sales : 0)
    check(`${p.label}: read db_salesitems`, await count(p, 'db_salesitems'), seesSales && allSales ? totals.salesitems : 0)
    const seesPur = p.has(PURCH), allPur = p.has(PURCH_ALL)
    check(`${p.label}: read db_purchase`, await count(p, 'db_purchase'), seesPur && allPur ? totals.purchase : 0)
    check(`${p.label}: read db_purchaseitems`, await count(p, 'db_purchaseitems'), seesPur && allPur ? totals.purchaseitems : 0)

    // money tables can never be written directly, not even by a Super Admin
    for (const t of ['db_sales', 'db_salesitems', 'db_salespayments', 'db_purchase', 'db_purchaseitems', 'db_customer_payments']) {
      const w = await as(p, () => attempt(`INSERT INTO public.${t} DEFAULT VALUES`))
      check(`${p.label}: direct INSERT ${t} is blocked`, w.ok, false)
      const u = await as(p, () => attempt(`UPDATE public.${t} SET id = id`))
      check(`${p.label}: direct UPDATE ${t} changes nothing`, u.ok && u.n > 0, false)
      const d = await as(p, () => attempt(`DELETE FROM public.${t}`))
      check(`${p.label}: direct DELETE ${t} changes nothing`, d.ok && d.n > 0, false)
    }

    // profile lookup
    const prof = await as(p, async () => (await attempt(`SELECT public.my_profile() AS j`)).rows?.[0]?.j)
    check(`${p.label}: my_profile role`, prof?.role_id, p.roleId)
    check(`${p.label}: my_profile is_super`, prof?.is_super, p.isSuper)
  }

  // ---- privilege-escalation attempts by a non-super who manages users/roles ----
  const adm = personas.find((x) => x.name === 'admintest')
  const sup = personas.find((x) => x.name === 'super')
  const supRow = (await c.query(`SELECT id FROM public.db_users WHERE auth_user_id=$1`, [sup.uid])).rows[0].id
  const admRow = (await c.query(`SELECT id FROM public.db_users WHERE auth_user_id=$1`, [adm.uid])).rows[0].id
  const esc = async (name, sql, params, wantOk) => check(`escalation: ${name}`, (await as(adm, () => attempt(sql, params))).ok, wantOk)
  await esc('promote self to Super Admin', `UPDATE public.db_users SET role_id=$1 WHERE id=$2`, [superRole, admRow], false)
  await esc('change own role at all', `UPDATE public.db_users SET role_id=2 WHERE id=$1`, [admRow], false)
  await esc('create a Super Admin user', `INSERT INTO public.db_users (username, role_id, status) VALUES ('rls_x',$1,1)`, [superRole], false)
  await esc('edit a Super Admin user', `UPDATE public.db_users SET firstname='x' WHERE id=$1`, [supRow], false)
  await esc('re-link a login to another profile', `UPDATE public.db_users SET auth_user_id=$1 WHERE id=$2`, [adm.uid, supRow], false)
  await esc('create a Super Admin role', `INSERT INTO public.db_roles (role_name,status,is_super) VALUES ('x',1,true)`, [], false)
  await esc('make an ordinary role super', `UPDATE public.db_roles SET is_super=true WHERE id=2`, [], false)
  await esc('edit the Super Admin role', `UPDATE public.db_roles SET description='x' WHERE id=$1`, [superRole], false)
  const delSup = await as(adm, () => attempt(`DELETE FROM public.db_users WHERE id=$1`, [supRow]))
  check('escalation: delete a Super Admin user', delSup.ok && delSup.n > 0, false)
  const delSupRole = await as(adm, () => attempt(`DELETE FROM public.db_roles WHERE id=$1`, [superRole]))
  check('escalation: delete the Super Admin role', delSupRole.ok && delSupRole.n > 0, false)
  await esc('legit: create an ordinary user', `INSERT INTO public.db_users (username, role_id, status) VALUES ('rls_ok',2,1)`, [], true)
  await esc('legit: create an ordinary role', `INSERT INTO public.db_roles (role_name,status) VALUES ('rls_ok',1)`, [], true)
  const supOk = await as(sup, () => attempt(`UPDATE public.db_users SET role_id=$1 WHERE id=$2`, [3, admRow]))
  check('super can change another user\'s role', supOk.ok && supOk.n === 1, true)
  const supRole = await as(sup, () => attempt(`INSERT INTO public.db_roles (role_name,status) VALUES ('rls_new',1)`))
  check('super can create a role', supRole.ok, true)

  // ---- role / staff functions used by the Roles and Users screens ----
  const noperm = personas.find((x) => x.name === 'noperm')
  const rpc = (p, sql, params) => as(p, () => attempt(sql, params))
  // run something, then undo it all (lets us read the result of a change before undoing)
  const keep = async (fn) => { await c.query('SAVEPOINT k'); try { return await fn() } finally { await c.query('ROLLBACK TO k') } }
  const permsOf = async (id) => (await c.query(`SELECT permissions FROM public.db_permissions WHERE role_id=$1 ORDER BY 1`, [id])).rows.map((r) => r.permissions)

  check('no-permission user: save_role denied', (await rpc(noperm, `SELECT public.save_role(NULL,'rls_x',NULL,1,'{}')`)).ok, false)
  check('no-permission user: delete_role denied', (await rpc(noperm, `SELECT public.delete_role(2)`)).ok, false)
  check('no-permission user: list_staff denied', (await rpc(noperm, `SELECT * FROM public.list_staff()`)).ok, false)
  check('manager: create a role with permissions they hold', (await rpc(adm, `SELECT public.save_role(NULL,'rls_r1','d',1,ARRAY['users_view','roles_view'])`)).ok, true)
  check('manager: cannot grant a permission they lack', (await rpc(adm, `SELECT public.save_role(NULL,'rls_r2',NULL,1,ARRAY['sales_delete'])`)).ok, false)
  check('manager: cannot edit the Super Admin role', (await rpc(adm, `SELECT public.save_role($1,'x',NULL,1,'{}')`, [superRole])).ok, false)
  check('manager: duplicate role name refused', (await rpc(adm, `SELECT public.save_role(NULL,'clerk',NULL,1,'{}')`)).ok, false)
  check('manager: empty role name refused', (await rpc(adm, `SELECT public.save_role(NULL,'  ',NULL,1,'{}')`)).ok, false)
  check('super: can grant any permission', (await rpc(sup, `SELECT public.save_role(NULL,'rls_r3',NULL,1,ARRAY['sales_delete','items_delete'])`)).ok, true)
  check('super: invalid permission name refused', (await rpc(sup, `SELECT public.save_role(NULL,'rls_r4',NULL,1,ARRAY['Bad Key!'])`)).ok, false)
  check('super: cannot edit the Super Admin role either', (await rpc(sup, `SELECT public.save_role($1,'x',NULL,1,'{}')`, [superRole])).ok, false)

  // editing replaces the permission set exactly
  const editRole = (await c.query(`INSERT INTO public.db_roles (role_name,status) VALUES ('rls_edit',1) RETURNING id`)).rows[0].id
  for (const k of ['users_view', 'roles_view', 'sales_delete']) await c.query(`INSERT INTO public.db_permissions (role_id,permissions) VALUES ($1,$2)`, [editRole, k])
  await keep(async () => {
    const r = await rpc(adm, `SELECT public.save_role($1,'rls_renamed','x',1,ARRAY['users_view','users_add'])`, [editRole])
    check('manager: edit a role', r.ok, true)
  })
  // (attempt() rolled that back; redo without rollback to inspect the stored result)
  await keep(async () => {
    await as(adm, async () => { await c.query(`SELECT public.save_role($1,'rls_renamed','x',1,ARRAY['users_view','users_add'])`, [editRole]) })
    check('edit stores exactly the new permission set (keeps ones they cannot grant? no: removes unticked)', await permsOf(editRole), ['users_add', 'users_view'])
    check('edit stores the new name', (await c.query(`SELECT role_name FROM public.db_roles WHERE id=$1`, [editRole])).rows[0].role_name, 'rls_renamed')
  })
  check('manager: editing cannot ADD a permission they lack (sales_delete stays only if already there)',
    (await rpc(adm, `SELECT public.save_role($1,'rls_edit',NULL,1,ARRAY['users_view','items_delete'])`, [editRole])).ok, false)
  check('manager: may keep an existing permission they lack',
    (await rpc(adm, `SELECT public.save_role($1,'rls_edit',NULL,1,ARRAY['users_view','sales_delete'])`, [editRole])).ok, true)

  // deleting roles
  const emptyRole = (await c.query(`INSERT INTO public.db_roles (role_name,status) VALUES ('rls_empty',1) RETURNING id`)).rows[0].id
  check('manager: delete an unused role', (await rpc(adm, `SELECT public.delete_role($1)`, [emptyRole])).ok, true)
  check('delete a role that still has staff is refused', (await rpc(sup, `SELECT public.delete_role(2)`)).ok, false)
  check('nobody can delete the Super Admin role', (await rpc(sup, `SELECT public.delete_role($1)`, [superRole])).ok, false)
  check('direct delete of a role in use is refused too', (await rpc(sup, `DELETE FROM public.db_roles WHERE id=2`)).ok, false)
  check('no-permission user: delete_role on unused role denied', (await rpc(noperm, `SELECT public.delete_role($1)`, [emptyRole])).ok, false)

  // staff list + login state
  const staff = await as(adm, async () => (await attempt(`SELECT * FROM public.list_staff()`)).rows)
  check('list_staff returns every staff profile', staff.length, totals.users)
  check('list_staff: linked logins are marked linked', staff.find((s) => s.username === 'rls_super')?.login_state, 'linked')
  check('list_staff: legacy profile without login', staff.find((s) => s.username === 'Admin')?.login_state, 'no_login')
  check('list_staff flags Super Admin profiles', staff.find((s) => s.username === 'rls_super')?.is_super, true)
  // a second profile with the same username or email is refused
  check('duplicate username (case-insensitive) refused', (await as(adm, () => attempt(`INSERT INTO public.db_users (username, role_id, status) VALUES ('RLS_ROLE2',2,1)`))).ok, false)
  check('duplicate email refused', (await as(adm, () => attempt(`INSERT INTO public.db_users (username, email, role_id, status) VALUES ('rls_dup','RLS_role2@test.invalid',2,1)`))).ok, false)

  // ---- master data rules (Phase 2) ----
  const q1 = async (sql, params) => (await c.query(sql, params)).rows
  const run = (p, sql, params) => as(p, async () => (await c.query(sql, params)).rows) // not rolled back; throws on error
  const fails2 = async (p, sql, params, text) => { // statement must fail, optionally mentioning `text`
    const r = await as(p, () => attempt(sql, params))
    return !r.ok && (!text || r.err.toLowerCase().includes(text.toLowerCase()))
  }

  // stock formula reproduces every stored stock figure (the original's own rule)
  const stockBefore = JSON.stringify(await q1(`SELECT id, stock::text FROM public.db_items WHERE item_name IS NOT NULL ORDER BY id`))
  await c.query(`SELECT app_private.recompute_item_stock(id) FROM public.db_items`)
  check('stock recomputation reproduces every stored stock figure', JSON.stringify(await q1(`SELECT id, stock::text FROM public.db_items WHERE item_name IS NOT NULL ORDER BY id`)), stockBefore)

  // codes: prefix + 4-digit number, only when none given
  const cat = (await q1(`INSERT INTO public.db_category (category_name) VALUES ('rls_cat') RETURNING id, category_code`))[0]
  check('new category gets a CT code', cat.category_code, 'CT' + String(cat.id).padStart(4, '0'))
  check('a supplied code is kept', (await q1(`INSERT INTO public.db_category (category_name, category_code) VALUES ('rls_cat2','ZZ9') RETURNING category_code`))[0].category_code, 'ZZ9')
  const cu = (await q1(`INSERT INTO public.db_customers (customer_name) VALUES ('rls_cust') RETURNING id, customer_code`))[0]
  check('new customer gets a CU code', cu.customer_code, 'CU' + String(cu.id).padStart(4, '0'))
  await c.query(`SELECT set_config('app.bulk_import','on',true)`)
  check('bulk import leaves codes untouched', (await q1(`INSERT INTO public.db_brands (brand_name) VALUES ('rls_bulk') RETURNING brand_code`))[0].brand_code, null)
  await c.query(`SELECT set_config('app.bulk_import','off',true)`)

  // calculated fields can't be edited from the app
  check('stock cannot be edited directly', await fails2(sup, `UPDATE public.db_items SET stock = 999`, [], 'calculated'), true)
  check('customer due cannot be edited directly', await fails2(sup, `UPDATE public.db_customers SET sales_due = 1 WHERE id = 1`, [], 'calculated'), true)
  check('supplier due cannot be edited directly', await fails2(sup, `UPDATE public.db_suppliers SET purchase_due = 1`, [], 'calculated'), true)
  check('a new customer cannot start with a due', await fails2(sup, `INSERT INTO public.db_customers (customer_name, sales_due) VALUES ('x', 5)`, [], 'calculated'), true)

  // deletes refused while in use
  const usedItem = (await q1(`SELECT item_id FROM public.db_salesitems LIMIT 1`))[0].item_id
  const usedCat = (await q1(`SELECT category_id FROM public.db_items WHERE category_id IS NOT NULL LIMIT 1`))[0].category_id
  const usedCust = (await q1(`SELECT customer_id FROM public.db_sales WHERE customer_id <> 1 LIMIT 1`))[0].customer_id
  check('item with sales cannot be deleted', await fails2(sup, `DELETE FROM public.db_items WHERE id=$1`, [usedItem], 'sales line'), true)
  check('category in use cannot be deleted', await fails2(sup, `DELETE FROM public.db_category WHERE id=$1`, [usedCat], 'item'), true)
  check('walk-in customer cannot be deleted', await fails2(sup, `DELETE FROM public.db_customers WHERE id=1`, [], 'walk-in'), true)
  check('customer with invoices cannot be deleted', await fails2(sup, `DELETE FROM public.db_customers WHERE id=$1`, [usedCust], 'sales invoice'), true)
  check('built-in tax cannot be deleted', await fails2(sup, `DELETE FROM public.db_tax WHERE id=1`, [], 'built in'), true)
  check('unused category can be deleted', (await as(sup, () => attempt(`DELETE FROM public.db_category WHERE id=$1`, [cat.id]))).n, 1)
  check('unused customer can be deleted', (await as(sup, () => attempt(`DELETE FROM public.db_customers WHERE id=$1`, [cu.id]))).n, 1)
  await c.query(`INSERT INTO public.db_cobpayments (customer_id, payment) VALUES ($1, 5)`, [cu.id])
  await keep(async () => {
    await run(sup, `DELETE FROM public.db_customers WHERE id=$1`, [cu.id])
    check('deleting a customer removes their opening-balance payments', Number((await q1(`SELECT count(*) FROM public.db_cobpayments WHERE customer_id=$1`, [cu.id]))[0].count), 0)
  })

  // saving items: prices are recalculated on the server
  const tax10 = (await q1(`INSERT INTO public.db_tax (tax_name, tax, status) VALUES ('rls_t10', 10, 1) RETURNING id`))[0].id
  const itemJson = (o) => JSON.stringify({ item_name: 'rls_item', price: 100, tax_id: tax10, tax_type: 'Exclusive', profit_margin: 50, sales_price: 150, ...o })
  await keep(async () => {
    const id = (await run(sup, `SELECT public.save_item(NULL, $1::jsonb, 25, 'opening') AS id`, [itemJson({})]))[0].id
    let it = (await q1(`SELECT item_code, purchase_price::text pp, final_price::text fp, stock::text st, status FROM public.db_items WHERE id=$1`, [id]))[0]
    check('save_item: exclusive tax, purchase price = price + tax', it.pp, '110.00')
    check('save_item: exclusive tax, final price = sales price + tax', it.fp, '165.00')
    check('save_item: opening stock recorded', it.st, '25.00')
    check('save_item: item gets an IT code', it.item_code, 'IT' + String(id).padStart(4, '0'))
    await run(sup, `SELECT public.save_item($1, $2::jsonb, 5, 'adjust')`, [id, itemJson({ tax_type: 'Inclusive' })])
    it = (await q1(`SELECT purchase_price::text pp, final_price::text fp, stock::text st FROM public.db_items WHERE id=$1`, [id]))[0]
    check('save_item: inclusive tax leaves prices as entered', [it.pp, it.fp], ['100.00', '150.00'])
    check('save_item: stock adjustment adds up', it.st, '30.00')
    const first = (await q1(`SELECT id FROM public.db_stockentry WHERE item_id=$1 ORDER BY id LIMIT 1`, [id]))[0].id
    await run(sup, `SELECT public.delete_stock_entry($1)`, [first])
    check('deleting a stock entry recalculates stock', (await q1(`SELECT stock::text st FROM public.db_items WHERE id=$1`, [id]))[0].st, '5.00')
    await run(sup, `DELETE FROM public.db_items WHERE id=$1`, [id])
    check('unsold item was deleted', Number((await q1(`SELECT count(*) FROM public.db_items WHERE id=$1`, [id]))[0].count), 0)
    check('deleting an item removes its stock entries', Number((await q1(`SELECT count(*) FROM public.db_stockentry WHERE item_id=$1`, [id]))[0].count), 0)
  })
  check('save_item: negative price refused', await fails2(sup, `SELECT public.save_item(NULL, $1::jsonb, 0)`, [itemJson({ price: -1 })], 'negative'), true)
  check('save_item: empty name refused', await fails2(sup, `SELECT public.save_item(NULL, $1::jsonb, 0)`, [itemJson({ item_name: ' ' })], 'name'), true)
  check('save_item: bad tax type refused', await fails2(sup, `SELECT public.save_item(NULL, $1::jsonb, 0)`, [itemJson({ tax_type: 'Weird' })], 'tax type'), true)
  check('save_item: unknown tax refused', await fails2(sup, `SELECT public.save_item(NULL, $1::jsonb, 0)`, [itemJson({ tax_id: 99999 })], 'tax not found'), true)
  for (const p of personas.filter((x) => !x.isSuper)) {
    check(`${p.label}: save_item allowed only with items_add`, (await as(p, () => attempt(`SELECT public.save_item(NULL, $1::jsonb, 0)`, [itemJson({})]))).ok, p.has(['items_add']))
    check(`${p.label}: editing an item needs items_edit`, (await as(p, () => attempt(`SELECT public.save_item($1, $2::jsonb, 0)`, [usedItem, itemJson({})]))).ok, p.has(['items_edit']))
    check(`${p.label}: delete_stock_entry needs items_edit`, await fails2(p, `SELECT public.delete_stock_entry(1)`, [], p.has(['items_edit']) ? 'not found' : 'permission'), true)
  }
  check('anonymous visitor: save_item blocked', (await as({ anon: true }, () => attempt(`SELECT public.save_item(NULL, '{}'::jsonb, 0)`))).ok, false)

  // ---- strangers and visitors ----
  for (const t of ['db_items', 'db_sales', 'db_customers', 'db_users', 'db_roles', 'db_permissions', 'db_smsapi', 'db_sitesettings'])
    check(`stranger (logged in, no profile): read ${t}`, await count(stranger, t), 0)
  check('stranger: insert db_brands blocked', (await as(stranger, () => attempt(`INSERT INTO public.db_brands DEFAULT VALUES`))).ok, false)
  check('stranger: my_profile is null', (await as(stranger, async () => (await attempt(`SELECT public.my_profile() AS j`)).rows[0].j)), null)
  const anon = { anon: true }
  for (const t of ['db_items', 'db_sales', 'db_users', 'db_sitesettings']) check(`anonymous visitor: read ${t} blocked`, (await as(anon, () => attempt(`SELECT 1 FROM public.${t} LIMIT 1`))).ok, false)
  check('anonymous visitor: my_profile blocked', (await as(anon, () => attempt(`SELECT public.my_profile()`))).ok, false)
  check('anonymous visitor: claim_profile blocked', (await as(anon, () => attempt(`SELECT public.claim_profile()`))).ok, false)

  // ---- claim_profile: first login links the login to the staff profile with the same verified email ----
  await c.query(`INSERT INTO public.db_users (username, email, role_id, status) VALUES ('rls_pending','rls_pending@test.invalid',3,1)`)
  const okUid = (await c.query(`INSERT INTO auth.users (id,email,email_confirmed_at) VALUES (gen_random_uuid(),'RLS_Pending@test.invalid',now()) RETURNING id`)).rows[0].id
  const claimed = await as({ uid: okUid, email: 'RLS_Pending@test.invalid' }, async () => (await attempt(`SELECT public.claim_profile() AS j`)).rows?.[0]?.j)
  check('claim_profile links a verified email (case-insensitive)', claimed?.username, 'rls_pending')
  await c.query(`INSERT INTO public.db_users (username, email, role_id, status) VALUES ('rls_pending2','rls_pending2@test.invalid',3,1)`)
  const badUid = (await c.query(`INSERT INTO auth.users (id,email,email_confirmed_at) VALUES (gen_random_uuid(),'rls_pending2@test.invalid',NULL) RETURNING id`)).rows[0].id
  const notClaimed = await as({ uid: badUid, email: 'rls_pending2@test.invalid' }, async () => (await attempt(`SELECT public.claim_profile() AS j`)).rows?.[0]?.j)
  check('claim_profile refuses an UNverified email', notClaimed, null)
} catch (e) {
  fails.push(`TEST CRASHED: ${e.message}`)
} finally {
  await c.query('ROLLBACK').catch(() => {})
  await c.end()
}

console.log(`\n${pass} checks passed, ${fails.length} failed.`)
for (const f of fails.slice(0, 60)) console.log('  FAIL', f)
if (fails.length > 60) console.log(`  ... and ${fails.length - 60} more`)
console.log(fails.length === 0 ? '\nRESULT: ALL ACCESS RULES BEHAVE AS DESIGNED.' : '\nRESULT: PROBLEMS FOUND')
process.exit(fails.length === 0 ? 0 : 1)
