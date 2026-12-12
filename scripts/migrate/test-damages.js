// Damages: stock, loss value, permissions, Profit & Loss. Loaded by test-money.js (same transaction, rolled back at the end).
export default async function damages(ctx) {
  const { sup, run, tryAs, fails2, q, check, num, stock } = ctx

  const mk = async (name, keys) => {
    const email = `mt_${name}@test.invalid`
    const uid = (await q(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES (gen_random_uuid(), $1, now()) RETURNING id`, [email]))[0].id
    const role = (await q(`INSERT INTO public.db_roles (role_name, status) VALUES ($1, 1) RETURNING id`, [`mt_r_${name}`]))[0].id
    for (const k of keys) await q(`INSERT INTO public.db_permissions (role_id, permissions) VALUES ($1,$2)`, [role, k])
    await q(`INSERT INTO public.db_users (username, email, role_id, status, auth_user_id) VALUES ($1,$2,$3,1,$4)`, [`mt_${name}`, email, role, uid])
    return { name, uid, email }
  }
  const clerk = await mk('dmgclerk', ['damages_add', 'damages_view'])
  const editor = await mk('dmgeditor', ['damages_add', 'damages_edit', 'damages_view'])
  const remover = await mk('dmgremover', ['damages_delete', 'damages_view'])
  const viewer = await mk('dmgviewer', ['damages_view'])
  const nobody = await mk('dmgnobody', [])
  const save = (p, payload) => run(p, `SELECT public.save_damage($1::jsonb) AS r`, [JSON.stringify(payload)]).then((r) => r[0].r)
  const row = async (id) => (await q(`SELECT damage_code, qty::text q, unit_cost::text uc, loss_amount::text loss, reason, created_by, item_id FROM public.db_damages WHERE id=$1`, [id]))[0]
  const money = async (from, to) => (await run(sup, `SELECT public.report_profit_loss($1::date, $2::date) AS r`, [from, to]))[0].r

  const a = (await q(`INSERT INTO public.db_items (item_name, price, purchase_price, sales_price, final_price, tax_type, status) VALUES ('mt_dmg_a', 40, 40, 100, 100, 'Exclusive', 1) RETURNING id`))[0].id
  const b = (await q(`INSERT INTO public.db_items (item_name, price, purchase_price, sales_price, final_price, tax_type, status) VALUES ('mt_dmg_b', 10, 10, 30, 30, 'Exclusive', 1) RETURNING id`))[0].id
  for (const [i, n] of [[a, 50], [b, 20]]) { await q(`INSERT INTO public.db_stockentry (item_id, qty, entry_date, status) VALUES ($1, $2, current_date, 1)`, [i, n]); await q(`SELECT app_private.recompute_item_stock($1)`, [i]) }
  const today = (await q(`SELECT app_private.site_today()::text d`))[0].d
  const before = await money(today, today)

  // ---------------------------------------------------------------- logging
  const d1 = await save(clerk, { item_id: a, qty: 5, reason: 'Broken', note: 'dropped off the truck' })
  check('damage: stock goes down by the quantity (50 - 5)', await stock(a), 45)
  const r1 = await row(d1)
  check('damage: loss = quantity x purchase price (5 x 40 = 200)', [r1.q, r1.uc, r1.loss], ['5.00', '40.00', '200.00'])
  check('damage: has a code, a reason and who logged it', [/^DM\d{4}$/.test(r1.damage_code), r1.reason, r1.created_by], [true, 'Broken', 'mt_dmgclerk'])
  check('damage: decimal quantities are fine (2.5 x 10 = 25)', (await q(`SELECT (SELECT loss_amount::text FROM public.db_damages WHERE id = $1) l`, [await save(clerk, { item_id: b, qty: 2.5, reason: 'Spoiled' })]))[0].l, '25.00')
  check('damage: stock of the other item (20 - 2.5)', await stock(b), 17.5)

  // the cost is fixed when logged, so a later price change never rewrites it
  await q(`UPDATE public.db_items SET purchase_price = 60 WHERE id = $1`, [a])
  check('damage: later price change does not change the recorded loss', (await row(d1)).loss, '200.00')
  const d2 = await save(clerk, { item_id: a, qty: 1, reason: 'Water damage' })
  check('damage: a new entry uses the current price (1 x 60)', (await row(d2)).loss, '60.00')
  check('damage: stock now 44', await stock(a), 44)

  // ---------------------------------------------------------------- refused entries
  const bad = (p, payload, text) => fails2(p, `SELECT public.save_damage($1::jsonb)`, [JSON.stringify(payload)], text)
  check('refused: more than is in stock', await bad(clerk, { item_id: a, qty: 45, reason: 'Broken' }, 'in stock'), true)
  check('allowed: exactly what is in stock', (await tryAs(clerk, `SELECT public.save_damage($1::jsonb)`, [JSON.stringify({ item_id: a, qty: 44, reason: 'Broken' })])).ok, true)
  check('refused: zero quantity', await bad(clerk, { item_id: a, qty: 0, reason: 'Broken' }, 'more than zero'), true)
  check('refused: negative quantity', await bad(clerk, { item_id: a, qty: -3, reason: 'Broken' }, 'more than zero'), true)
  check('refused: no quantity', await bad(clerk, { item_id: a, reason: 'Broken' }, 'quantity'), true)
  check('refused: no item', await bad(clerk, { qty: 1, reason: 'Broken' }, 'item'), true)
  check('refused: no reason', await bad(clerk, { item_id: a, qty: 1, reason: '  ' }, 'reason'), true)
  check('refused: a date in the future', await bad(clerk, { item_id: a, qty: 1, reason: 'Broken', damage_date: '2999-01-01' }, 'future'), true)
  check('refused: an item that does not exist', await bad(clerk, { item_id: 99999999, qty: 1, reason: 'Broken' }, 'not found'), true)
  check('refused after all that: stock unchanged (44)', await stock(a), 44)

  // ---------------------------------------------------------------- who may do what
  check('no permission: cannot record a damage', await bad(nobody, { item_id: a, qty: 1, reason: 'Broken' }, 'permission'), true)
  check('viewer: cannot record a damage', await bad(viewer, { item_id: a, qty: 1, reason: 'Broken' }, 'permission'), true)
  check('clerk without edit rights: cannot edit', await bad(clerk, { id: d1, item_id: a, qty: 2, reason: 'Broken' }, 'permission'), true)
  check('viewer can read the list', (await run(viewer, `SELECT count(*)::int n FROM public.db_damages`))[0].n >= 3, true)
  check('someone with no damage permission sees an empty list', (await run(nobody, `SELECT count(*)::int n FROM public.db_damages`))[0].n, 0)
  for (const sql of [`INSERT INTO public.db_damages (damage_date, item_id, qty, reason) VALUES (current_date, ${a}, 1, 'x')`, `UPDATE public.db_damages SET qty = 1`, `DELETE FROM public.db_damages`]) {
    check(`direct table write is refused even for the editor: ${sql.split(' ')[0]}`, await fails2(editor, sql, []), true)
  }
  check('signed-out visitors cannot call it', (await (async () => { const r = await q(`SELECT has_function_privilege('anon', 'public.save_damage(jsonb)', 'EXECUTE') a, has_function_privilege('anon', 'public.delete_damage(integer)', 'EXECUTE') b, has_table_privilege('anon', 'public.db_damages', 'SELECT') c`); return [r[0].a, r[0].b, r[0].c] })()), [false, false, false])

  // ---------------------------------------------------------------- editing
  await run(editor, `SELECT public.save_damage($1::jsonb)`, [JSON.stringify({ id: d1, item_id: a, qty: 8, reason: 'Broken' })])
  check('edit: quantity 5 -> 8 (stock 44 - 3 = 41), cost stays 40', [await stock(a), (await row(d1)).loss, (await row(d1)).uc], [41, '320.00', '40.00'])
  check('edit: cannot raise it above what the stock allows (41 + 8 = 49 available)', [await bad(editor, { id: d1, item_id: a, qty: 50, reason: 'Broken' }, 'in stock'), (await tryAs(editor, `SELECT public.save_damage($1::jsonb)`, [JSON.stringify({ id: d1, item_id: a, qty: 49, reason: 'Broken' })])).ok], [true, true])
  await run(editor, `SELECT public.save_damage($1::jsonb)`, [JSON.stringify({ id: d1, item_id: b, qty: 4, reason: 'Expired' })])
  check('edit: moved to another item, both stocks correct (a back to 49, b 17.5 - 4)', [await stock(a), await stock(b)], [49, 13.5])
  check('edit: moved item takes the new item\'s current cost (4 x 10 = 40)', (await row(d1)).loss, '40.00')
  check('edit: a record that does not exist', await bad(editor, { id: 99999999, item_id: a, qty: 1, reason: 'Broken' }, 'not found'), true)

  // ---------------------------------------------------------------- Profit & Loss
  const after = await money(today, today)
  const dmgSum = num((await q(`SELECT coalesce(sum(loss_amount),0)::text s FROM public.db_damages WHERE damage_date = $1`, [today]))[0].s)
  check('P&L: damages line equals the sum of the losses for the day', num(after.damages) - num(before.damages), dmgSum)
  check('P&L: net profit is lower by exactly that amount', Math.round((num(before.net_profit) - num(after.net_profit)) * 100) / 100, dmgSum)
  check('P&L: a period with no damages shows zero', num((await money('2000-01-01', '2000-01-02')).damages), 0)

  // ---------------------------------------------------------------- totals for the page
  const sm = (await run(viewer, `SELECT public.damages_summary($1::date, $2::date, NULL, $3) AS r`, [today, today, a]))[0].r
  const smWant = (await q(`SELECT coalesce(sum(loss_amount),0)::text l, coalesce(sum(qty),0)::text n, count(*)::int e FROM public.db_damages WHERE damage_date = $1 AND item_id = $2`, [today, a]))[0]
  check('summary: loss, units and entries match the records', [num(sm.loss), num(sm.qty), sm.entries], [num(smWant.l), num(smWant.n), smWant.e])
  check('summary: a reason filter narrows it', num((await run(viewer, `SELECT public.damages_summary(NULL, NULL, 'Expired', NULL) AS r`))[0].r.entries), (await q(`SELECT count(*)::int n FROM public.db_damages WHERE reason = 'Expired'`))[0].n)
  check('summary: refused without a damage permission', await fails2(nobody, `SELECT public.damages_summary()`, [], 'permission'), true)

  // ---------------------------------------------------------------- deleting
  check('item with damages cannot be deleted', await fails2(sup, `DELETE FROM public.db_items WHERE id = $1`, [b], 'damage'), true)
  check('clerk cannot delete', await fails2(clerk, `SELECT public.delete_damage($1)`, [d2], 'permission'), true)
  const stockA = await stock(a)
  await run(remover, `SELECT public.delete_damage($1)`, [d2])
  check('delete: the quantity goes back into stock (+1)', await stock(a), stockA + 1)
  check('delete: the record is gone', (await q(`SELECT count(*)::int n FROM public.db_damages WHERE id = $1`, [d2]))[0].n, 0)
  check('delete: unknown record', await fails2(remover, `SELECT public.delete_damage(99999999)`, [], 'not found'), true)

  // ---------------------------------------------------------------- audit trail + stock formula stays whole
  check('audit trail records who logged a damage', (await q(`SELECT count(*)::int n FROM public.audit_log WHERE table_name = 'db_damages' AND action = 'created' AND username = 'mt_dmgclerk'`))[0].n >= 1, true)
  const full = (await q(`SELECT i.stock::text s, ((SELECT coalesce(sum(qty),0) FROM public.db_stockentry WHERE item_id=i.id) + (SELECT coalesce(sum(purchase_qty),0) FROM public.db_purchaseitems WHERE item_id=i.id AND purchase_status='Received') - (SELECT coalesce(sum(sales_qty),0) FROM public.db_salesitems WHERE item_id=i.id AND sales_status='Final') + (SELECT coalesce(sum(return_qty),0) FROM public.db_salesitemsreturn WHERE item_id=i.id) - (SELECT coalesce(sum(return_qty),0) FROM public.db_purchaseitemsreturn WHERE item_id=i.id) - (SELECT coalesce(sum(qty),0) FROM public.db_damages WHERE item_id=i.id))::text f FROM public.db_items i WHERE i.id = ANY($1)`, [[a, b]]))
  check('stock figure equals the formula for both items', full.every((r) => num(r.s) === num(r.f)), true)
}
