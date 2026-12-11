// Second half of the money tests: returns, purchases, purchase returns, pay-now, supplier statements, expenses.
// Loaded by test-money.js (same transaction, rolled back at the end).
export default async function more(ctx) {
  const { sup, item, item2, run, tryAs, fails2, q, check, num, stock, c } = ctx
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

  const mk = async (name, keys) => {
    const email = `mt_${name}@test.invalid`
    const uid = (await q(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id`, [email]))[0].id
    const role = (await q(`INSERT INTO public.db_roles (role_name, status) VALUES ($1, 1) RETURNING id`, [`mt_r_${name}`]))[0].id
    for (const k of keys) await q(`INSERT INTO public.db_permissions (role_id, permissions) VALUES ($1,$2)`, [role, k])
    await q(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`mt_${name}`, email, role, uid])
    return { name, uid, email }
  }
  const retClerk = await mk('retclerk', ['sales_return_add', 'sales_return_edit', 'sales_return_delete', 'sales_return_payment_add', 'sales_return_payment_delete'])
  const retClerk2 = await mk('retclerk2', ['sales_return_add', 'sales_return_edit', 'sales_return_delete', 'sales_return_payment_add'])
  const buyer = await mk('buyer', ['purchase_add', 'purchase_payment_add'])
  const buyer2 = await mk('buyer2', ['purchase_add', 'purchase_edit', 'purchase_delete', 'purchase_payment_add', 'purchase_payment_delete', 'purchase_return_add'])
  const nobody = await mk('nobody2', [])
  const call = (p, fn, payload) => run(p, `SELECT public.${fn}($1::jsonb) AS r`, [JSON.stringify(payload)]).then((r) => r[0].r)
  const money = (v) => num(v)

  // fixtures: a stocked item, a customer, a supplier
  const it = (await q(`INSERT INTO public.db_items (item_name, price, purchase_price, sales_price, final_price, tax_type, status) VALUES ('mt_item3', 40, 40, 100, 100, 'Exclusive', 1) RETURNING id`))[0].id
  await q(`INSERT INTO public.db_stockentry (item_id, qty, entry_date, status) VALUES ($1, 50, current_date, 1)`, [it])
  await q(`SELECT app_private.recompute_item_stock($1)`, [it])
  const cust = (await q(`INSERT INTO public.db_customers (customer_name, status) VALUES ('mt_c2', 1) RETURNING id`))[0].id
  const supp = (await q(`INSERT INTO public.db_suppliers (supplier_name, status) VALUES ('mt_s1', 1) RETURNING id`))[0].id
  const cdue = async (id = cust) => (await q(`SELECT sales_due::text d, sales_return_due::text r FROM public.db_customers WHERE id=$1`, [id]))[0]
  const sdue = async (id = supp) => (await q(`SELECT purchase_due::text d, purchase_return_due::text r FROM public.db_suppliers WHERE id=$1`, [id]))[0]

  // =============================================================== SALES RETURNS
  const s1 = await call(sup, 'save_sale', { mode: 'sale', customer_id: cust, items: [{ item_id: it, qty: 5, price: 100 }], payments: [{ amount: 500, payment_type: 'Cash' }] })
  check('setup: sale of 5 x 100 paid in full, stock 45', [s1.grand_total, await stock(it)], [500, 45])

  const rt = await call(retClerk, 'save_sales_return', { sales_id: s1.id, items: [{ item_id: it, qty: 2, price: 100 }], payments: [{ amount: 120, payment_type: 'Cash' }] })
  const rrow = async (id) => (await q(`SELECT return_code, grand_total::text gt, paid_amount::text paid, payment_status, customer_id, created_by FROM public.db_salesreturn WHERE id=$1`, [id]))[0]
  check('return: 2 x 100 = 200, refund 120 given, status Partial', [(await rrow(rt.id)).gt, (await rrow(rt.id)).paid, (await rrow(rt.id)).payment_status], ['200.00', '120.00', 'Partial'])
  check('return: belongs to the invoice\'s customer and has a code', [(await rrow(rt.id)).customer_id === cust, /^[A-Z]+\d{4}$/.test((await rrow(rt.id)).return_code)], [true, true])
  check('return: stock goes back up (45+2)', await stock(it), 47)
  check('return: customer is owed 80 back', (await cdue()).r, '80.00')
  check('return: invoice flagged as having returns', (await q(`SELECT return_bit FROM public.db_sales WHERE id=$1`, [s1.id]))[0].return_bit, 1)
  check('return: cannot exceed what was sold less earlier returns', await fails2(retClerk, `SELECT public.save_sales_return($1::jsonb)`, [JSON.stringify({ sales_id: s1.id, items: [{ item_id: it, qty: 4, price: 100 }] })], 'at most 3'), true)
  check('return: item that was not on the invoice is refused', await fails2(retClerk, `SELECT public.save_sales_return($1::jsonb)`, [JSON.stringify({ sales_id: s1.id, items: [{ item_id: ctx.item, qty: 1, price: 1 }] })], 'at most'), true)
  check('return: editing keeps its own quantity out of the limit', (await tryAs(retClerk, `SELECT public.save_sales_return($1::jsonb)`, [JSON.stringify({ id: rt.id, sales_id: s1.id, items: [{ item_id: it, qty: 5, price: 100 }] })])).ok, true)
  check('return: another clerk cannot edit it (own-only)', await fails2(retClerk2, `SELECT public.save_sales_return($1::jsonb)`, [JSON.stringify({ id: rt.id, sales_id: s1.id, items: [{ item_id: it, qty: 1, price: 100 }] })], 'your own'), true)
  check('sale with a return cannot be deleted', await fails2(sup, `SELECT public.delete_sales(ARRAY[$1]::integer[])`, [s1.id], 'returns'), true)
  check('refund above what is owed is refused', await fails2(sup, `SELECT public.add_sales_return_payment($1, 100, 'Cash')`, [rt.id], 'more than'), true)
  await run(sup, `SELECT public.add_sales_return_payment($1, 80, 'Cash')`, [rt.id])
  check('refund completed: Paid and nothing owed', [(await rrow(rt.id)).payment_status, (await cdue()).r], ['Paid', '0.00'])
  const rpay = (await q(`SELECT id FROM public.db_salespaymentsreturn WHERE return_id=$1 ORDER BY id DESC LIMIT 1`, [rt.id]))[0].id
  check('refund can be removed again', (await (async () => { await run(retClerk, `SELECT public.delete_sales_return_payment($1)`, [rpay]); return (await cdue()).r })()), '80.00')
  check('a user without return-delete rights cannot delete', await fails2(nobody, `SELECT public.delete_sales_returns(ARRAY[$1]::integer[])`, [rt.id], 'permission'), true)
  await run(retClerk, `SELECT public.delete_sales_returns(ARRAY[$1]::integer[])`, [rt.id])
  check('return deleted: stock back to 45, flag cleared, nothing owed', [await stock(it), (await q(`SELECT return_bit FROM public.db_sales WHERE id=$1`, [s1.id]))[0].return_bit, (await cdue()).r], [45, null, '0.00'])
  const loose = await call(retClerk, 'save_sales_return', { customer_id: cust, items: [{ item_id: it, qty: 1, price: 100 }] })
  check('a return with no invoice (walk-in) works', [(await rrow(loose.id)).gt, await stock(it)], ['100.00', 46])
  check('return needs a customer', await fails2(retClerk, `SELECT public.save_sales_return($1::jsonb)`, [JSON.stringify({ items: [{ item_id: it, qty: 1, price: 100 }] })], 'customer'), true)
  await run(sup, `SELECT public.delete_sales_returns(ARRAY[$1]::integer[])`, [loose.id])
  await run(sup, `SELECT public.delete_sales(ARRAY[$1]::integer[])`, [s1.id])

  // =============================================================== PURCHASES
  const p1 = await call(buyer, 'save_purchase', { supplier_id: supp, items: [{ item_id: it, qty: 10, price: 40 }], payments: [{ amount: 150, payment_type: 'Cash' }] })
  const prow = async (id) => (await q(`SELECT purchase_code, purchase_status, grand_total::text gt, paid_amount::text paid, payment_status, created_by FROM public.db_purchase WHERE id=$1`, [id]))[0]
  check('purchase: 10 x 40 = 400, 150 paid, Partial', [(await prow(p1.id)).gt, (await prow(p1.id)).paid, (await prow(p1.id)).payment_status], ['400.00', '150.00', 'Partial'])
  check('purchase: stock up by 10 and supplier is owed 250', [await stock(it), (await sdue()).d], [60, '250.00'])
  check('purchase: gets a code and the buyer\'s name', [/^[A-Z]+\d{4}$/.test((await prow(p1.id)).purchase_code), (await prow(p1.id)).created_by], [true, 'mt_buyer'])
  check('purchase prices do not change the item\'s own prices', (await q(`SELECT price::text p, purchase_price::text pp FROM public.db_items WHERE id=$1`, [it]))[0], { p: '40.00', pp: '40.00' })

  const p2 = await call(buyer, 'save_purchase', { supplier_id: supp, purchase_status: 'Pending', items: [{ item_id: it, qty: 100, price: 40 }] })
  check('pending purchase: stock and supplier due untouched', [await stock(it), (await sdue()).d], [60, '250.00'])
  await run(sup, `SELECT public.save_purchase($1::jsonb)`, [JSON.stringify({ id: p2.id, supplier_id: supp, purchase_status: 'Received', items: [{ item_id: it, qty: 5, price: 40 }] })])
  check('pending turned Received: stock and due now move', [await stock(it), (await sdue()).d], [65, '450.00'])
  check('purchase: payment above due refused, exact payment accepted', [await fails2(sup, `SELECT public.add_purchase_payment($1, 999, 'Cash')`, [p2.id], 'more than'), (await tryAs(sup, `SELECT public.add_purchase_payment($1, 200, 'Transfer')`, [p2.id])).ok], [true, true])
  check('buyer without edit rights cannot edit', await fails2(buyer, `SELECT public.save_purchase($1::jsonb)`, [JSON.stringify({ id: p1.id, supplier_id: supp, items: [{ item_id: it, qty: 1, price: 1 }] })], 'permission'), true)
  check('another buyer cannot edit a colleague\'s purchase', await fails2(buyer2, `SELECT public.save_purchase($1::jsonb)`, [JSON.stringify({ id: p1.id, supplier_id: supp, items: [{ item_id: it, qty: 1, price: 1 }] })], 'your own'), true)
  check('a user with no purchase rights is refused', await fails2(nobody, `SELECT public.save_purchase($1::jsonb)`, [JSON.stringify({ supplier_id: supp, items: [{ item_id: it, qty: 1, price: 1 }] })], 'permission'), true)
  check('purchase needs a supplier', await fails2(sup, `SELECT public.save_purchase($1::jsonb)`, [JSON.stringify({ items: [{ item_id: it, qty: 1, price: 1 }] })], 'supplier'), true)
  check('purchase status must be valid', await fails2(sup, `SELECT public.save_purchase($1::jsonb)`, [JSON.stringify({ supplier_id: supp, purchase_status: 'Maybe', items: [{ item_id: it, qty: 1, price: 1 }] })], 'status'), true)

  // purchase returns
  const pr = await call(buyer2, 'save_purchase_return', { purchase_id: p1.id, items: [{ item_id: it, qty: 4, price: 40 }], payments: [{ amount: 100, payment_type: 'Cash' }] })
  const prr = async (id) => (await q(`SELECT grand_total::text gt, paid_amount::text paid, payment_status, supplier_id FROM public.db_purchasereturn WHERE id=$1`, [id]))[0]
  check('purchase return: 4 x 40 = 160, 100 received back, Partial', [(await prr(pr.id)).gt, (await prr(pr.id)).paid, (await prr(pr.id)).payment_status], ['160.00', '100.00', 'Partial'])
  check('purchase return: stock down by 4, supplier owes us 60', [await stock(it), (await sdue()).r], [61, '60.00'])
  check('purchase return: flag on the purchase', (await q(`SELECT return_bit FROM public.db_purchase WHERE id=$1`, [p1.id]))[0].return_bit, 1)
  check('purchase return: cannot exceed what was bought', await fails2(sup, `SELECT public.save_purchase_return($1::jsonb)`, [JSON.stringify({ purchase_id: p1.id, items: [{ item_id: it, qty: 7, price: 40 }] })], 'at most 6'), true)
  check('purchase with returns cannot be deleted', await fails2(sup, `SELECT public.delete_purchases(ARRAY[$1]::integer[])`, [p1.id], 'returns'), true)
  await run(sup, `SELECT public.add_purchase_return_payment($1, 60, 'Cash')`, [pr.id])
  check('purchase return settled', [(await prr(pr.id)).payment_status, (await sdue()).r], ['Paid', '0.00'])
  await run(sup, `SELECT public.delete_purchase_returns(ARRAY[$1]::integer[])`, [pr.id])
  check('purchase return deleted: stock back, flag cleared', [await stock(it), (await q(`SELECT return_bit FROM public.db_purchase WHERE id=$1`, [p1.id]))[0].return_bit], [65, null])
  await run(sup, `SELECT public.delete_purchases(ARRAY[$1,$2]::integer[])`, [p1.id, p2.id])
  check('purchases deleted: stock and supplier due back to start', [await stock(it), (await sdue()).d], [50, '0.00'])

  // =============================================================== PAY NOW (customer / supplier level)
  const cOB = (await q(`INSERT INTO public.db_customers (customer_name, opening_balance, status) VALUES ('mt_ob', 1000, 1) RETURNING id`))[0].id
  const a = await call(sup, 'save_sale', { mode: 'sale', customer_id: cOB, sales_date: '2026-01-01', items: [{ item_id: it, qty: 2, price: 100 }] })
  const b = await call(sup, 'save_sale', { mode: 'sale', customer_id: cOB, sales_date: '2026-02-01', items: [{ item_id: it, qty: 3, price: 100 }] })
  check('pay-now: customer owes invoices 500 (opening balance 1000 is separate)', (await cdue(cOB)).d, '500.00')
  check('pay-now: more than the total owed (1000 + 500) is refused', await fails2(sup, `SELECT public.add_customer_payment($1, 1600, 'Cash')`, [cOB], 'more than the total'), true)
  check('pay-now: needs the payment permission', await fails2(retClerk, `SELECT public.add_customer_payment($1, 10, 'Cash')`, [cOB], 'permission'), true)
  await run(sup, `SELECT public.add_customer_payment($1, 1100, 'Cash', 'part payment')`, [cOB])
  const pa = (await q(`SELECT payment_status, paid_amount::text p FROM public.db_sales WHERE id=$1`, [a.id]))[0]
  const pb = (await q(`SELECT payment_status, paid_amount::text p FROM public.db_sales WHERE id=$1`, [b.id]))[0]
  check('pay-now: opening balance cleared FIRST (1000), then the oldest invoice (100 of 200)', [Number((await q(`SELECT sum(payment)::int s FROM public.db_cobpayments WHERE customer_id=$1`, [cOB]))[0].s), pa.p, pb.p], [1000, '100.00', '0.00'])
  check('pay-now: invoice statuses follow', [pa.payment_status, pb.payment_status], ['Partial', 'Unpaid'])
  check('pay-now: customer due now 400', (await cdue(cOB)).d, '400.00')
  await run(sup, `SELECT public.add_customer_payment($1, 400, 'Transfer')`, [cOB])
  check('pay-now: everything settled', [(await cdue(cOB)).d, (await q(`SELECT count(*)::int n FROM public.db_sales WHERE customer_id=$1 AND payment_status='Paid'`, [cOB]))[0].n], ['0.00', 2])
  const cobId = (await q(`SELECT id FROM public.db_cobpayments WHERE customer_id=$1 LIMIT 1`, [cOB]))[0].id
  await run(sup, `SELECT public.delete_opening_balance_payment('customer', $1)`, [cobId])
  check('an opening-balance payment can be removed', Number((await q(`SELECT count(*)::int n FROM public.db_cobpayments WHERE id=$1`, [cobId]))[0].n), 0)

  const sOB = (await q(`INSERT INTO public.db_suppliers (supplier_name, opening_balance, status) VALUES ('mt_sob', 300, 1) RETURNING id`))[0].id
  const pa1 = await call(sup, 'save_purchase', { supplier_id: sOB, purchase_date: '2026-01-01', items: [{ item_id: it, qty: 1, price: 100 }] })
  await call(sup, 'save_purchase', { supplier_id: sOB, purchase_date: '2026-02-01', items: [{ item_id: it, qty: 2, price: 100 }] })
  await run(sup, `SELECT public.add_supplier_payment($1, 350, 'Cash')`, [sOB])
  check('supplier pay-now: opening balance (300) first, then the oldest purchase (50)', [Number((await q(`SELECT sum(payment)::int s FROM public.db_sobpayments WHERE supplier_id=$1`, [sOB]))[0].s), (await q(`SELECT paid_amount::text p FROM public.db_purchase WHERE id=$1`, [pa1.id]))[0].p, (await sdue(sOB)).d], [300, '50.00', '250.00'])
  check('supplier pay-now: above the total owed refused', await fails2(sup, `SELECT public.add_supplier_payment($1, 9999, 'Cash')`, [sOB], 'more than the total'), true)

  // refunds spread over open returns, oldest first
  const cR = (await q(`INSERT INTO public.db_customers (customer_name, status) VALUES ('mt_rr', 1) RETURNING id`))[0].id
  const r1 = await call(sup, 'save_sales_return', { customer_id: cR, return_date: '2026-01-01', items: [{ item_id: it, qty: 1, price: 100 }] })
  const r2 = await call(sup, 'save_sales_return', { customer_id: cR, return_date: '2026-02-01', items: [{ item_id: it, qty: 1, price: 50 }] })
  await run(sup, `SELECT public.add_customer_return_payment($1, 120, 'Cash')`, [cR])
  check('refund pay-now: oldest return (100) first, then 20 on the next', [(await rrow(r1.id)).paid, (await rrow(r2.id)).paid, (await cdue(cR)).r], ['100.00', '20.00', '30.00'])
  check('refund pay-now: more than owed refused', await fails2(sup, `SELECT public.add_customer_return_payment($1, 31, 'Cash')`, [cR], 'more than'), true)

  // =============================================================== supplier statement parity with the original rows
  const snap = async () => JSON.stringify(await q(`SELECT supplier_id, payment_type, payment_date::text d, created_time::text t, payment::text p FROM public.db_supplier_payments ORDER BY 1,2,3,4,5`))
  // (compare only the original suppliers 1 and 2; the test suppliers have rows of their own)
  const snapOrig = async () => JSON.stringify(await q(`SELECT supplier_id, payment_type, payment_date::text d, created_time::text t, payment::text p FROM public.db_supplier_payments WHERE supplier_id IN (SELECT id FROM public.db_suppliers WHERE supplier_name NOT LIKE 'mt\\_%') ORDER BY 1,2,3,4,5`))
  void snap
  const before = await snapOrig()
  await c.query(`SELECT app_private.rebuild_supplier_payments(id) FROM public.db_suppliers WHERE supplier_name NOT LIKE 'mt\\_%'`)
  check('parity: rebuilding supplier statements reproduces the original rows', (await snapOrig()) === before, true)
  // and the original suppliers' dues recompute to the stored figures
  const dueBefore = JSON.stringify(await q(`SELECT id, purchase_due::text d FROM public.db_suppliers WHERE supplier_name NOT LIKE 'mt\\_%' ORDER BY id`))
  await c.query(`SELECT app_private.recompute_supplier(id) FROM public.db_suppliers WHERE supplier_name NOT LIKE 'mt\\_%'`)
  check('parity: original suppliers\' dues recompute to the stored figures', JSON.stringify(await q(`SELECT id, purchase_due::text d FROM public.db_suppliers WHERE supplier_name NOT LIKE 'mt\\_%' ORDER BY id`)), dueBefore)
  const custBefore = JSON.stringify(await q(`SELECT id, sales_due::text d FROM public.db_customers WHERE customer_name NOT LIKE 'mt\\_%' ORDER BY id`))
  await c.query(`SELECT app_private.recompute_customer(id) FROM public.db_customers WHERE customer_name NOT LIKE 'mt\\_%'`)
  check('parity: original customers\' dues recompute to the stored figures', JSON.stringify(await q(`SELECT id, sales_due::text d FROM public.db_customers WHERE customer_name NOT LIKE 'mt\\_%' ORDER BY id`)), custBefore)
  const rtBefore = JSON.stringify(await q(`SELECT id, paid_amount::text p, payment_status s FROM public.db_salesreturn WHERE customer_id NOT IN (SELECT id FROM public.db_customers WHERE customer_name LIKE 'mt\\_%') ORDER BY id`))
  await c.query(`SELECT app_private.recompute_sales_return(id) FROM public.db_salesreturn WHERE customer_id NOT IN (SELECT id FROM public.db_customers WHERE customer_name LIKE 'mt\\_%')`)
  check('parity: original sales returns recompute to their stored paid amounts and statuses', JSON.stringify(await q(`SELECT id, paid_amount::text p, payment_status s FROM public.db_salesreturn WHERE customer_id NOT IN (SELECT id FROM public.db_customers WHERE customer_name LIKE 'mt\\_%') ORDER BY id`)), rtBefore)
  const salesBefore = JSON.stringify(await q(`SELECT id, paid_amount::text p, payment_status s FROM public.db_sales WHERE customer_id NOT IN (SELECT id FROM public.db_customers WHERE customer_name LIKE 'mt\\_%') ORDER BY id`))
  await c.query(`SELECT app_private.recompute_sale(id) FROM public.db_sales WHERE customer_id NOT IN (SELECT id FROM public.db_customers WHERE customer_name LIKE 'mt\\_%')`)
  check('parity: all 1,205 original sales recompute to their stored paid amounts and statuses', JSON.stringify(await q(`SELECT id, paid_amount::text p, payment_status s FROM public.db_sales WHERE customer_id NOT IN (SELECT id FROM public.db_customers WHERE customer_name LIKE 'mt\\_%') ORDER BY id`)), salesBefore)
  const purBefore = JSON.stringify(await q(`SELECT id, paid_amount::text p, payment_status s FROM public.db_purchase WHERE supplier_id NOT IN (SELECT id FROM public.db_suppliers WHERE supplier_name LIKE 'mt\\_%') ORDER BY id`))
  await c.query(`SELECT app_private.recompute_purchase(id) FROM public.db_purchase WHERE supplier_id NOT IN (SELECT id FROM public.db_suppliers WHERE supplier_name LIKE 'mt\\_%')`)
  check('parity: all 63 original purchases recompute to their stored paid amounts and statuses', JSON.stringify(await q(`SELECT id, paid_amount::text p, payment_status s FROM public.db_purchase WHERE supplier_id NOT IN (SELECT id FROM public.db_suppliers WHERE supplier_name LIKE 'mt\\_%') ORDER BY id`)), purBefore)

  // =============================================================== expenses
  const cat = (await q(`INSERT INTO public.db_expense_category (category_name) VALUES ('mt_cat') RETURNING id`))[0].id
  const ex = (await run(sup, `INSERT INTO public.db_expense (category_id, expense_amt, expense_for) VALUES ($1, 250, 'fuel') RETURNING expense_code, created_by, created_date::text d, status`, [cat]))[0]
  check('expense: gets a code, the user and today\'s date', [/^[A-Z]+\d{4}$/.test(ex.expense_code), ex.created_by, ex.status, ex.d.length], [true, 'mt_super', 1, 10])
  check('expense: a negative amount is refused', (await tryAs(sup, `INSERT INTO public.db_expense (category_id, expense_amt) VALUES ($1, -5)`, [cat])).ok, false)
  check('expense: a user without the add key cannot add', (await tryAs(retClerk, `INSERT INTO public.db_expense (category_id, expense_amt) VALUES ($1, 5)`, [cat])).ok, false)

  // =============================================================== nothing can be written to the money tables directly
  for (const t of ['db_salesreturn', 'db_purchase', 'db_purchasereturn', 'db_purchasepayments', 'db_salespaymentsreturn', 'db_supplier_payments', 'db_cobpayments'])
    check(`direct insert into ${t} is blocked`, (await tryAs(sup, `INSERT INTO public.${t} DEFAULT VALUES`)).ok, false)
  check('anonymous visitor cannot use any money function', (await (async () => { await c.query('SET LOCAL ROLE anon'); const r = await c.query('SAVEPOINT z').then(() => c.query(`SELECT public.save_purchase('{}'::jsonb)`)).then(() => true).catch(() => false); await c.query('ROLLBACK TO z').catch(() => {}); await c.query('RESET ROLE'); return r })()), false)
  void same; void money; void item2
}
