// The totals the browser shows while typing must equal what the database saves.
// Runs thousands of random lines and order totals through BOTH calculators and compares to the cent.
//   node --experimental-strip-types test-calc-parity.mjs
import { connectPg } from '../lib.js'
import { calcLine, calcTotals } from '../../src/lib/money.ts'

const c = await connectPg('local')
const taxes = (await c.query(`select id, tax from db_tax where status = 1`)).rows.map((r) => ({ id: r.id, rate: Number(r.tax) }))
const item = (await c.query(`select id from db_items limit 1`)).rows[0].id
await c.query('BEGIN')
await c.query(`UPDATE db_sitesettings SET disable_tax = NULL`)           // tax on, as in a normal shop
const rnd = (a, b) => a + Math.random() * (b - a)
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)]
const cents = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d
let bad = 0, total = 0
const examples = []

// ---- lines
for (let batch = 0; batch < 100; batch++) {
  const cases = Array.from({ length: 100 }, () => {
    const t = pick([{ id: null, rate: 0 }, ...taxes])
    return {
      qty: pick([1, 2, 3, 5, 10, 12, 24, 0.5, 1.5, 2.25, cents(rnd(0.01, 500)), Math.floor(rnd(1, 3000))]),
      price: cents(rnd(0, 250000)), taxId: t.id, rate: t.rate, taxType: pick(['Inclusive', 'Exclusive']),
      discType: pick(['Percentage', 'Fixed', 'Percentage']), discInput: pick([0, 0, 5, 10, 7.5, 12.5, cents(rnd(0, 30))]),
    }
  })
  for (const k of cases) if (k.discType === 'Fixed') k.discInput = Math.min(k.discInput, cents(k.price * 0.9))
  const items = cases.map((k) => ({ item_id: item, qty: k.qty, price: k.price, tax_id: k.taxId, tax_type: k.taxType, discount_type: k.discType, discount_input: k.discInput }))
  const db = (await c.query(`select * from app_private.calc_lines($1::jsonb)`, [JSON.stringify(items)])).rows
  cases.forEach((k, i) => {
    total++
    const js = calcLine({ qty: k.qty, price: k.price, taxRate: k.rate, taxType: k.taxType, discType: k.discType, discInput: k.discInput })
    const d = { disc: Number(db[i].disc_amt), tax: Number(db[i].tax_amt), total: Number(db[i].total_cost) }
    if (Math.abs(js.discAmt - d.disc) > 0.0001 || Math.abs(js.taxAmt - d.tax) > 0.0001 || Math.abs(js.total - d.total) > 0.0001) {
      bad++; if (examples.length < 6) examples.push({ case: k, js, db: d })
    }
  })
}
console.log(`lines:  ${total} cases, ${bad} differ`)

// ---- order totals (other charges + tax, discount, rounding on/off)
let tbad = 0, ttotal = 0
const texamples = []
for (const round of [false, true]) {
  await c.query(`UPDATE db_sitesettings SET round_off = $1`, [round ? 1 : 0])
  for (let i = 0; i < 1500; i++) {
    const t = pick([{ id: null, rate: 0 }, ...taxes])
    const k = { subtotal: cents(rnd(0, 5000000)), oc: pick([0, 0, 100, 250.5, cents(rnd(0, 20000))]), t, dtype: pick(['in_percentage', 'in_fixed']), din: pick([0, 0, 5, 10, 2.5, cents(rnd(0, 20))]) }
    if (k.dtype === 'in_fixed') k.din = cents(Math.min(k.din * 100, k.subtotal * 0.5))
    ttotal++
    const js = calcTotals({ subtotal: k.subtotal, ocInput: k.oc, ocRate: k.t.rate, discInput: k.din, discType: k.dtype, round })
    const db = (await c.query(`select * from app_private.calc_totals($1, $2, $3, $4, $5)`, [k.subtotal, k.oc, k.t.id, k.din, k.dtype])).rows[0]
    if (Math.abs(js.ocAmt - Number(db.other_charges_amt)) > 0.0001 || Math.abs(js.discAmt - Number(db.discount_amt)) > 0.0001 || Math.abs(js.grand - Number(db.grand_total)) > 0.0001 || Math.abs(js.roundOff - Number(db.round_off)) > 0.0001) {
      tbad++; if (texamples.length < 6) texamples.push({ case: { ...k, round }, js, db })
    }
  }
}
console.log(`totals: ${ttotal} cases, ${tbad} differ`)
await c.query('ROLLBACK'); await c.end()
if (bad || tbad) { console.log(JSON.stringify([...examples, ...texamples], null, 1).slice(0, 3000)); console.log('\nRESULT: THE BROWSER AND THE DATABASE DISAGREE'); process.exit(1) }
console.log('\nRESULT: THE BROWSER PREVIEW ALWAYS EQUALS WHAT THE DATABASE SAVES.')
