// Dashboard for a chosen period + receipt paper setting. Loaded by test-money.js (same transaction, rolled back).
export default async function dashboard(ctx) {
  const { sup, run, fails2, q, check, num } = ctx
  const mk = async (name, keys) => {
    const email = `mt_${name}@test.invalid`
    const uid = (await q(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id`, [email]))[0].id
    const role = (await q(`INSERT INTO public.db_roles (role_name, status) VALUES ($1, 1) RETURNING id`, [`mt_r_${name}`]))[0].id
    for (const k of keys) await q(`INSERT INTO public.db_permissions (role_id, permissions) VALUES ($1,$2)`, [role, k])
    await q(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`mt_${name}`, email, role, uid])
    return { name, uid, email }
  }
  const plain = await mk('dashplain', ['dashboard_view'])
  const prof = await mk('dashprofit', ['dashboard_view', 'profit_report'])
  const dmgOnly = await mk('dashdmg', ['dashboard_view', 'damages_view'])
  const nobody = await mk('dashnobody', [])
  const dp = (p, from, to) => run(p, `SELECT public.dashboard_period($1::date, $2::date) AS r`, [from, to]).then((r) => r[0].r)

  // an empty stretch of the calendar (future dates, so nothing else in the test data lands in it)
  const it = (await q(`INSERT INTO public.db_items (item_name, price, purchase_price, sales_price, final_price, tax_type, status) VALUES ('mt_dash_item', 40, 40, 100, 100, 'Exclusive', 1) RETURNING id`))[0].id
  const cust = (await q(`INSERT INTO public.db_customers (customer_name, status) VALUES ('mt_dash_c', 1) RETURNING id`))[0].id
  const supp = (await q(`INSERT INTO public.db_suppliers (supplier_name, status) VALUES ('mt_dash_s', 1) RETURNING id`))[0].id
  const cat = (await q(`INSERT INTO public.db_expense_category (category_name) VALUES ('mt_dash_cat') RETURNING id`))[0].id
  const call = (p, fn, payload) => run(p, `SELECT public.${fn}($1::jsonb) AS r`, [JSON.stringify(payload)]).then((r) => r[0].r)
  const D1 = '2031-03-02', D2 = '2031-03-03', D3 = '2031-03-05', D4 = '2031-03-06'

  await call(sup, 'save_purchase', { supplier_id: supp, purchase_date: D2, items: [{ item_id: it, qty: 10, price: 40 }] })                           // 400, received
  await call(sup, 'save_purchase', { supplier_id: supp, purchase_date: D2, purchase_status: 'Pending', items: [{ item_id: it, qty: 100, price: 40 }] }) // not received: must NOT count
  const s1 = await call(sup, 'save_sale', { mode: 'sale', customer_id: cust, sales_date: D1, items: [{ item_id: it, qty: 5, price: 100 }], payments: [{ amount: 300, payment_type: 'Cash' }] }) // 500, paid 300
  await call(sup, 'save_sales_return', { sales_id: s1.id, return_date: D3, items: [{ item_id: it, qty: 1, price: 100 }] })                         // 100 back
  await q(`INSERT INTO public.db_expense (category_id, expense_amt, expense_for, expense_date) VALUES ($1, 70, 'fuel', $2)`, [cat, D3])
  await q(`INSERT INTO public.db_damages (damage_date, item_id, qty, unit_cost, loss_amount, reason) VALUES ($1, $2, 2, 40, 80, 'Broken')`, [D4, it])

  const r = await dp(sup, '2031-03-01', '2031-03-10')
  const c = r.current
  check('period: sales = invoices less returns (500 - 100)', num(c.sales), 400)
  check('period: sales count and money received', [c.sales_count, num(c.received)], [1, 300])
  check('period: purchases count only RECEIVED purchases (400, not the pending 4000)', [num(c.purchases), c.purchase_count], [400, 1])
  check('period: expenses and damages', [num(c.expenses), num(c.damages)], [70, 80])
  const pl = (await run(sup, `SELECT public.report_profit_loss('2031-03-01', '2031-03-10') AS r`))[0].r
  check('profit on the dashboard equals the Profit & Loss report (gross and net)', [num(c.gross_profit), num(c.net_profit)], [num(pl.gross_profit), num(pl.net_profit)])
  check('profit: net is gross less expenses and damages (no tax here)', num(c.net_profit), num(c.gross_profit) - 70 - 80)
  check('purchases on the dashboard match the Profit & Loss purchase count', c.purchase_count, pl.purchase_count)

  // the period just before it is the same length, and empty
  check('previous period: same length, ends the day before', [r.days, r.prev_from, r.prev_to], [10, '2031-02-19', '2031-02-28'])
  check('previous period is empty', [num(r.previous.sales), num(r.previous.purchases), num(r.previous.expenses), num(r.previous.damages)], [0, 0, 0, 0])

  // chart: by day for a short period, and the buckets add up to the totals
  check('chart: ten days -> by day, widened to a 14-day window', [r.granularity, r.series.length, r.series_from], ['day', 14, '2031-02-25'])
  check('chart: a single day still gets a 14-day trend', [(await dp(sup, D1, D1)).series.length], [14])
  const sum = (k) => Math.round(r.series.reduce((a, b) => a + num(b[k]), 0) * 100) / 100
  check('chart: buckets add up to the totals', [sum('sales'), sum('purchases'), sum('expenses')], [400, 400, 70])
  check('chart: the sale lands on its own day, the return on its own day', [num(r.series.find((b) => b.start === D1).sales), num(r.series.find((b) => b.start === D3).sales)], [500, -100])
  check('best sellers follow the period', [r.top_items.length, r.top_items[0]?.item], [1, 'mt_dash_item'])
  const wk = await dp(sup, '2031-01-01', '2031-04-30')   // 120 days
  const mo = await dp(sup, '2030-01-01', '2031-04-30')   // 485 days
  check('chart: about four months -> by week; over a year -> by month', [wk.granularity, mo.granularity], ['week', 'month'])
  check('chart: weekly and monthly buckets still add up to the same sales', [Math.round(wk.series.reduce((a, b) => a + num(b.sales), 0)), Math.round(mo.series.reduce((a, b) => a + num(b.sales), 0))], [400, 400])
  check('single day works (from = to)', (await dp(sup, D1, D1)).days, 1)

  // who sees what
  const p = await dp(plain, '2031-03-01', '2031-03-10')
  check('no profit permission: no profit figures, and the flag says so', [p.can_profit, 'gross_profit' in p.current, 'net_profit' in p.current, 'net_profit' in p.previous], [false, false, false, false])
  check('no damages permission: damages are left out', [p.can_damages, 'damages' in p.current, 'damages' in p.previous], [false, false, false])
  const dm = await dp(dmgOnly, '2031-03-01', '2031-03-10')
  check('damages permission only: damages shown, profit still hidden', [dm.can_damages, num(dm.current.damages), 'net_profit' in dm.current], [true, 80, false])
  const pf = await dp(prof, '2031-03-01', '2031-03-10')
  check('profit permission only: profit shown and equal to the report, damages still hidden', [pf.can_profit, num(pf.current.net_profit) === num(pl.net_profit), 'damages' in pf.current], [true, true, false])
  check('a user without dashboard permission is refused', await fails2(nobody, `SELECT public.dashboard_period('2031-03-01', '2031-03-10')`, [], 'permission'), true)
  check('signed-out visitors cannot call it', (await q(`SELECT has_function_privilege('anon', 'public.dashboard_period(date,date)', 'EXECUTE') a`))[0].a, false)

  // bad input
  const bad = (a, b, t) => fails2(sup, `SELECT public.dashboard_period($1::date, $2::date)`, [a, b], t)
  check('refused: end before start', await bad('2031-03-10', '2031-03-01', 'before'), true)
  check('refused: missing dates', await bad(null, '2031-03-01', 'both'), true)
  check('refused: longer than ten years', await bad('2010-01-01', '2031-03-01', '10 years'), true)

  // receipt paper setting
  const site = async (sql, params = []) => q(sql, params)
  check('receipt settings start as 80 mm, no logo, QR on', Object.values((await site(`SELECT receipt_paper, receipt_show_logo, receipt_show_qr FROM public.db_sitesettings ORDER BY id LIMIT 1`))[0]), ['80mm', 0, 1])
  for (const v of ['a4', '80mm', '58mm']) check(`paper "${v}" is accepted`, (await ctx.tryAs(sup, `UPDATE public.db_sitesettings SET receipt_paper = $1`, [v])).ok, true)
  for (const v of ['a3', '', '100mm']) check(`paper "${v}" is refused`, await fails2(sup, `UPDATE public.db_sitesettings SET receipt_paper = $1`, [v]), true)
  check('logo / QR flags only take 0 or 1', await fails2(sup, `UPDATE public.db_sitesettings SET receipt_show_logo = 2`, []), true)
  check('print data carries the new settings to the receipt', (await run(sup, `SELECT (public.get_print_doc('sale', $1) -> 'site' ->> 'receipt_paper') AS p`, [s1.id]))[0].p, '80mm')
}
