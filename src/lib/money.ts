// Mirrors the database's calculations so totals can be previewed while typing.
// The database recalculates everything when saving, so it is always the final authority.

// Exact decimal arithmetic. The database works in exact decimals (numeric) and rounds half away from zero;
// ordinary floating-point numbers differ from that on half-cent cases (0.285 is really 0.28499999...).
// Everything below is done with whole-number fractions, so the preview always equals what is saved.
const SCALE = 8
const TEN = 10n
class Q {
  readonly n: bigint
  readonly d: bigint
  constructor(n: bigint, d: bigint = 1n) { this.n = d < 0n ? -n : n; this.d = d < 0n ? -d : d }
  /** A number as typed (up to 8 decimals; tiny floating noise such as 0.30000000000000004 is dropped). */
  static of(x: number): Q {
    const s = (Number.isFinite(x) ? x : 0).toFixed(SCALE)
    const neg = s.startsWith('-')
    const [i, f] = s.replace('-', '').split('.')
    const v = BigInt(i + f)
    return new Q(neg ? -v : v, TEN ** BigInt(SCALE))
  }
  add(o: Q) { return new Q(this.n * o.d + o.n * this.d, this.d * o.d) }
  sub(o: Q) { return new Q(this.n * o.d - o.n * this.d, this.d * o.d) }
  mul(o: Q) { return new Q(this.n * o.n, this.d * o.d) }
  div(o: Q) { return new Q(this.n * o.d, this.d * o.n) }
  /** Rounded half away from zero to `dp` decimals, as a Q. */
  round(dp: number): Q {
    const f = TEN ** BigInt(dp)
    const scaled = this.n * f
    let q = scaled / this.d
    const r = scaled % this.d
    const twice = (r < 0n ? -r : r) * 2n
    if (twice >= this.d) q += scaled < 0n ? -1n : 1n
    return new Q(q, f)
  }
  num(): number { return Number(this.n) / Number(this.d) }
}
const q = Q.of
const HUNDRED = q(100)

/** Round to cents the way the database does. */
export const r2 = (n: number) => q(n).round(2).num()
export const toNum = (v: unknown) => (v === '' || v == null || Number.isNaN(Number(v)) ? 0 : Number(v))

export type TaxType = 'Inclusive' | 'Exclusive'
export type DiscType = 'Percentage' | 'Fixed'

export interface LineInput { qty: number; price: number; taxRate: number; taxType: TaxType; discType: DiscType; discInput: number }
export interface LineResult { discAmt: number; taxAmt: number; total: number }

/** amount = qty x price; discount = % of amount, or fixed PER UNIT x qty; tax on (amount - discount). */
export function calcLine(l: LineInput): LineResult {
  const amt = q(l.qty).mul(q(l.price))
  const disc = (l.discType === 'Percentage' ? amt.mul(q(l.discInput)).div(HUNDRED) : q(l.discInput).mul(q(l.qty))).round(2)
  const taxable = amt.sub(disc)
  const inclusive = l.taxType === 'Inclusive'
  const tax = (inclusive ? taxable.mul(q(l.taxRate)).div(HUNDRED.add(q(l.taxRate))) : taxable.mul(q(l.taxRate)).div(HUNDRED)).round(2)
  const total = (inclusive ? taxable : taxable.add(tax)).round(2)
  return { discAmt: disc.num(), taxAmt: tax.num(), total: total.num() }
}

export interface TotalsInput { subtotal: number; ocInput: number; ocRate: number; discInput: number; discType: 'in_fixed' | 'in_percentage'; round: boolean }
export interface TotalsResult { ocAmt: number; discAmt: number; grand: number; roundOff: number }

export function calcTotals(t: TotalsInput): TotalsResult {
  const oc = q(t.ocInput).add(q(t.ocInput).mul(q(t.ocRate)).div(HUNDRED)).round(2)
  const taxable = q(t.subtotal).add(oc)
  const disc = t.discInput > 0 ? (t.discType === 'in_percentage' ? taxable.mul(q(t.discInput)).div(HUNDRED) : q(t.discInput)).round(2) : q(0)
  const after = taxable.sub(disc)
  const grand = after.round(t.round ? 0 : 2)
  return { ocAmt: oc.num(), discAmt: disc.num(), grand: grand.num(), roundOff: grand.sub(after).round(2).num() }
}

export const fmtNum = (n: number | string | null | undefined) =>
  n == null || n === '' ? '—' : Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
