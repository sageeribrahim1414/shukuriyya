// DEVELOPMENT ONLY (loaded only when running `npm run dev` with ?mock in the address).
// Answers the app's database requests with sample data so screens can be checked visually.
// It is not part of the production build.
import { PERMISSION_GROUPS } from '../config/permissions'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

const roles = [
  { id: 1, role_name: 'Admin', description: 'All Rights Permitted.', status: 1, is_super: false },
  { id: 2, role_name: 'Clerk', description: 'Level 1', status: 1, is_super: false },
  { id: 3, role_name: 'Cashier', description: 'level 2', status: 1, is_super: false },
  { id: 4, role_name: 'Manager', description: 'Level 3', status: 1, is_super: false },
  { id: 6, role_name: 'Super Admin', description: 'Full access to everything.', status: 1, is_super: true },
]
const allKeys = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.key))
const permsByRole: Record<number, string[]> = {
  2: allKeys.filter((k) => k.endsWith('_view')).slice(0, 8),
  3: ['pos', 'sales_add', 'sales_view', 'customers_view', 'customers_add', 'items_view'],
  4: allKeys.filter((k) => !k.startsWith('roles_') && !k.startsWith('users_')).slice(0, 40),
}
const staff = [
  { id: 1, username: 'Admin', firstname: null, lastname: null, email: 'admin@example.com', mobile: '08030000000', role_id: 1, role_name: 'Admin', is_super: false, status: 1, login_state: 'no_login' },
  { id: 3, username: 'Sample Manager', firstname: 'Sample', lastname: 'Manager', email: 'manager@example.com', mobile: null, role_id: 4, role_name: 'Manager', is_super: false, status: 1, login_state: 'login_exists' },
  { id: 15, username: 'Admin', firstname: null, lastname: null, email: 'admin@example.com', mobile: null, role_id: 6, role_name: 'Super Admin', is_super: true, status: 1, login_state: 'linked' },
  { id: 16, username: 'Amina', firstname: 'Amina', lastname: 'Bello', email: 'amina@example.com', mobile: null, role_id: 3, role_name: 'Cashier', is_super: false, status: 0, login_state: 'no_login' },
]

