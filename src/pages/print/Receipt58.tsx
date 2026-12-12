import { fmtNum, toNum } from '../../lib/money'
import { QrCode } from './codes'
import { imageUrl, showDate, showTime, type PrintDoc } from './printData'

const num = (n: unknown) => fmtNum(toNum(n))

/** The 58 mm thermal receipt (about 48 mm printable, roughly 32 characters a line). Same content as the 80 mm one,
 *  with each item on two lines (name, then quantity x price and the line total) because five columns cannot fit. */
export default function Receipt58({ d }: { d: PrintDoc }) {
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
  const logo = d.site.receipt_show_logo === 1 ? imageUrl(c.company_logo, '/logo.webp') : ''
  return (
    <div className="mx-auto w-[48mm] text-[10px] leading-snug text-black">
      <div className="text-center">
        {logo && <img src={logo} alt="" className="mx-auto mb-1 max-h-12 w-auto object-contain grayscale" />}
        <div className="text-[12px] font-bold uppercase">{c.company_name}</div>
        {where && <div>{where}</div>}
        {c.email?.trim() && <div>{c.email}</div>}
        {c.gst_no?.trim() && <div>GST: {c.gst_no}</div>}
        {c.vat_no?.trim() && <div>VAT: {c.vat_no}</div>}
        {(c.mobile || c.phone) && <div>Tel: {[c.mobile, c.phone].filter(Boolean).join(', ')}</div>}
      </div>
      <div className="my-1 text-center font-bold">--- {d.isQuotation ? 'Quotation' : 'Invoice'} ---</div>

      <Row label="Invoice" value={<b>#{code}</b>} />
      <Row label="Name" value={d.party.customer_name} />
      {d.party.mobile && <Row label="Mobile" value={d.party.mobile} />}
      <Row label="Seller" value={String(h.created_by ?? '').replace(/^./, (x: string) => x.toUpperCase())} />
      <Row label="Date" value={showDate(h.sales_date, d.site.date_format)} />
      <Row label="Time" value={showTime(h.created_time, d.site.time_format)} />

      <div className="mt-1 border-y border-dashed border-black py-0.5 text-center text-[9px] font-semibold">Item · Qty × Price · Total</div>
      <div className="border-b border-dashed border-black">
        {d.lines.map((l, i) => (
          <div key={i} className="py-0.5">
            <div className="break-words font-medium">{i + 1}. {l.name}</div>
            <div className="flex justify-between gap-2 pl-3"><span>{l.qty} × {num(l.price)}</span><span className="font-medium">{num(l.total)}</span></div>
            {l.discAmt !== 0 && <div className="flex justify-between gap-2 pl-3 text-[9px]"><span>Discount</span><span>-{num(l.discAmt)}</span></div>}
          </div>
        ))}
      </div>

      <div className="mt-0.5">
        <Tot label={noTax ? 'Subtotal' : 'Before tax'} value={num(lineTotal - taxTotal)} />
        {!noTax && <Tot label="Tax" value={num(taxTotal)} />}
        {toNum(h.other_charges_amt) !== 0 && <Tot label="Other charges" value={num(h.other_charges_amt)} />}
        {toNum(h.tot_discount_to_all_amt) !== 0 && <Tot label={`Discount${h.discount_to_all_type === 'in_percentage' ? ` ${h.discount_to_all_input}%` : ''}`} value={num(h.tot_discount_to_all_amt)} />}
        <Tot label="TOTAL" value={num(h.grand_total)} bold big />
        <Tot label="Total discount" value={num(discTotal)} />
        {showChange ? <>
          <Tot label="Paid" value={num(paid + d.changeReturn)} />
          <Tot label="Change" value={num(d.changeReturn)} />
        </> : <Tot label="Paid" value={num(paid)} />}
        <Tot label="Previous due" value={num(d.previousDue)} />
        <Tot label="Customer due" value={num(d.customerDue)} bold />
      </div>

      {d.site.sales_invoice_footer_text && <div className="mt-1.5 break-words text-center font-bold">{d.site.sales_invoice_footer_text}</div>}
      {d.site.receipt_show_qr !== 0 && <div className="mt-2 text-center"><QrCode text={code} size={72} className="mx-auto" /></div>}
    </div>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex justify-between gap-2"><span className="shrink-0">{label}</span><span className="min-w-0 break-words text-right">{value}</span></div>
}
function Tot({ label, value, bold, big }: { label: string; value: string; bold?: boolean; big?: boolean }) {
  return <div className={`flex justify-between gap-2 ${bold ? 'font-bold' : ''} ${big ? 'text-[12px]' : ''}`}><span>{label}</span><span>{value}</span></div>
}
