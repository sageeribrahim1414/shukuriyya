import { useEffect, useState, type FormEvent } from 'react'
import { Globe, Receipt, Save } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { useAuth } from '../../auth/useAuth'
import { useToast } from '../../components/toast'
import { Alert, Button, Card, Field, PageHeader, inputCls } from '../../components/ui'
import { FullScreenLoader } from '../../components/Brand'
import { clearCache } from '../../lib/cache'
import { LANDING_CACHE_KEY } from '../../landing/publicInfo'

interface S {
  site_name: string; currency_id: string; currency_placement: string; timezone: string; date_format: string; time_format: string
  number_to_words: string; sales_discount: string; sales_invoice_format_id: string; sales_invoice_footer_text: string
  round_off: boolean; disable_tax: boolean; change_return: boolean; show_upi_code: boolean; landing_enabled: boolean
  receipt_paper: string; receipt_show_logo: boolean; receipt_show_qr: boolean
}

const PAPERS = [
  { id: 'a4', title: 'A4 (full page)', text: '210 × 297 mm. A full invoice on a normal printer.' },
  { id: '80mm', title: '80 mm roll', text: 'The usual supermarket and counter printer. About 72 mm printable.' },
  { id: '58mm', title: '58 mm roll', text: 'Small portable and mobile terminals. About 48 mm printable.' },
]

function Check({ checked, onChange, disabled, label, hint }: { checked: boolean; onChange: (v: boolean) => void; disabled: boolean; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3.5 hover:bg-slate-50/60">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" />
      <span><span className="block text-sm font-medium text-slate-800">{label}</span><span className="block text-xs text-slate-500">{hint}</span></span>
    </label>
  )
}