const samples: Record<string, unknown[]> = {
  db_category: [
    { id: 88, category_code: 'CT0088', category_name: 'Sachet Bags', description: null, status: 1 },
    { id: 87, category_code: 'CT0001', category_name: 'polyten', description: 'Packaging film', status: 1 },
    { id: 90, category_code: 'CT0090', category_name: 'Bottles', description: null, status: 0 },
  ],
  db_tax: [
    { id: 1, tax_name: 'None', tax: 0, group_bit: null, subtax_ids: null, status: 1, undelete_bit: 1 },
    { id: 2, tax_name: 'VAT', tax: 7.5, group_bit: null, subtax_ids: null, status: 1, undelete_bit: 0 },
    { id: 3, tax_name: 'VAT + Levy', tax: 9.5, group_bit: 1, subtax_ids: '2,4', status: 1, undelete_bit: 0 },
    { id: 4, tax_name: 'Levy', tax: 2, group_bit: null, subtax_ids: null, status: 0, undelete_bit: 0 },
  ],
}
samples.db_items = [
  { id: 19, item_code: 'IT0019', item_name: 'Table water 50cl (pack)', custom_barcode: '6001234', sku: '', category_id: 88, unit_id: 23, brand_id: 0, alert_qty: 200, stock: 531, purchase_price: 110, final_price: 200, price: 110, tax_id: 1, tax_type: 'Exclusive', profit_margin: 82, sales_price: 200, discount_type: 'Percentage', discount: 0, status: 1, item_image: null },
  { id: 3, item_code: 'IT0003', item_name: 'finished bags', custom_barcode: '', sku: '', category_id: 87, unit_id: 23, brand_id: 0, alert_qty: 847, stock: 0, purchase_price: 110, final_price: 200, price: 110, tax_id: 1, tax_type: 'Exclusive', profit_margin: 82, sales_price: 200, discount_type: 'Percentage', discount: 0, status: 1, item_image: null },
  { id: 4, item_code: 'IT0004', item_name: 'Bottle cap (carton)', custom_barcode: '', sku: 'BC-1', category_id: 88, unit_id: 23, brand_id: 0, alert_qty: 0, stock: -3, purchase_price: 50, final_price: 80, price: 50, tax_id: 1, tax_type: 'Exclusive', profit_margin: 60, sales_price: 80, discount_type: 'Percentage', discount: 0, status: 0, item_image: null },
]
samples.db_customers = [
  { id: 16, customer_code: 'CU0016', customer_name: 'mal Yau', mobile: '08030001111', email: null, opening_balance: 5000, sales_due: 50000, status: 1, country_id: '3', state_id: '54', city: null },
  { id: 1, customer_code: 'CU0001', customer_name: 'Walk-in customer', mobile: '', email: null, opening_balance: null, sales_due: 0, status: 1, country_id: '', state_id: '', city: null },
]
samples.db_suppliers = [{ id: 1, supplier_code: 'SP0001', supplier_name: 'Pratap NCPC', mobile: '08031112222', email: 'pratap@example.com', opening_balance: 0, purchase_due: 5807712, status: 1 }]
samples.db_currency = [{ id: 56, currency_name: 'Naira', currency_code: 'NGN', currency: '₦', status: 1 }]
samples.db_units = [{ id: 23, unit_name: 'bags', description: null, status: 1 }]
samples.db_brands = [{ id: 121, brand_code: 'CT0001', brand_name: 'pz', description: 'plastic', status: 1 }]
samples.db_country = [{ id: 3, country: 'Nigeria', country_code: null, status: 1 }]
samples.db_states = [{ id: 54, state: 'GOMBE', country: 'Nigeria', status: 1 }]
samples.db_timezone = [{ timezone: 'Africa/Lagos' }, { timezone: 'Africa/Accra' }]
samples.db_company = [{ id: 1, company_name: 'SHUKURIYYA', mobile: '08012345678', phone: '08087654321', email: 'info@example.com', website: 'www.example.com', country: 'Nigeria', state: 'LAGOS', city: 'Lagos', address: '1 Sample Street', postcode: '100001', gst_no: '', vat_no: '', pan_no: '', bank_details: '', sales_terms_and_conditions: '', company_logo: 'New_project1.jpg', signature: null, show_signature: 1, sales_init: 'SL', item_init: 'IT', customer_init: 'CU', supplier_init: 'SP', category_init: 'CT', expense_init: 'EX', purchase_init: 'PU', purchase_return_init: 'PR', sales_return_init: 'PR' }]
samples.db_sitesettings = [{ id: 1, receipt_paper: '80mm', receipt_show_logo: 0, receipt_show_qr: 1, site_name: 'SHUKURIYYA', currency_id: 56, currency_placement: 'Left', timezone: 'Africa/Lagos', date_format: 'mm/dd/yyyy', time_format: 12, number_to_words: 'Default', sales_discount: 0, sales_invoice_format_id: 2, sales_invoice_footer_text: 'THANK YOU FOR YOUR PATRONAGE', round_off: 1, disable_tax: 1, change_return: 1, show_upi_code: 1 }]

