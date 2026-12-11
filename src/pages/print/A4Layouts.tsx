import type { ReactNode } from 'react'
import { fmtNum, toNum } from '../../lib/money'
import { amountInWords } from './numberWords'
import { imageUrl, showDate, showTime, type PrintDoc } from './printData'

// The three A4 layouts of the original system (Default, Format 2, Format 3), plus the same pages for returns and purchases.
// Money figures are shown exactly as stored; nothing is recalculated here.

const num = (n: unknown) => fmtNum(toNum(n))
const nl = (t: unknown): ReactNode => String(t ?? '').split('\n').map((s, i) => <span key={i}>{i > 0 && <br />}{s}</span>)

function docTitle(d: PrintDoc): string {
  if (d.kind.id === 'sale') return d.isQuotation ? 'Quotation' : 'Invoice'
  return d.kind.id === 'sales_return' ? 'Sales Return' : d.kind.id === 'purchase' ? 'Purchase Invoice' : 'Purchase Return'
}
const taxOff = (d: PrintDoc) => d.site.disable_tax === 1
const words = (d: PrintDoc) => amountInWords(d.h.grand_total, d.site.number_to_words === 'Indian')
const dateOf = (d: PrintDoc) => showDate(d.h[d.kind.dateCol], d.site.date_format)
const timeOf = (d: PrintDoc) => showTime(d.h.created_time, d.site.time_format)
const code = (d: PrintDoc) => String(d.h[d.kind.codeCol] ?? '')
const paid = (d: PrintDoc) => toNum(d.h.paid_amount)
const due = (d: PrintDoc) => Math.max(0, toNum(d.h.grand_total) - paid(d))
const discLabel = (d: PrintDoc) => `${d.h.discount_to_all_input ?? 0} ${d.h.discount_to_all_type === 'in_percentage' ? '%' : 'Fixed'}`
const sums = (d: PrintDoc) => d.lines.reduce((s, l) => ({ qty: s.qty + l.qty, tax: s.tax + l.taxAmt, disc: s.disc + l.discAmt, unit: s.unit + l.unitCost, total: s.total + l.total }), { qty: 0, tax: 0, disc: 0, unit: 0, total: 0 })

function CompanyBlock({ d, small }: { d: PrintDoc; small?: boolean }) {
  const c = d.company
  return (
    <div className={small ? 'text-[10px] leading-snug' : 'leading-snug'}>
      {!small && <b className="text-[1.05em]">{c.company_name}</b>}
      {small && <div className="mb-0.5 text-[1.3em] font-bold">{c.company_name}</div>}
      {c.address && <div>Address: {c.address}</div>}
      {[c.city, c.state, c.country].filter(Boolean).length > 0 && <div>{[c.city, c.state, c.country].filter(Boolean).join(', ')}</div>}
      {(c.mobile || c.phone) && <div>Mobile: {[c.mobile, c.phone].filter(Boolean).join(', ')}</div>}
      {c.email && <div>Email: {c.email}</div>}
      {c.gst_no && <div>GST number: {c.gst_no}</div>}
      {c.vat_no && <div>VAT number: {c.vat_no}</div>}
    </div>
  )
}

function PartyBlock({ d, title }: { d: PrintDoc; title: string }) {
  const p = d.party
  const where = [p.address, p.countryName, p.stateName, p.city].filter(Boolean).join(', ') + (p.postcode ? `-${p.postcode}` : '')
  return (
    <div className="leading-snug">
      <b>{title}</b>
      <div>Name: {p[d.kind.party.nameCol]}</div>
      {p.mobile && <div>Mobile: {p.mobile}</div>}
      {where.trim() && <div>{where}</div>}
      {p.email && <div>Email: {p.email}</div>}
      {p.gstin && <div>GST number: {p.gstin}</div>}
      {p.tax_number && <div>Tax number: {p.tax_number}</div>}
    </div>
  )
}

function Signatures({ d, cols }: { d: PrintDoc; cols: number }) {
  const sig = d.company.show_signature === 1 ? imageUrl(d.company.signature, '') : ''
  return (
    <>
      <td colSpan={Math.ceil(cols / 2)} className="h-24 border border-black p-2 align-top"><b>Customer signature</b></td>
      <td colSpan={Math.floor(cols / 2)} className="border border-black p-2 align-top"><b>Authorised signature</b>{sig && <img src={sig} alt="" className="mt-1 max-h-14 object-contain" />}</td>
    </>
  )
}

