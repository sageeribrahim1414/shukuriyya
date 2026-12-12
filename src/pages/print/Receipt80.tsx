import { fmtNum, toNum } from '../../lib/money'
import { QrCode } from './codes'
import { imageUrl, showDate, showTime, type PrintDoc } from './printData'

const num = (n: unknown) => fmtNum(toNum(n))

/** The 80 mm thermal receipt (about 72 mm printable, roughly 42-48 characters a line). Same content as the original POS receipt. */
export default function Receipt80({ d }: { d: PrintDoc }) {
  const c = d.company
  const h = d.h
  const noTax = d.site.disable_tax === 1
  const taxTotal = d.lines.reduce((s, l) => s + l.taxAmt, 0)
  const lineTotal = d.lines.reduce((s, l) => s + l.total, 0)
  const discTotal = d.lines.reduce((s, l) => s + l.discAmt, 0)
  const paid = toNum(h.paid_amount)
  const showChange = d.site.change_return === 1
  const code = String(h.sales_code ?? '')
  const where = [c.address, c.city, c.state].filter(Boolean).join(', ')
  const pad = 'px-0.5'
  const logo = d.site.receipt_show_logo === 1 ? imageUrl(c.company_logo, '/logo.webp') : ''
  return (
    <div className="mx-auto w-[72mm] text-[11px] leading-snug text-black">
      <div className="text-center">
        {logo && <img src={logo} alt="" className="mx-auto mb-1 max-h-14 w-auto object-contain grayscale" />}
        <div className="text-[14px] font-bold uppercase">{c.company_name}</div>
        {where && <div>{where}</div>}
        {c.country && <div>{c.country}</div>}
        {c.email?.trim() && <div>Email: {c.email}</div>}
        {c.gst_no?.trim() && <div>GST number: {c.gst_no}</div>}
        {c.vat_no?.trim() && <div>VAT number: {c.vat_no}</div>}
        {(c.mobile || c.phone) && <div>Phone: {[c.mobile, c.phone].filter(Boolean).join(', ')}</div>}
      </div>
      <div className="my-1 text-center font-bold">-------- {d.isQuotation ? 'Quotation' : 'Invoice'} --------</div>

      <table className="w-full">
        <tbody>
          <tr><td className="w-2/5">Invoice</td><td><b>#{code}</b></td></tr>
          <tr><td>Name</td><td>{d.party.customer_name}</td></tr>
          {d.party.mobile && <tr><td>Mobile</td><td>{d.party.mobile}</td></tr>}
          <tr><td>Seller</td><td>{String(h.created_by ?? '').replace(/^./, (x: string) => x.toUpperCase())}</td></tr>
          <tr><td colSpan={2} className="pt-0.5"><table className="w-full"><tbody><tr><td>Date: {showDate(h.sales_date, d.site.date_format)}</td><td className="text-right">Time: {showTime(h.created_time, d.site.time_format)}</td></tr></tbody></table></td></tr>
        </tbody>
      </table>

      <table className="mt-1 w-full border-collapse">
        <thead>
          <tr className="border-y border-dashed border-black text-[10px]">
            <th className={`${pad} text-left`}>#</th><th className={`${pad} text-left`}>Description</th><th className={`${pad} text-right`}>Price</th><th className={`${pad} text-center`}>Qty</th><th className={`${pad} text-right`}>Disc</th><th className={`${pad} text-right`}>Total</th>
          </tr>
        </thead>
        <tbody className="border-b border-dashed border-black">
          {d.lines.map((l, i) => (
            <tr key={i} className="align-top">
              <td className={pad}>{i + 1}</td><td className={pad}>{l.name}</td><td className={`${pad} text-right`}>{num(l.price)}</td><td className={`${pad} text-center`}>{l.qty}</td>
              <td className={`${pad} text-right`}>{num(l.discAmt)}</td><td className={`${pad} text-right`}>{num(l.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <Tot label={noTax ? 'Subtotal' : 'Before tax'} value={num(lineTotal - taxTotal)} />
          {!noTax && <Tot label="Tax amount" value={num(taxTotal)} />}
          <Tot label="Other charges" value={num(h.other_charges_amt)} />
          {toNum(h.tot_discount_to_all_amt) !== 0 && <Tot label={`Discount on all ${h.discount_to_all_type === 'in_percentage' ? `${h.discount_to_all_input}%` : ''}`} value={num(h.tot_discount_to_all_amt)} />}
          <Tot label="Total" value={num(h.grand_total)} bold />
          <Tot label="Total discount" value={num(discTotal)} bold />
          {showChange ? <>
            <Tot label="Paid amount" value={num(paid + d.changeReturn)} />
            <Tot label="Change return" value={num(d.changeReturn)} />
          </> : <Tot label="Paid amount" value={num(paid)} />}
          <Tot label="Previous due" value={num(d.previousDue)} />
          <Tot label="Customer due" value={num(d.customerDue)} />
          {d.site.sales_invoice_footer_text && <tr><td colSpan={6} className="pt-1 text-center font-bold">{d.site.sales_invoice_footer_text}</td></tr>}
          {d.site.receipt_show_qr !== 0 && <tr><td colSpan={6} className="pt-2 text-center"><QrCode text={code} size={84} className="mx-auto" /></td></tr>}
        </tfoot>
      </table>
    </div>
  )
}

function Tot({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <tr className={bold ? 'font-bold' : ''}>
      <td colSpan={5} className="px-0.5 text-right">{label}</td>
      <td className="px-0.5 text-right">{value}</td>
    </tr>
  )
}