samples.db_smsapi = [{ info: 'url', key: 'weblink', key_value: 'https://sms.example.com/send' }, { info: 'mobile', key: 'to', key_value: '' }, { info: 'message', key: 'text', key_value: '' }, { info: '', key: 'authkey', key_value: 'abc123' }]
samples.db_paymenttypes = [{ id: 1, payment_type: 'Cash', status: 1 }, { id: 2, payment_type: 'Card', status: 1 }, { id: 4, payment_type: 'Transfer', status: 1 }]
samples.db_sales = [
  { id: 1590, sales_code: 'SL1590', sales_date: '2026-10-21', sales_status: 'Final', customer_id: 16, grand_total: 52000, paid_amount: 20000, payment_status: 'Partial', created_by: 'Admin', return_bit: null, subtotal: 52000, reference_no: '' },
  { id: 1589, sales_code: 'SL1589', sales_date: '2026-10-21', sales_status: 'Final', customer_id: 1, grand_total: 18400, paid_amount: 18400, payment_status: 'Paid', created_by: 'Admin', return_bit: 1, subtotal: 18400, reference_no: '' },
  { id: 1588, sales_code: 'SL1588', sales_date: '2026-10-20', sales_status: 'Quotation', customer_id: 1, grand_total: 9000, paid_amount: 0, payment_status: 'Unpaid', created_by: 'Admin', return_bit: null, subtotal: 9000, reference_no: 'Q-12' },
]
samples.db_salesitems = [{ id: 1, sales_id: 1590, item_id: 19, sales_qty: 260, price_per_unit: 200, discount_amt: null, tax_amt: null, total_cost: 52000, description: null }]
samples.db_salespayments = [{ id: 1, sales_id: 1590, payment_date: '2026-10-21', payment_type: 'Cash', payment: 20000, payment_note: 'deposit', change_return: null, created_by: 'Admin' }]
samples.db_hold = [{ id: 3, customer_id: 16, sales_date: '2026-10-21', grand_total: 6400, customer: 'mal Yau', discount_to_all_input: null, discount_to_all_type: 'in_percentage' }]
samples.db_expense = [
  { id: 138, expense_code: 'EX0138', category_id: 12, expense_date: '2026-10-20', expense_amt: 25000, expense_for: 'Diesel for generator', reference_no: '', note: 'weekly', created_by: 'Admin' },
  { id: 137, expense_code: 'EX0137', category_id: 13, expense_date: '2026-10-15', expense_amt: 120000, expense_for: 'Staff salary', reference_no: 'SAL-10', note: null, created_by: 'Admin' },
]
samples.db_damages = [
  { id: 3, damage_code: 'DM0003', damage_date: '2026-10-20', item_id: 19, qty: 12, unit_cost: 110, loss_amount: 1320, reason: 'Weather / water damage', note: 'store roof leak', created_by: 'Admin', db_items: { item_name: 'Table water 50cl (pack)', item_code: 'IT0019' } },
  { id: 2, damage_code: 'DM0002', damage_date: '2026-10-14', item_id: 19, qty: 4, unit_cost: 110, loss_amount: 440, reason: 'Broken', note: null, created_by: 'Sample Manager', db_items: { item_name: 'Table water 50cl (pack)', item_code: 'IT0019' } },
  { id: 1, damage_code: 'DM0001', damage_date: '2026-10-02', item_id: 19, qty: 2, unit_cost: 110, loss_amount: 220, reason: 'Theft / missing', note: null, created_by: 'Admin', db_items: { item_name: 'Table water 50cl (pack)', item_code: 'IT0019' } },
]
samples.db_expense_category = [{ id: 11, category_name: 'Repairs', status: 1 }, { id: 12, category_name: 'Fuel', status: 1 }, { id: 13, category_name: 'salary', status: 1 }]

const months = ['2025-11','2025-12','2026-01','2026-02','2026-03','2026-04','2026-05','2026-06','2026-07','2026-08','2026-09','2026-10']
const monthly = months.map((m, i) => ({ month: m, sales: [0, 0, 1200000, 2100000, 3800000, 4200000, 3600000, 5100000, 6300000, 5900000, 7200000, 8400000][i], purchases: [0, 0, 900000, 1500000, 2600000, 3100000, 2500000, 4000000, 4600000, 3900000, 5200000, 5800000][i], expenses: [0, 0, 200000, 350000, 500000, 640000, 560000, 810000, 900000, 760000, 1100000, 1300000][i] }))
const dashboard = {
  today: '2026-10-21', suppliers: 2, items: 19, customers: 33, purchases: 63, sales: 1205, net_sales: 58000000, expenses: 8278040, sales_due: 1151816, purchase_due: 8662758,
  today_received: 412500, today_purchases: 0, today_sales: 640200, today_expenses: 25000, today_sales_count: 14, monthly,
  top_items: [{ item: 'Table water 50cl (pack)', qty: 5200, total: 1040000 }, { item: 'finished bags', qty: 2900, total: 580000 }, { item: 'Bottle cap (carton)', qty: 1400, total: 112000 }],
  low_stock: [{ id: 3, item: 'finished bags', stock: 0, alert_qty: 847 }, { id: 4, item: 'Bottle cap (carton)', stock: -3, alert_qty: 100 }], low_stock_count: 12,
  recent_sales: [{ id: 1589, code: 'SL1589', date: '2026-10-21', party: 'Walk-in customer', total: 18400, payment_status: 'Paid' }, { id: 1588, code: 'SL1588', date: '2026-10-21', party: 'mal Yau', total: 52000, payment_status: 'Partial' }],
  top_debtors: [{ party: 'mal habu', due: 73700 }, { party: 'mal Yau', due: 50000 }, { party: 'k sani', due: 3200 }], top_creditors: [{ party: 'Pratap NCPC', due: 5807712 }, { party: 'ade', due: 2855046 }],
}
const salesRep = { count: 3, totals: { total: 70400, paid: 38400, due: 32000 }, rows: [
  { id: 1, code: 'SL1588', date: '2026-10-20', party_code: 'CU0016', party: 'mal Yau', total: 52000, paid: 20000, due: 32000, days_open: 4 },
  { id: 2, code: 'SL1589', date: '2026-10-21', party_code: 'CU0001', party: 'Walk-in customer', total: 18400, paid: 18400, due: 0, days_open: 0 }] }
