// Proves CSV import and SMS: whole-file checking, all-or-nothing saving, permissions, and message building.
//   node test-phase6.js --target=local          (SMS delivery itself is checked against a stand-in for pg_net)
// Runs inside a transaction that is ROLLED BACK. MUTATE=1 weakens two rules; the run must then report failures.
import { connectPg, parseTarget } from '../lib.js'

const target = parseTarget(process.argv)
const c = await connectPg(target)
const real = target === 'supabase'   // on Supabase the real pg_net is used: only the parts that do not need delivery are checked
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
    return { ok: true, rows: r.rows }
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
const n = async (sql, params = []) => Number((await one(sql, params)).n)
const rpc = (p, fn, ...args) => as(p, () => attempt(`SELECT public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) AS r`, args.map((a) => (typeof a === 'object' && a !== null ? JSON.stringify(a) : a))))

try {
  await c.query('BEGIN')
  // ---------------------------------------------------------------- people
  const mkRole = async (name, perms) => {
    const id = (await one(`INSERT INTO public.db_roles (role_name, status) VALUES ($1,1) RETURNING id`, [name])).id
    for (const k of perms) await c.query(`INSERT INTO public.db_permissions (role_id, permissions) VALUES ($1,$2)`, [id, k])
    return id
  }
  const mk = async (name, roleId) => {
    const email = `p6_${name}@test.invalid`
    const uid = (await one(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id`, [email])).id
    await c.query(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`p6_${name}`, email, roleId, uid])
    return { name, uid, email }
  }
  const superRole = (await one(`SELECT id FROM public.db_roles WHERE is_super LIMIT 1`)).id
  const importer = await mk('importer', await mkRole('p6_importer', ['import_items', 'import_customers', 'import_suppliers']))
  const plain = await mk('plain', await mkRole('p6_plain', ['items_view', 'customers_view']))
  const texter = await mk('texter', await mkRole('p6_texter', ['send_sms']))
  const cashier = await mk('cashier', await mkRole('p6_cashier', ['sales_add', 'pos']))
  const boss = await mk('boss', superRole)
  const anon = { anon: true }
  if (process.env.MUTATE) {
    // sabotage: hand the powerless roles the import and SMS permissions. The checks that say "refused" must now fail.
    await c.query(`INSERT INTO public.db_permissions (role_id, permissions) SELECT role_id, k FROM public.db_users u CROSS JOIN (VALUES ('import_items'), ('import_customers')) v(k) WHERE u.username = 'p6_plain' `)
    await c.query(`INSERT INTO public.db_permissions (role_id, permissions) SELECT u.role_id, 'send_sms' FROM public.db_users u WHERE u.username = 'p6_cashier'`)
  }

  // ================================================================ CSV import: contacts
  const baseCust = await n(`SELECT count(*) n FROM public.db_customers`)
  const existing = await one(`SELECT mobile FROM public.db_customers WHERE coalesce(mobile,'') <> '' LIMIT 1`)
  const good = [
    { _row: 2, name: 'Imp Customer One', mobile: '08011110001', email: 'one@example.com', country: 'Testland', state: 'Teststate', city: 'Gombe', opening_balance: '1500.50' },
    { _row: 3, name: 'Imp Customer Two', mobile: '08011110002', opening_balance: '' },
    { _row: 4, name: '', mobile: '08011110003' },               // empty name: skipped like the original
  ]
  check('plain user may not import', (await rpc(plain, 'import_contacts', 'customer', good)).ok, false)
  check('visitor may not import', (await rpc(anon, 'import_contacts', 'customer', good)).ok, false)

  const bad = [
    { _row: 2, name: 'Dup A', mobile: '08022220001' },
    { _row: 3, name: 'Dup B', mobile: '08022220001' },                    // same mobile twice in the file
    { _row: 4, name: 'Dup C', mobile: existing.mobile },                  // mobile already in the system
    { _row: 5, name: 'Bad email', email: 'nope' },
    { _row: 6, name: 'Bad money', opening_balance: 'abc' },
    { _row: 7, name: 'x'.repeat(60) },
  ]
  const chk = (await rpc(importer, 'import_contacts', 'customer', bad)).rows?.[0]?.r
  check('bad file is refused', chk.ok, false)
  check('every problem is listed with its row', chk.errors.map((e) => e.row).sort(), ['3', '4', '5', '6', '7'])
  check('nothing was saved', await n(`SELECT count(*) n FROM public.db_customers`), baseCust)

  // a file with good rows AND one bad row saves none of them
  const mixed = [...good.slice(0, 2), { _row: 5, name: 'Dup again', mobile: existing.mobile }]
  check('mixed file: refused', (await rpc(importer, 'import_contacts', 'customer', mixed)).rows[0].r.ok, false)
  check('mixed file: none of the good rows saved', await n(`SELECT count(*) n FROM public.db_customers WHERE customer_name LIKE 'Imp Customer%'`), 0)

  const dry = (await rpc(importer, 'import_contacts', 'customer', good, true)).rows[0].r
  check('check-only: ok and counts rows', [dry.ok, dry.count, dry.skipped], [true, 2, 1])
  check('check-only saves nothing', await n(`SELECT count(*) n FROM public.db_customers WHERE customer_name LIKE 'Imp Customer%'`), 0)

  const ok = (await rpc(importer, 'import_contacts', 'customer', good)).rows[0].r
  check('good file imported', [ok.ok, ok.imported, ok.skipped, ok.new_countries, ok.new_states], [true, 2, 1, 1, 1])
  const c1 = await one(`SELECT * FROM public.db_customers WHERE customer_name='Imp Customer One'`)
  check('customer saved with code, owner, balance, place', [/^[A-Z]*\d{4,}$/.test(c1.customer_code), c1.created_by, Number(c1.opening_balance), c1.city, c1.status], [true, 'p6_importer', 1500.5, 'Gombe', 1])
  check('country and state were created and linked', [await n(`SELECT count(*) n FROM public.db_country WHERE country='Testland' AND id::text = $1`, [c1.country_id]), await n(`SELECT count(*) n FROM public.db_states WHERE state='Teststate' AND id::text = $1`, [c1.state_id])], [1, 1])
  check('second customer: blank balance becomes 0', Number((await one(`SELECT opening_balance FROM public.db_customers WHERE customer_name='Imp Customer Two'`)).opening_balance), 0)
  check('importing the same file again is refused (mobiles exist)', (await rpc(importer, 'import_contacts', 'customer', good)).rows[0].r.ok, false)
  check('the import is in the audit trail', await n(`SELECT count(*) n FROM public.audit_log WHERE entity='Import' AND summary LIKE 'Imported 2 customers%'`), 1)
  check('too many rows is refused', (await rpc(importer, 'import_contacts', 'customer', Array.from({ length: 2001 }, (_, i) => ({ _row: i, name: `n${i}` })))).ok, false)

  // suppliers: duplicate NAME is also refused
  const sup = [{ _row: 2, name: 'Imp Supplier A', mobile: '08033330001', country: 'Testland' }, { _row: 3, name: 'imp supplier a', mobile: '08033330002' }]
  const sres = (await rpc(importer, 'import_contacts', 'supplier', sup)).rows[0].r
  check('supplier file with repeated name is refused', [sres.ok, sres.errors[0].row], [false, '3'])
  const sok = (await rpc(importer, 'import_contacts', 'supplier', [sup[0]])).rows[0].r
  check('supplier imported (country reused, not duplicated)', [sok.ok, sok.imported, sok.new_countries], [true, 1, 0])
  check('supplier row has integer links', (await one(`SELECT country_id FROM public.db_suppliers WHERE supplier_name='Imp Supplier A'`)).country_id > 0, true)

  // ================================================================ CSV import: items
  await c.query(`INSERT INTO public.db_items (item_name, custom_barcode, status) VALUES ('p6 existing item', 'EXISTBC', 1)`)
  const baseItems = await n(`SELECT count(*) n FROM public.db_items`)
  const bc = { custom_barcode: 'EXISTBC' }
  const itemsOk = [
    { _row: 2, name: 'Imp Item Excl', category: 'Imp Cat', sku: 'S1', hsn: 'H1', unit: 'Imp Unit', alert_qty: '5', brand: 'Imp Brand', expire_date: '2027-01-31', price: '100', tax_name: 'Imp VAT', tax_rate: '5', tax_type: 'Exclusive', sales_price: '120', stock: '10', barcode: 'IMPBC001', discount_type: 'Percentage', discount: '10' },
    { _row: 3, name: 'Imp Item Incl', category: 'imp cat', unit: 'IMP UNIT', price: '200', tax_name: 'imp vat', tax_type: 'Inclusive', sales_price: '240', stock: '0', discount_type: 'Fixed', discount: '5' },
    { _row: 4, name: 'Imp Item Plain', price: '50', sales_price: '' },
    { _row: 5, name: '' },
  ]
  check('plain user may not import items', (await rpc(plain, 'import_items', itemsOk)).ok, false)
  const ibad = [
    { _row: 2, name: 'B1', price: '-5' }, { _row: 3, name: 'B2', tax_type: 'Sometimes' }, { _row: 4, name: 'B3', tax_name: 'Brand New Tax' },
    { _row: 5, name: 'B4', barcode: bc.custom_barcode }, { _row: 6, name: 'B5', barcode: 'DUP' }, { _row: 7, name: 'B6', barcode: 'DUP' },
    { _row: 8, name: 'B7', expire_date: 'soon' }, { _row: 9, name: 'B8', stock: '1.5' }, { _row: 10, name: 'B9', discount_type: 'Percentage', discount: '150' },
  ]
  const ib = (await rpc(importer, 'import_items', ibad)).rows[0].r
  check('bad item file refused, each problem listed', [ib.ok, ib.errors.map((e) => e.row).sort((a, b) => a - b)], [false, ['2', '3', '4', '5', '7', '8', '9', '10']])
  check('no item or lookup was saved', [await n(`SELECT count(*) n FROM public.db_items`), await n(`SELECT count(*) n FROM public.db_category WHERE category_name='Imp Cat'`)], [baseItems, 0])

  const io = (await rpc(importer, 'import_items', itemsOk)).rows[0].r
  check('items imported (importer has no items_add)', [io.ok, io.imported, io.skipped, io.new_categories, io.new_units, io.new_brands, io.new_taxes], [true, 3, 1, 1, 1, 1, 1])
  const i1 = await one(`SELECT * FROM public.db_items WHERE item_name='Imp Item Excl'`)
  check('exclusive item: prices, tax, stock, code', [Number(i1.price), Number(i1.sales_price), Number(i1.purchase_price), Number(i1.final_price), Number(i1.stock), /\d{4}$/.test(i1.item_code), i1.custom_barcode, i1.tax_type], [100, 120, 105, 126, 10, true, 'IMPBC001', 'Exclusive'])
  const i2 = await one(`SELECT * FROM public.db_items WHERE item_name='Imp Item Incl'`)
  check('inclusive item reuses category/unit/tax by name (case-blind)', [i2.category_id === i1.category_id, i2.unit_id === i1.unit_id, i2.tax_id === i1.tax_id, Number(i2.final_price), Number(i2.stock), i2.discount_type], [true, true, true, 240, 0, 'Fixed'])
  check('opening stock became a stock entry', await n(`SELECT count(*) n FROM public.db_stockentry WHERE item_id=$1 AND qty=10`, [i1.id]), 1)
  check('plain item: sales price falls back to price', Number((await one(`SELECT sales_price FROM public.db_items WHERE item_name='Imp Item Plain'`)).sales_price), 50)
  check('new tax was created with its rate', Number((await one(`SELECT tax FROM public.db_tax WHERE tax_name='Imp VAT'`)).tax), 5)
  check('import switch is off again afterwards', (await as(importer, () => attempt(`SELECT public.save_item(NULL, '{"item_name":"x","price":"1"}'::jsonb, 0)`))).ok, false)
  check('imported items are in the audit trail', await n(`SELECT count(*) n FROM public.audit_log WHERE entity='Import' AND summary LIKE 'Imported 3 items%'`), 1)

  // ================================================================ SMS settings and sending
  const gateway = [
    { info: 'url', key: 'weblink', key_value: 'https://sms.example.com/send' },
    { info: 'mobile', key: 'to', key_value: '' }, { info: 'message', key: 'text', key_value: '' },
    { info: '', key: 'authkey', key_value: 'SECRET-123' }, { info: '', key: 'sender', key_value: 'SHUKURIYYA' },
  ]
  check('only sms_api_edit may save the gateway', [(await rpc(texter, 'save_sms_api', true, gateway)).ok, (await rpc(anon, 'save_sms_api', true, gateway)).ok], [false, false])
  const sendOff = (await rpc(texter, 'send_sms', '08011110001', 'Hello')).rows[0].r
  check('SMS off: refused with a clear reason', [sendOff.ok, /switched off/i.test(sendOff.error)], [false, true])
  check('boss saves gateway and turns SMS on', (await rpc(boss, 'save_sms_api', true, gateway)).ok, true)
  check('settings stored, SMS on', [await n(`SELECT count(*) n FROM public.db_smsapi`), await n(`SELECT sms_status n FROM public.db_company LIMIT 1`)], [5, 1])
  check('the secret key is not in the audit trail', (await one(`SELECT count(*) = 0 AS ok FROM public.audit_log WHERE details::text LIKE '%SECRET-123%' OR summary LIKE '%SECRET-123%'`)).ok, true)
  check('person without send_sms may not send', (await rpc(cashier, 'send_sms', '08011110001', 'Hello')).ok, false)
  check('visitor may not send', (await rpc(anon, 'send_sms', '08011110001', 'Hello')).ok, false)
  check('bad number refused', (await rpc(texter, 'send_sms', '12', 'Hello')).rows[0].r.ok, false)
  check('empty message refused', (await rpc(texter, 'send_sms', '08011110001', '   ')).rows[0].r.ok, false)
  check('overlong message refused', (await rpc(texter, 'send_sms', '08011110001', 'x'.repeat(1001))).rows[0].r.ok, false)

  if (!real) {
    const sent = (await rpc(texter, 'send_sms', '0801 111-0001', 'Hello ₦5,000 thanks')).rows[0].r
    check('message queued', sent.ok, true)
    const req = await one(`SELECT * FROM net.test_requests WHERE id = $1`, [sent.request])
    check('gateway address and fields as configured', [req.url, req.params.to, req.params.text, req.params.authkey, req.params.sender, req.params.unicode], ['https://sms.example.com/send', '08011110001', 'Hello ₦5,000 thanks', 'SECRET-123', 'SHUKURIYYA', '1'])
    check('result lookup works', (await rpc(texter, 'sms_result', sent.request)).rows[0].r.ok, true)
    check('SMS is in the audit trail without the secret', await n(`SELECT count(*) n FROM public.audit_log WHERE entity='SMS' AND summary = 'Sent SMS to 08011110001'`), 1)
    // private addresses are refused
    await c.query(`UPDATE public.db_smsapi SET key_value = 'http://192.168.1.5/x' WHERE "key" = 'weblink'`)
    check('private gateway address refused', (await rpc(texter, 'send_sms', '08011110001', 'Hi')).rows[0].r.ok, false)
    await c.query(`UPDATE public.db_smsapi SET key_value = 'https://sms.example.com/send' WHERE "key" = 'weblink'`)
    await c.query(`DELETE FROM public.db_smsapi WHERE info = 'message'`)
    check('incomplete gateway refused', (await rpc(texter, 'send_sms', '08011110001', 'Hi')).rows[0].r.ok, false)
    await c.query(`INSERT INTO public.db_smsapi (info, "key", key_value) VALUES ('message', 'text', '')`)

    // ---- sale / return messages from the templates
    await c.query(`UPDATE public.db_customers SET mobile = '08055550001' WHERE id = (SELECT customer_id FROM public.db_sales WHERE customer_id <> 1 AND created_by IS NOT NULL ORDER BY id DESC LIMIT 1)`)
    await c.query(`UPDATE public.db_customers SET mobile = '08055550002' WHERE id = (SELECT customer_id FROM public.db_salesreturn WHERE customer_id <> 1 ORDER BY id DESC LIMIT 1) AND mobile IS DISTINCT FROM '08055550001'`)
    const sale = await one(`SELECT s.id, s.sales_code, c.customer_name, c.mobile FROM public.db_sales s JOIN public.db_customers c ON c.id = s.customer_id WHERE c.id <> 1 AND c.mobile ~ '^[0-9]{8,15}$' AND s.created_by IS NOT NULL ORDER BY s.id DESC LIMIT 1`)
    const m0 = await n(`SELECT count(*) n FROM net.test_requests`)
    const dm = (await rpc(boss, 'send_document_sms', 'sale', sale.id)).rows[0].r
    check('sale SMS queued', dm.ok, true)
    const dreq = await one(`SELECT params FROM net.test_requests ORDER BY id DESC LIMIT 1`)
    check('sale SMS text is filled in (no placeholders left, name and number present)', [!/\{\{/.test(dreq.params.text), dreq.params.text.includes(sale.customer_name), dreq.params.text.includes(sale.sales_code), dreq.params.to], [true, true, true, sale.mobile.replace(/[\s\-()]/g, '')])
    check('one request sent', await n(`SELECT count(*) n FROM net.test_requests`), m0 + 1)
    check('cashier cannot SMS about someone else\'s sale', (await rpc(cashier, 'send_document_sms', 'sale', sale.id)).ok, false)
    check('visitor cannot', (await rpc(anon, 'send_document_sms', 'sale', sale.id)).ok, false)
    const walkin = await one(`SELECT id FROM public.db_sales WHERE customer_id = 1 LIMIT 1`)
    if (walkin) check('walk-in customer: no SMS', (await rpc(boss, 'send_document_sms', 'sale', walkin.id)).rows[0].r.ok, false)
    await c.query(`UPDATE public.db_smstemplates SET status = 0 WHERE id = 1`)
    check('switched-off template: no SMS', (await rpc(boss, 'send_document_sms', 'sale', sale.id)).rows[0].r.ok, false)
    const ret = await one(`SELECT r.id FROM public.db_salesreturn r JOIN public.db_customers c ON c.id = r.customer_id WHERE c.id <> 1 AND c.mobile ~ '^[0-9]{8,15}$' LIMIT 1`)
    if (ret) {
      const rm = (await rpc(boss, 'send_document_sms', 'sales_return', ret.id)).rows[0].r
      check('sales return SMS queued', rm.ok, true)
    }
  }
} finally {
  await c.query('ROLLBACK').catch(() => {})
  await c.end()
}

console.log(`\n${pass} checks passed, ${fails.length} failed.`)
if (fails.length) { console.log(fails.map((f) => ' - ' + f).join('\n')); console.log('\nRESULT: PROBLEMS FOUND'); process.exit(1) }
console.log('\nRESULT: IMPORT AND SMS WORK AS DESIGNED.')
