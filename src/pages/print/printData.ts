import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { toNum } from '../../lib/money'
import { DOCS, type DocId, type DocKind } from '../docs/docConfigs'

export interface PrintLine {
  name: string; hsn: string; description: string; qty: number; price: number
  taxRate: number; taxName: string; taxAmt: number; discInput: number; discType: string; discAmt: number; unitCost: number; total: number
}

export interface PrintDoc {
  kind: DocKind
  h: Row
  lines: PrintLine[]
  party: Row & { countryName: string; stateName: string }
  company: Row
  site: Row
  /** The invoice this return belongs to, if any. */
  linkedCode: string
  /** Money handed back as change when the sale was paid (sales only). */
  changeReturn: number
  /** What the customer owed before this invoice. */
  previousDue: number
  /** What the customer owes now (invoices only). */
  customerDue: number
  /** ...plus their opening balance. */
  totalDue: number
  isQuotation: boolean
}

const isUrl = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\//.test(v)
export const imageUrl = (v: unknown, fallback: string) => (isUrl(v) ? v : fallback)

/** Everything one printed document needs, in ONE trip, read with the signed-in person's own access. */
export async function loadPrintDoc(docId: DocId, id: number): Promise<PrintDoc> {
  const kind = DOCS[docId]
  const { data, error } = await supabase.rpc('get_print_doc', { p_kind: docId, p_id: id })
  if (error || !data) throw new Error(error?.message ?? 'That document was not found, or you may not open it.')
  const d = data as { header: Row; lines: Row[]; party: Row; company: Row; site: Row; change_return: number; linked_code: string }
  const h = d.header
  const p = d.party

  const lines: PrintLine[] = d.lines.map((l) => ({
    name: l.item_name ?? `#${l.item_id}`, hsn: l.hsn ?? '', description: l.description ?? '', qty: toNum(l.qty), price: toNum(l.price_per_unit),
    taxRate: toNum(l.tax_rate), taxName: l.tax_name ?? '', taxAmt: toNum(l.tax_amt), discInput: toNum(l.discount_input), discType: String(l.discount_type ?? ''), discAmt: toNum(l.discount_amt),
    unitCost: toNum(l.unit_total_cost), total: toNum(l.total_cost),
  }))

  const paidTotal = toNum(h.paid_amount)
  const customerDue = kind.id === 'sale' ? toNum(p.sales_due) : 0
  const previousDue = kind.id === 'sale' ? Math.max(0, customerDue - (toNum(h.grand_total) - paidTotal)) : 0
  return {
    kind, h, lines, company: d.company, site: d.site,
    party: { ...p, countryName: p.country_name ?? '', stateName: p.state_name ?? '' },
    linkedCode: d.linked_code ?? '',
    changeReturn: toNum(d.change_return),
    previousDue, customerDue, totalDue: customerDue + toNum(p.opening_balance),
    isQuotation: String(h[kind.statusCol ?? ''] ?? '').trim().toUpperCase() === 'QUOTATION',
  }
}

export function usePrintDoc(docId: DocId, id: number) {
  const [state, setState] = useState<{ doc: PrintDoc | null; error: string | null }>({ doc: null, error: null })
  useEffect(() => {
    let alive = true
    loadPrintDoc(docId, id).then(
      (doc) => alive && setState({ doc, error: null }),
      (e: Error) => alive && setState({ doc: null, error: e.message }),
    )
    return () => { alive = false }
  }, [docId, id])
  return state
}

// ---- dates and times, shown the way Site settings say ----
const pad = (n: number) => String(n).padStart(2, '0')

export function showDate(iso: unknown, format: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''))
  if (!m) return String(iso ?? '')
  const [, y, mo, d] = m
  return format === 'mm/dd/yyyy' ? `${mo}/${d}/${y}` : format === 'dd/mm/yyyy' ? `${d}/${mo}/${y}` : `${d}-${mo}-${y}`
}

/** "05:50:56 pm" or "17:50:56" -> "05:50 pm" (12 hours) or "17:50" (24 hours). */
export function showTime(text: unknown, hours: number | string | undefined): string {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(String(text ?? '').trim())
  if (!m) return String(text ?? '')
  let h = Number(m[1])
  const min = m[2]
  const ap = m[3]?.toLowerCase()
  if (ap === 'pm' && h < 12) h += 12
  if (ap === 'am' && h === 12) h = 0
  if (Number(hours) === 24) return `${pad(h)}:${min}`
  return `${pad(h % 12 === 0 ? 12 : h % 12)}:${min} ${h >= 12 ? 'pm' : 'am'}`
}