const plRep = { opening_stock_price: 66906, sales_total: 58257714, sales_tax: 0, sales_other_charges: 0, sales_discount: 0, sales_paid: 57105898, sales_due: 1151816, sales_count: 1205, sales_return_total: 600, sales_return_tax: 0, sales_return_paid: 600, sales_return_due: 0,
  purchase_total: 35895073, purchase_tax: 0, purchase_other_charges: 0, purchase_discount: 0, purchase_paid: 27232315, purchase_due: 8662758, purchase_count: 63, purchase_return_total: 0, purchase_return_tax: 0, purchase_return_paid: 0, purchase_return_due: 0,
  expenses: 8278040, net_sales: 58257714, returns: 600, cost_of_goods_sold: 40100000, gross_profit: 18157114, net_profit: 9879074 }
const json = (body: unknown, init: ResponseInit = {}, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, ...init, headers: { 'content-type': 'application/json', ...extra } })

const auditRows = [
  { id: 3011, at: '2026-10-24T09:12:00Z', source: 'app', username: 'Admin', action: 'login', entity: 'User', summary: 'Signed in', ip: '102.89.34.7', device: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', details: null },
  { id: 3010, at: '2026-10-24T09:10:41Z', source: 'app', username: 'Admin', action: 'updated', entity: 'Item', summary: 'Changed item Table water 50cl (pack)', ip: '102.89.34.7', device: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', details: { sales_price: [180, 200] } },
  { id: 3009, at: '2026-10-24T09:05:02Z', source: 'app', username: 'Admin', action: 'permissions', entity: 'Role', summary: 'Changed permissions of role Cashier (+2 / -1)', ip: '102.89.34.7', device: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', details: { added: ['sales_add', 'pos'], removed: ['sales_delete'] } },
  { id: 3008, at: '2026-10-21T16:50:56Z', source: 'legacy', username: 'Sample Manager', action: 'created', entity: 'Sale', summary: 'Created sale SL1589', ip: '::1', device: 'WIN-FLGIG14HKSS', details: { grand_total: 5250, sales_date: '2026-10-21', pos: 1 } },
  { id: 3007, at: '2026-10-20T10:03:20Z', source: 'legacy', username: 'Admin', action: 'created', entity: 'Sales payment', summary: 'Created sales payment 3000.00 on SL1588', ip: '::1', device: 'WIN-FLGIG14HKSS', details: { payment: 3000, payment_type: 'Cash', sales_code: 'SL1588', time_estimated: true } },
  { id: 3006, at: '2026-10-20T10:02:06Z', source: 'legacy', username: 'Admin', action: 'created', entity: 'Sale', summary: 'Created sale SL1587', ip: '::1', device: 'WIN-FLGIG14HKSS', details: { grand_total: 12400, sales_date: '2026-10-20', pos: null } },
]

export function installMockApi() {
  const real = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
    if (!url.pathname.includes('/rest/v1/')) return real(input, init)
    const table = url.pathname.split('/rest/v1/')[1]
    const method = (init?.method ?? 'GET').toUpperCase()
    const single = new Headers(init?.headers).get('accept')?.includes('pgrst.object')
    const eq = (col: string) => { const v = url.searchParams.get(col); return v?.startsWith('eq.') ? v.slice(3) : undefined }
    const pick = (rows: unknown[]) => (single ? json(rows[0] ?? null, rows.length ? {} : { status: 406 }) : json(rows))

    if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': '*/7' } })
    if (method !== 'GET' && !table.startsWith('rpc/')) return new Response(null, { status: 204 })
    if (table === 'rpc/audit_filters') return json({ entities: ['Expense', 'Item', 'Role', 'Sale', 'Sales payment', 'User'], users: ['Admin', 'Sample Manager'], first: '2018-11-27T00:00:00Z', total: 2993 })
    if (table === 'rpc/import_items' || table === 'rpc/import_contacts') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { p_rows: Record<string, string>[]; p_check_only: boolean }
      const bad = body.p_rows.filter((r) => r.name === 'BAD')
      if (bad.length) return json({ ok: false, error_count: bad.length, errors: bad.map((r) => ({ row: r._row, message: 'Mobile number 0803 already exists' })) })
      const count = body.p_rows.filter((r) => r.name).length
      return json(body.p_check_only ? { ok: true, count, skipped: body.p_rows.length - count } : { ok: true, imported: count, skipped: body.p_rows.length - count, new_categories: 1 })
    }
    if (table === 'rpc/send_sms') return json({ ok: true, request: 5 })
    if (table === 'rpc/backup_manifest') return json({ created_at: new Date().toISOString(), migrations: ['20261123000100_manual_backup.sql'], tables: [{ name: 'audit_log', rows: 2400 }, { name: 'db_sales', rows: 1200 }, { name: 'db_items', rows: 19 }, { name: 'app_private.app_settings', rows: 1 }] })
    if (table === 'rpc/backup_rows') {
      const a = JSON.parse(String(init?.body ?? '{}')) as { p_table: string; p_after: number; p_limit: number }
      const total = ({ audit_log: 2400, db_sales: 1200, db_items: 19, 'app_private.app_settings': 1 } as Record<string, number>)[a.p_table] ?? 0
      if (a.p_table === 'app_private.app_settings') return json({ rows: [{ key: 'legacy_cutoff', value: '2026-10-22' }], last_id: null })
      const from = Number(a.p_after), to = Math.min(total, from + Number(a.p_limit))
      return json({ rows: Array.from({ length: Math.max(0, to - from) }, (_, i) => ({ id: String(from + i + 1), note: 'sample' })), last_id: to > from ? to : null })
    }
    if (table === 'rpc/record_backup') return json(null)
    if (table === 'rpc/last_backup') return json({ at: new Date(Date.now() - 3 * 86400000).toISOString(), by: 'Admin', summary: 'Downloaded a backup' })
    if (table === 'rpc/sms_result') return json({ done: true, ok: true, status: 200 })
    if (table === 'rpc/list_staff') return json(staff)
    if (table === 'rpc/dashboard_summary') return json(dashboard)
    if (table === 'rpc/report_sales') return json(salesRep)
    if (table === 'rpc/report_profit_loss') return json({ ...plRep, damages: 1980 })
    if (table === 'rpc/damages_summary') return json({ loss: 1980, qty: 18, entries: 3 })
    if (table === 'rpc/get_print_doc') {
      const line = (name: string, qty: number, price: number, disc = 0) => ({ item_name: name, qty, price_per_unit: price, tax_rate: 0, tax_name: '', tax_amt: 0, discount_input: disc, discount_type: 'Fixed', discount_amt: disc, unit_total_cost: price, total_cost: qty * price - disc, hsn: '', description: '' })
      return json({
        header: { sales_code: 'SL0007', sales_date: '2026-10-21', created_time: '14:32:10', created_by: 'admin', grand_total: 85500, paid_amount: 85500, other_charges_amt: 0, tot_discount_to_all_amt: 0, subtotal: 85500, sales_status: 'Final', customer_id: 1 },
        lines: [line('Dangote cement 50kg bag', 10, 5200), line('Iron rod 12mm x 12m (long length, tests wrapping)', 20, 1500, 500), line('Roofing nails 3 inch (kg)', 3, 1500)],
        party: { customer_name: 'Emeka Builders Ltd', mobile: '08031234567', sales_due: 0, opening_balance: 0, country_name: 'Nigeria', state_name: 'Lagos' },
        company: { company_name: 'Shukuriyya', address: '12 Market Road', city: 'Ikeja', state: 'Lagos', country: 'Nigeria', email: 'info@example.com', mobile: '08030000000', phone: '', gst_no: '', vat_no: '', company_logo: '' },
        site: { ...(samples.db_sitesettings[0] as object), disable_tax: 0, change_return: 1, sales_invoice_format_id: 1, sales_invoice_footer_text: 'Thank you for your patronage', date_format: 'dd-mm-yyyy', time_format: 24 },
        change_return: 4500, linked_code: '' })
    }
    if (table === 'rpc/dashboard_period') {
      const { p_from, p_to } = JSON.parse(String(init?.body ?? '{}')) as { p_from: string; p_to: string }
      const ms = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
      const days = Math.round((ms(p_to) - ms(p_from)) / 86_400_000) + 1
      const sdays = Math.max(days, 14)
      const sfrom = new Date(ms(p_to) - (sdays - 1) * 86_400_000).toISOString().slice(0, 10)
      const gran = sdays <= 45 ? 'day' : sdays <= 200 ? 'week' : 'month'
      const step = gran === 'day' ? 1 : gran === 'week' ? 7 : 30
      const series = Array.from({ length: Math.max(1, Math.ceil(sdays / step)) }, (_, i) => ({
        start: new Date(ms(sfrom) + i * step * 86_400_000).toISOString().slice(0, 10),
        sales: Math.round((40000 + ((i * 7919) % 30000)) * step), purchases: Math.round((22000 + ((i * 6151) % 20000)) * step), expenses: Math.round((6000 + ((i * 4001) % 5000)) * step),
      }))
      const sum = (k: 'sales' | 'purchases' | 'expenses') => series.reduce((a, b) => a + b[k], 0)
      const cur = { sales: sum('sales'), sales_count: Math.round(days * 3.4), received: Math.round(sum('sales') * 0.86), purchases: sum('purchases'), purchase_count: Math.max(1, Math.round(days / 4)), expenses: sum('expenses'), damages: 1980 * Math.max(1, Math.round(days / 30)), gross_profit: Math.round(sum('sales') * 0.31), net_profit: Math.round(sum('sales') * 0.31 - sum('expenses') - 1980) }
      const prv = { ...cur, sales: Math.round(cur.sales * 0.9), received: Math.round(cur.received * 1.04), purchases: Math.round(cur.purchases * 1.0), expenses: Math.round(cur.expenses * 1.2), damages: Math.round(cur.damages * 0.5), gross_profit: Math.round(cur.gross_profit * 0.92), net_profit: Math.round(cur.net_profit * 0.8) }
      const day = (n: number) => new Date(ms(p_from) + n * 86_400_000).toISOString().slice(0, 10)
      return json({ from: p_from, to: p_to, days, series_from: sfrom, granularity: gran, prev_from: day(-days), prev_to: day(-1), can_profit: true, can_damages: true, current: cur, previous: prv, series,
        top_items: [{ item: 'Table water 50cl (pack)', qty: 260, total: 52000 }, { item: 'Bottle cap (carton)', qty: 90, total: 31500 }, { item: 'finished bags', qty: 40, total: 9800 }] })
    }
    if (table === 'rpc/save_damage') return json(4)
    if (table === 'rpc/report_stock') return json({ count: 2, totals: { stock: 528, stock_value: 66906, items: 2 }, rows: [{ id: 19, code: 'IT0019', item: 'Table water 50cl (pack)', brand: '', category: 'Sachet Bags', purchase_price: 110, sales_price: 200, stock: 531, stock_value: 58410 }, { id: 4, code: 'IT0004', item: 'Bottle cap (carton)', brand: '', category: 'Sachet Bags', purchase_price: 50, sales_price: 80, stock: -3, stock_value: -150 }] })
    if (table === 'rpc/save_sale') return json({ id: 1591, code: 'SL1591', grand_total: 5250, paid_amount: 5250, change_return: 750 })
    if (table.startsWith('rpc/')) return json(null)
    if (table === 'db_roles') {
      const id = eq('id')
      return pick(id ? roles.filter((r) => String(r.id) === id) : roles)
    }
    if (table === 'db_permissions') {
      const rid = eq('role_id')
      if (rid) return json((permsByRole[Number(rid)] ?? []).map((permissions) => ({ permissions })))
      return json(Object.entries(permsByRole).flatMap(([role_id, ks]) => ks.map(() => ({ role_id: Number(role_id) }))))
    }
    if (table === 'audit_log') {
      const rows = auditRows
      return json(rows, {}, { 'content-range': `0-${rows.length - 1}/2993` })
    }
    if (samples[table]) {
      let rows = samples[table] as Row[]
      const id = eq('id')
      if (id) rows = rows.filter((r) => String(r.id) === id)
      if (single) return json(rows[0] ?? null, rows.length ? {} : { status: 406 })
      return json(rows, {}, { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' })
    }
    return json([])
  }
}