const T = 'border border-black px-2 py-1 align-top'

/* ---------------------------------------------------------------- Format 1: Default */
export function A4Default({ d }: { d: PrintDoc }) {
  const s = sums(d)
  const noTax = taxOff(d)
  const cols = noTax ? 7 : 10
  const h = d.h
  return (
    <table className="w-full border-collapse border border-black text-[11px]">
      <thead>
        <tr>
          <th colSpan={cols - 4} rowSpan={2} className={`${T} text-left font-normal`}><CompanyBlock d={d} /></th>
          <th colSpan={4} className={`${T} text-center text-base`}>{docTitle(d)}</th>
        </tr>
        <tr>
          <th colSpan={2} className={`${T} text-left font-normal`}>
            {d.kind.id === 'sale' ? 'Invoice no' : 'Number'}: <b>{code(d)}</b><br />
            Reference no: {h.reference_no ?? ''}<br />
            Payment status: {h.payment_status ?? 'Unpaid'}
            {d.linkedCode && <><br />{d.kind.linked?.label}: {d.linkedCode}</>}
          </th>
          <th colSpan={2} className={`${T} text-left font-normal`}>Date: {dateOf(d)} {timeOf(d)}</th>
        </tr>
        <tr>
          <td colSpan={Math.ceil(cols / 2)} className={T}><PartyBlock d={d} title={d.kind.party.noun === 'Customer' ? 'Customer address' : 'Supplier address'} /></td>
          <td colSpan={Math.floor(cols / 2)} className={T}><PartyBlock d={d} title={d.kind.party.noun === 'Customer' ? 'Shipping address' : 'Delivery address'} /></td>
        </tr>
        <tr className="bg-slate-100">
          <th className={`${T} text-left`}>#</th><th className={`${T} text-left`}>Item name</th><th className={`${T} text-right`}>{d.kind.priceLabel}</th><th className={`${T} text-right`}>Qty</th>
          {!noTax && <><th className={`${T} text-left`}>Tax</th><th className={`${T} text-right`}>Tax amount</th></>}
          <th className={`${T} text-right`}>Discount</th><th className={`${T} text-right`}>Discount amt</th>
          {!noTax && <th className={`${T} text-right`}>Unit cost</th>}<th className={`${T} text-right`}>Total</th>
        </tr>
      </thead>
      <tbody>
        {d.lines.map((l, i) => (
          <tr key={i}>
            <td className={T}>{i + 1}</td>
            <td className={T}>{l.name}{l.description && <div className="text-[9px] italic text-slate-500">{l.description}</div>}</td>
            <td className={`${T} text-right`}>{num(l.price)}</td>
            <td className={`${T} text-right`}>{l.qty}</td>
            {!noTax && <><td className={T}>{l.taxRate}%<br />{l.taxName}</td><td className={`${T} text-right`}>{num(l.taxAmt)}</td></>}
            <td className={`${T} text-right`}>{l.discInput ? `${l.discInput}${/^Percent/i.test(l.discType) ? '%' : ''}` : '0'}</td>
            <td className={`${T} text-right`}>{l.discAmt ? num(l.discAmt) : '0'}</td>
            {!noTax && <td className={`${T} text-right`}>{num(l.unitCost)}</td>}
            <td className={`${T} text-right`}>{num(l.total)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="font-bold">
          <td colSpan={3} className={`${T} text-center`}>Total</td><td className={`${T} text-right`}>{s.qty}</td>
          {!noTax && <><td className={T}>-</td><td className={`${T} text-right`}>{num(s.tax)}</td></>}
          <td className={T}>-</td><td className={`${T} text-right`}>{num(s.disc)}</td>
          {!noTax && <td className={`${T} text-right`}>{num(s.unit)}</td>}<td className={`${T} text-right`}>{num(s.total)}</td>
        </tr>
        <Row cols={cols} label="Subtotal" value={num(h.subtotal)} />
        <Row cols={cols} label="Other charges" value={num(h.other_charges_amt)} />
        <Row cols={cols} label={`Discount on all (${discLabel(d)})`} value={num(h.tot_discount_to_all_amt)} />
        {toNum(h.round_off) !== 0 && <Row cols={cols} label="Round off" value={num(h.round_off)} />}
        <Row cols={cols} label="Grand total" value={num(h.grand_total)} strong />
        <tr><td colSpan={cols} className={T}>Amount in words: <i className="font-bold">{words(d)}</i></td></tr>
        {d.company.sales_terms_and_conditions?.trim() && <tr><td colSpan={cols} className={T}><b>Terms and conditions</b><div className="text-[9px]">{nl(d.company.sales_terms_and_conditions)}</div></td></tr>}
        <tr><Signatures d={d} cols={cols} /></tr>
        {d.site.sales_invoice_footer_text && <tr><td colSpan={cols} className={`${T} text-center font-bold`}>{d.site.sales_invoice_footer_text}</td></tr>}
      </tfoot>
    </table>
  )
}

function Row({ cols, label, value, strong }: { cols: number; label: string; value: string; strong?: boolean }) {
  return (
    <tr className={strong ? 'font-bold' : ''}>
      <td colSpan={cols - 1} className={`${T} text-right`}><b>{label}</b></td>
      <td className={`${T} text-right`}><b>{value}</b></td>
    </tr>
  )
}

/* ---------------------------------------------------------------- Format 2 */
export function A4Format2({ d }: { d: PrintDoc }) {
  const noTax = taxOff(d)
  const h = d.h
  const logo = imageUrl(d.company.company_logo, '/logo.webp')
  const total = d.lines.reduce((s, l) => s + l.total, 0)
  const span = 8   // # + description (3 or 2) + HSN + qty + price + [tax] + discount + total = 9 columns either way
  return (
    <div className="text-[11px]">
      <div className="border border-black">
        <div className="p-2 text-center text-base font-bold uppercase">{docTitle(d)}</div>
        <div className="flex items-start justify-between gap-4 p-2"><CompanyBlock d={d} /><img src={logo} alt="" className="h-28 w-auto object-contain" /></div>
        <div className="grid grid-cols-2 gap-0 border-t border-black">
          <div className="border-r border-black p-2"><div className="text-center font-bold">Customer details</div><div>Name: {d.party[d.kind.party.nameCol]}</div>{d.party.mobile && <div>Mobile: {d.party.mobile}</div>}<div>{[d.party.address, d.party.countryName, d.party.stateName].filter(Boolean).join(', ')}{d.party.postcode ? `-${d.party.postcode}` : ''}</div>{d.party.email && <div>Email: {d.party.email}</div>}{d.party.gstin && <div>GST number: {d.party.gstin}</div>}{d.party.tax_number && <div>Tax number: {d.party.tax_number}</div>}</div>
          <div className="p-2">Invoice no: <b>{code(d)}</b><br />Reference no: {h.reference_no ?? ''}<br />Date: {dateOf(d)} {timeOf(d)}<br />Sales man: {h.created_by ? String(h.created_by).replace(/^./, (c: string) => c.toUpperCase()) : ''}<br />Payment status: {h.payment_status ?? 'Unpaid'}{d.linkedCode && <><br />{d.kind.linked?.label}: {d.linkedCode}</>}</div>
        </div>
      </div>
      <table className="w-full border-collapse border-x border-b border-black">
        <thead>
          <tr className="bg-slate-100">
            <th className={`${T} text-left`}>#</th><th className={`${T} text-left`} colSpan={noTax ? 3 : 2}>Description</th><th className={`${T} text-left`}>HSN</th><th className={`${T} text-right`}>Qty</th><th className={`${T} text-right`}>Unit price</th>
            {!noTax && <th className={`${T} text-right`}>Tax amt</th>}<th className={`${T} text-right`}>Discount</th><th className={`${T} text-right`}>Total</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={i}>
              <td className={T}>{i + 1}</td><td className={T} colSpan={noTax ? 3 : 2}>{l.name}{l.description && <div className="text-[9px] italic text-slate-500">{l.description}</div>}</td><td className={T}>{l.hsn}</td>
              <td className={`${T} text-right`}>{l.qty}</td><td className={`${T} text-right`}>{num(l.price)}</td>{!noTax && <td className={`${T} text-right`}>{num(l.taxAmt)}</td>}
              <td className={`${T} text-right`}>{l.discAmt ? num(l.discAmt) : '-'}</td><td className={`${T} text-right`}>{num(l.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <Row cols={span + 1} label="Total" value={num(total)} />
          <Row cols={span + 1} label="Other charges" value={num(h.other_charges_amt)} />
          <Row cols={span + 1} label={`Discount on all (${discLabel(d)})`} value={num(h.tot_discount_to_all_amt)} />
          <Row cols={span + 1} label="Round off" value={num(h.round_off)} />
          <tr>
            <td colSpan={span - 1} className={T}>Amount in words: <i className="font-bold">{words(d)}</i></td>
            <td colSpan={1} className={`${T} text-right`}><b>Grand total</b></td><td className={`${T} text-right`}><b>{num(h.grand_total)}</b></td>
          </tr>
          {d.company.sales_terms_and_conditions?.trim() && <tr><td colSpan={span + 1} className={T}><b>Terms and conditions</b><div className="text-[9px]">{nl(d.company.sales_terms_and_conditions)}</div></td></tr>}
          <tr>
            <td colSpan={Math.ceil((span + 1) / 2)} className="pt-24 align-bottom"><b>Customer signature</b></td>
            <td colSpan={Math.floor((span + 1) / 2)} className="pt-8 text-right align-bottom"><SigImage d={d} /><b>Authorised signature</b></td>
          </tr>
          {d.site.sales_invoice_footer_text && <tr><td colSpan={span + 1} className="border-t border-black p-1 text-center font-bold">{d.site.sales_invoice_footer_text}</td></tr>}
        </tfoot>
      </table>
    </div>
  )
}

function SigImage({ d }: { d: PrintDoc }) {
  const sig = d.company.show_signature === 1 ? imageUrl(d.company.signature, '') : ''
  return sig ? <img src={sig} alt="" className="mb-1 ml-auto max-h-14 object-contain" /> : null
}

/* ---------------------------------------------------------------- Format 3 */
export function A4Format3({ d }: { d: PrintDoc }) {
  const noTax = taxOff(d)
  const h = d.h
  const s = sums(d)
  const logo = imageUrl(d.company.company_logo, '/logo.webp')
  const upi = d.site.show_upi_code === 1 ? imageUrl(d.company.upi_code, '') : ''
  const B = 'border border-[#0070C0] px-1.5 py-1 align-top'
  const sales = d.kind.id === 'sale'
  const span = noTax ? 8 : 10
  return (
    <div className="text-[11px]">
      <div className="mb-1 text-center text-lg uppercase">{docTitle(d)}</div>
      <table className="w-full border-collapse border border-[#0070C0]">
        <thead>
          <tr>
            <td colSpan={span} className="p-0">
              <div className="grid grid-cols-[1fr_1fr_2fr]">
                <div className={B}><img src={logo} alt="" className="w-full object-contain" /></div>
                <div className={B}><CompanyBlock d={d} small /></div>
                <div className={`${B} p-0`}>
                  <div className="grid grid-cols-2">
                    <div className={B}>Invoice<br /><b className="text-[10px]">{code(d)}</b></div>
                    <div className={B}>Date<br /><b className="text-[10px]">{dateOf(d)}</b></div>
                  </div>
                  <div className={B}><b>Payment status: </b>{h.payment_status ?? 'Unpaid'}</div>
                  <div className={B}><b>Reference no: </b>{h.reference_no ?? ''}{d.linkedCode && <> · <b>{d.kind.linked?.label}: </b>{d.linkedCode}</>}</div>
                  {d.company.bank_details && <div className={B}><b>Bank details</b><div className="text-[10px]">{nl(d.company.bank_details)}</div></div>}
                </div>
              </div>
              <div className="grid grid-cols-2">
                <div className={B}><PartyBlock d={d} title={d.kind.party.noun === 'Customer' ? 'Customer address' : 'Supplier address'} /></div>
                <div className={B}><PartyBlock d={d} title={d.kind.party.noun === 'Customer' ? 'Shipping address' : 'Delivery address'} /></div>
              </div>
            </td>
          </tr>
          <tr className="bg-[#E8F3FD]">
            <th className={`${B} text-center`}>Sl no</th><th className={`${B} text-center`} colSpan={2}>Description of goods</th><th className={`${B} text-center`}>HSN/SAC</th><th className={`${B} text-center`}>Unit cost</th>
            <th className={`${B} text-center`}>Qty</th>{!noTax && <><th className={`${B} text-center`}>Tax</th><th className={`${B} text-center`}>Tax amt</th></>}<th className={`${B} text-center`}>Disc.</th><th className={`${B} text-center`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={i}>
              <td className={`${B} text-center`}>{i + 1}</td><td className={B} colSpan={2}>{l.name}{l.description && <div className="italic">[{l.description}]</div>}</td><td className={B}>{l.hsn}</td>
              <td className={`${B} text-right`}>{num(l.price)}</td><td className={`${B} text-center`}>{l.qty}</td>
              {!noTax && <><td className={`${B} text-right`}>{l.taxRate}%</td><td className={`${B} text-right`}>{num(l.taxAmt)}</td></>}
              <td className={`${B} text-right`}>{l.discAmt ? num(l.discAmt) : '0'}</td><td className={`${B} text-right`}>{num(l.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-bold">
            <td colSpan={5} className={`${B} text-center`}>Total</td><td className={`${B} text-center`}>{s.qty}</td>
            {!noTax && <><td className={B} /><td className={`${B} text-right`}>{num(s.tax)}</td></>}<td className={`${B} text-right`}>{num(s.disc)}</td><td className={`${B} text-right`}>{num(s.total)}</td>
          </tr>
          <B3Row span={span} B={B} label="Subtotal" value={num(s.total)} />
          <B3Row span={span} B={B} label="Other charges" value={num(h.other_charges_amt)} />
          <B3Row span={span} B={B} label={`Discount on all (${discLabel(d)})`} value={num(h.tot_discount_to_all_amt)} />
          <B3Row span={span} B={B} label="Grand total" value={num(h.grand_total)} />
          <B3Row span={span} B={B} label={sales ? 'Invoice paid' : d.kind.payLabel === 'Refund' ? 'Refunded' : 'Paid'} value={num(paid(d))} />
          <B3Row span={span} B={B} label={sales ? 'Invoice due' : 'Due'} value={num(due(d))} />
          {sales && <B3Row span={span} B={B} label="Previous due" value={num(d.previousDue)} />}
          {sales && <B3Row span={span} B={B} label="Customer total due" value={num(d.totalDue)} />}
          <tr><td colSpan={span} className={B}>Amount in words: <i className="font-bold">{words(d)}</i></td></tr>
          {(h[d.kind.noteCol] ?? '') !== '' && <tr><td colSpan={span} className={B}>Note: <i>{nl(h[d.kind.noteCol])}</i></td></tr>}
          <tr>
            <td colSpan={span} className="p-0">
              <div className="grid grid-cols-[1fr_auto]">
                <div className={B}><b>Terms and conditions</b><div className="text-[9px]">{nl(d.company.sales_terms_and_conditions)}</div></div>
                {(upi || d.company.upi_id) && <div className={`${B} text-center`}>{upi && <img src={upi} alt="" className="mx-auto h-20 w-20 object-contain" />}{d.company.upi_id && <div className="text-[9px]">{d.company.upi_id}</div>}</div>}
              </div>
              <div className="grid grid-cols-2">
                <div className={`${B} h-20`}><b>Customer signature</b></div>
                <div className={B}><b>Authorised signatory</b><SigImage d={d} /></div>
              </div>
            </td>
          </tr>
          {d.site.sales_invoice_footer_text && <tr><td colSpan={span} className={`${B} text-center text-[9px]`}>{d.site.sales_invoice_footer_text}</td></tr>}
        </tfoot>
      </table>
    </div>
  )
}

function B3Row({ span, B, label, value }: { span: number; B: string; label: string; value: string }) {
  return (
    <tr>
      <td colSpan={span - 1} className={`${B} text-right`}><b>{label}</b></td>
      <td className={`${B} text-right`}><b>{value}</b></td>
    </tr>
  )
}