export default function Site() {
  const { can, refreshProfile } = useAuth()
  const toast = useToast()
  const [loading, setLoading] = useState(true)
  const [s, setS] = useState<S | null>(null)
  const [currencies, setCurrencies] = useState<Row[]>([])
  const [zones, setZones] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mayEdit = can('site_edit')

  useEffect(() => {
    Promise.all([
      supabase.from('db_sitesettings').select('*').order('id').limit(1).maybeSingle(),
      supabase.from('db_currency').select('id, currency_name, currency_code, currency, status').order('currency_name').limit(500),
      supabase.from('db_timezone').select('timezone').order('timezone').limit(1000),
    ]).then(([a, b, c]) => {
      if (a.error || !a.data) { setError(a.error?.message ?? 'Site settings not found.'); setLoading(false); return }
      const d = a.data as Row
      setS({
        site_name: d.site_name ?? '', currency_id: d.currency_id != null ? String(d.currency_id) : '', currency_placement: d.currency_placement ?? 'Left',
        timezone: String(d.timezone ?? '').trim(), date_format: d.date_format ?? 'dd-mm-yyyy', time_format: String(d.time_format ?? '12'),
        number_to_words: d.number_to_words ?? 'Default', sales_discount: d.sales_discount != null ? String(d.sales_discount) : '',
        sales_invoice_format_id: String(d.sales_invoice_format_id ?? 1), sales_invoice_footer_text: d.sales_invoice_footer_text ?? '',
        round_off: d.round_off === 1, disable_tax: d.disable_tax === 1, change_return: d.change_return === 1, show_upi_code: d.show_upi_code === 1, landing_enabled: d.landing_enabled !== false,
        receipt_paper: ['a4', '80mm', '58mm'].includes(d.receipt_paper) ? d.receipt_paper : '80mm', receipt_show_logo: d.receipt_show_logo === 1, receipt_show_qr: d.receipt_show_qr !== 0,
      })
      setCurrencies((b.data ?? []) as Row[])
      setZones([...new Set(((c.data ?? []) as Row[]).map((z) => String(z.timezone).trim()))])
      setLoading(false)
    })
  }, [])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!s) return
    setError(null)
    if (!s.site_name.trim()) return setError('Enter the site name.')
    const disc = s.sales_discount.trim() === '' ? 0 : Number(s.sales_discount)
    if (Number.isNaN(disc) || disc < 0) return setError('Default sales discount must be zero or more.')
    setBusy(true)
    const { error: err } = await supabase.from('db_sitesettings').update({
      site_name: s.site_name.trim(), currency_id: s.currency_id ? Number(s.currency_id) : null, currency_placement: s.currency_placement, timezone: s.timezone,
      date_format: s.date_format, time_format: Number(s.time_format), number_to_words: s.number_to_words, sales_discount: disc,
      sales_invoice_format_id: Number(s.sales_invoice_format_id), sales_invoice_footer_text: s.sales_invoice_footer_text.trim() || null,
      round_off: s.round_off ? 1 : 0, disable_tax: s.disable_tax ? 1 : 0, change_return: s.change_return ? 1 : 0, show_upi_code: s.show_upi_code ? 1 : 0, landing_enabled: s.landing_enabled,
      receipt_paper: s.receipt_paper, receipt_show_logo: s.receipt_show_logo ? 1 : 0, receipt_show_qr: s.receipt_show_qr ? 1 : 0,
    }).eq('id', 1)
    setBusy(false)
    if (err) return setError(err.message)
    clearCache()
    try { localStorage.removeItem(LANDING_CACHE_KEY) } catch { /* private window */ }
    void refreshProfile()           // the new currency / rounding / tax settings apply straight away
    toast('Site settings saved')
  }

  if (loading) return <FullScreenLoader />
  if (!s) return <Alert>{error}</Alert>
  const set = (k: keyof S) => (e: { target: { value: string } }) => setS({ ...s, [k]: e.target.value })
  const flag = (k: 'round_off' | 'disable_tax' | 'change_return' | 'show_upi_code' | 'landing_enabled' | 'receipt_show_logo' | 'receipt_show_qr') => (v: boolean) => setS({ ...s, [k]: v })

  return (
    <form onSubmit={save} className="mx-auto max-w-4xl pb-24">
      <PageHeader title="Site settings" subtitle="How the system looks and calculates." />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {!mayEdit && <div className="mb-4"><Alert tone="info">You can view these settings but not change them.</Alert></div>}

      <div className="space-y-5">
        <Card className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
          <h3 className="text-sm font-semibold text-slate-900 sm:col-span-2">General</h3>
          <div className="sm:col-span-2"><Field label="Site name" required><input className={inputCls} value={s.site_name} maxLength={100} disabled={!mayEdit} onChange={set('site_name')} /></Field></div>
          <Field label="Currency">
            <select className={inputCls} value={s.currency_id} disabled={!mayEdit} onChange={set('currency_id')}>
              <option value="">Choose…</option>
              {currencies.filter((c) => c.status !== 0 || String(c.id) === s.currency_id).map((c) => <option key={c.id} value={c.id}>{c.currency_name} {c.currency_code} ({c.currency})</option>)}
            </select>
          </Field>
          <Field label="Currency symbol position"><select className={inputCls} value={s.currency_placement} disabled={!mayEdit} onChange={set('currency_placement')}><option value="Left">Before the amount</option><option value="Right">After the amount</option></select></Field>
          <Field label="Time zone">
            <select className={inputCls} value={s.timezone} disabled={!mayEdit} onChange={set('timezone')}>
              {!zones.includes(s.timezone) && s.timezone && <option value={s.timezone}>{s.timezone}</option>}
              {zones.map((z) => <option key={z} value={z}>{z}</option>)}
            </select>
          </Field>
          <Field label="Date format"><select className={inputCls} value={s.date_format} disabled={!mayEdit} onChange={set('date_format')}><option value="dd-mm-yyyy">dd-mm-yyyy</option><option value="mm/dd/yyyy">mm/dd/yyyy</option></select></Field>
          <Field label="Time format"><select className={inputCls} value={s.time_format} disabled={!mayEdit} onChange={set('time_format')}><option value="12">12 hours</option><option value="24">24 hours</option></select></Field>
          <Field label="Amount in words"><select className={inputCls} value={s.number_to_words} disabled={!mayEdit} onChange={set('number_to_words')}><option value="Default">Default (millions)</option><option value="Indian">Indian (lakhs, crores)</option></select></Field>
        </Card>

        <Card className="grid gap-3 p-5 sm:grid-cols-2 sm:p-6">
          <h3 className="mb-1 text-sm font-semibold text-slate-900 sm:col-span-2">Sales behaviour</h3>
          <Check checked={s.round_off} onChange={flag('round_off')} disabled={!mayEdit} label="Round off totals" hint="Round invoice totals to the nearest whole amount." />
          <Check checked={s.disable_tax} onChange={flag('disable_tax')} disabled={!mayEdit} label="Turn off tax" hint="Hide tax fields and ignore tax across the system." />
          <Check checked={s.change_return} onChange={flag('change_return')} disabled={!mayEdit} label="Show change in the POS" hint="Show how much change to give back." />
          <Check checked={s.show_upi_code} onChange={flag('show_upi_code')} disabled={!mayEdit} label="Show payment QR code" hint="Print your payment QR code on invoices." />
          <div className="sm:col-span-2 sm:max-w-xs"><Field label="Default sales discount"><input type="number" step="any" min="0" className={inputCls} value={s.sales_discount} disabled={!mayEdit} onChange={set('sales_discount')} /></Field></div>
        </Card>

        <Card className="grid gap-3 p-5 sm:p-6">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Globe className="h-4 w-4 text-slate-400" /> Public website</h3>
          <Check checked={s.landing_enabled} onChange={flag('landing_enabled')} disabled={!mayEdit} label="Show the public landing page" hint="On: visitors to the website see the Shukuriyya landing page, with a Staff login button. Off: visitors go straight to the staff sign-in page. Either way, only staff with a login can enter the system." />
        </Card>

        <Card className="grid gap-4 p-5 sm:p-6">
          <h3 className="text-sm font-semibold text-slate-900">Invoice</h3>
          <Field label="Invoice layout"><select className={inputCls} value={s.sales_invoice_format_id} disabled={!mayEdit} onChange={set('sales_invoice_format_id')}><option value="1">Default</option><option value="2">Format 2</option><option value="3">Format 3</option></select></Field>
          <Field label="Invoice footer text" hint="Printed at the bottom of every invoice, e.g. “Thank you for your patronage”."><textarea className={inputCls} rows={2} value={s.sales_invoice_footer_text} disabled={!mayEdit} onChange={set('sales_invoice_footer_text')} /></Field>
        </Card>

        <Card className="grid gap-4 p-5 sm:p-6">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Receipt className="h-4 w-4 text-slate-400" /> Receipts</h3>
          <Field label="Receipt paper size" hint="Used by the POS receipt, the “Receipt” button on a sale and the automatic print after a sale. You can still choose another size on the print screen for one print.">
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Receipt paper size">
              {PAPERS.map((p) => (
                <label key={p.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 ${s.receipt_paper === p.id ? 'border-brand-500 bg-brand-50/60 ring-1 ring-brand-500' : 'border-slate-200 hover:bg-slate-50/60'} ${mayEdit ? '' : 'opacity-70'}`}>
                  <input type="radio" name="receipt_paper" value={p.id} checked={s.receipt_paper === p.id} disabled={!mayEdit} onChange={() => setS({ ...s, receipt_paper: p.id })} className="mt-0.5 h-4 w-4 border-slate-300 text-brand-600" />
                  <span><span className="block text-sm font-semibold text-slate-800">{p.title}</span><span className="block text-xs text-slate-500">{p.text}</span></span>
                </label>
              ))}
            </div>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Check checked={s.receipt_show_logo} onChange={flag('receipt_show_logo')} disabled={!mayEdit} label="Print the logo on small receipts" hint="Your Company Profile logo at the top of an 80 mm or 58 mm receipt, in black and white." />
            <Check checked={s.receipt_show_qr} onChange={flag('receipt_show_qr')} disabled={!mayEdit} label="Print the invoice QR code" hint="A small QR code with the invoice number at the bottom of an 80 mm or 58 mm receipt." />
          </div>
          <p className="text-xs text-slate-500">The invoice footer text above is printed on every receipt. The A4 invoice layout is chosen separately, in the Invoice box.</p>
        </Card>
      </div>

      {mayEdit && (
        <div className="no-print fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:left-64">
          <div className="mx-auto flex max-w-4xl justify-end"><Button type="submit" busy={busy}><Save className="h-4 w-4" /> Save changes</Button></div>
        </div>
      )}
    </form>
  )
}
