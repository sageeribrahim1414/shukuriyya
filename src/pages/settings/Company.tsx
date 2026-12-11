import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ImagePlus, Save, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { removeImage, uploadImage } from '../../lib/images'
import { useAuth } from '../../auth/useAuth'
import { useToast } from '../../components/toast'
import { Alert, Button, Card, Field, PageHeader, inputCls } from '../../components/ui'
import { FullScreenLoader } from '../../components/Brand'
import { loadPublicInfo } from '../../landing/publicInfo'

type V = Record<string, string>
const TEXT = ['company_name', 'mobile', 'phone', 'email', 'website', 'country', 'state', 'city', 'address', 'postcode', 'gst_no', 'vat_no', 'pan_no', 'bank_details', 'sales_terms_and_conditions',
  'category_init', 'item_init', 'supplier_init', 'purchase_init', 'purchase_return_init', 'customer_init', 'sales_init', 'sales_return_init', 'expense_init']
const PREFIXES: [string, string][] = [
  ['category_init', 'Categories'], ['item_init', 'Items'], ['customer_init', 'Customers'], ['supplier_init', 'Suppliers'], ['expense_init', 'Expenses'],
  ['sales_init', 'Sales'], ['sales_return_init', 'Sales returns'], ['purchase_init', 'Purchases'], ['purchase_return_init', 'Purchase returns'],
]
const isUrl = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\//.test(v)

function Picture({ label, value, onPick, onClear, busy, hint }: { label: string; value: string | null; onPick: (f: File) => void; onClear: () => void; busy: boolean; hint: string }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium text-slate-700">{label}</p>
      <div className="flex items-center gap-4">
        {value ? (
          <div className="relative">
            <img src={value} alt="" className="h-20 w-32 rounded-xl border border-slate-200 bg-white object-contain p-1" />
            <button type="button" onClick={onClear} className="absolute -right-2 -top-2 rounded-full bg-white p-1 text-slate-500 shadow hover:text-red-600" aria-label={`Remove ${label}`}><X className="h-3.5 w-3.5" /></button>
          </div>
        ) : (
          <button type="button" onClick={() => ref.current?.click()} disabled={busy} className="flex h-20 w-32 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-200 text-xs text-slate-500 hover:border-brand-300 hover:bg-brand-50/40 disabled:opacity-60">
            <ImagePlus className="h-5 w-5" />{busy ? 'Uploading…' : 'Add'}
          </button>
        )}
        <div className="text-xs text-slate-500">
          {hint}
          {value && <button type="button" onClick={() => ref.current?.click()} className="mt-1 block font-medium text-brand-700 hover:text-brand-800">Replace</button>}
        </div>
        <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = '' }} />
      </div>
    </div>
  )
}

export default function Company() {
  const { can } = useAuth()
  const toast = useToast()
  const [loading, setLoading] = useState(true)
  const [v, setV] = useState<V>({})
  const [logo, setLogo] = useState<string | null>(null)
  const [signature, setSignature] = useState<string | null>(null)
  const [showSig, setShowSig] = useState(false)
  const [orig, setOrig] = useState<{ logo: string | null; signature: string | null }>({ logo: null, signature: null })
  const [up, setUp] = useState<'logo' | 'signature' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mayEdit = can('company_edit')

  useEffect(() => {
    supabase.from('db_company').select('*').order('id').limit(1).maybeSingle().then(({ data, error: err }) => {
      if (err || !data) { setError(err?.message ?? 'Company profile not found.'); setLoading(false); return }
      const d = data as Row
      setV(Object.fromEntries(TEXT.map((k) => [k, d[k] == null ? '' : String(d[k])])))
      // Older logo values are plain file names from the previous system and cannot be shown; only web addresses are used.
      const lg = isUrl(d.company_logo) ? d.company_logo : null
      const sg = isUrl(d.signature) ? d.signature : null
      setLogo(lg); setSignature(sg); setShowSig(d.show_signature === 1); setOrig({ logo: lg, signature: sg })
      setLoading(false)
    })
  }, [])

  const set = (k: string) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }))

  async function pick(kind: 'logo' | 'signature', file: File) {
    setUp(kind); setError(null)
    try {
      const url = await uploadImage('company', file)
      if (kind === 'logo') setLogo(url); else setSignature(url)
    } catch (e) { setError((e as Error).message) }
    setUp(null)
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!v.company_name?.trim()) return setError('Enter the company name.')
    if (v.email?.trim() && !/^\S+@\S+\.\S+$/.test(v.email.trim())) return setError('That email address does not look right.')
    const row: Row = Object.fromEntries(TEXT.map((k) => [k, v[k]?.trim() ? v[k].trim() : null]))
    row.company_logo = logo; row.signature = signature; row.show_signature = showSig ? 1 : 0
    setBusy(true)
    const { error: err } = await supabase.from('db_company').update(row).eq('id', 1)
    setBusy(false)
    if (err) return setError(err.message)
    if (orig.logo && orig.logo !== logo) void removeImage(orig.logo)
    if (orig.signature && orig.signature !== signature) void removeImage(orig.signature)
    setOrig({ logo, signature })
    void loadPublicInfo(true)      // the sidebar, sign-in page and browser tab pick up the new name and logo at once
    toast('Company profile saved')
  }

  if (loading) return <FullScreenLoader />
  const text = (k: string, label: string, props: Row = {}) => (
    <Field label={label} required={props.required}><input className={inputCls} value={v[k] ?? ''} disabled={!mayEdit} maxLength={props.maxLength ?? 100} onChange={set(k)} /></Field>
  )

  return (
    <form onSubmit={save} className="mx-auto max-w-4xl pb-24">
      <PageHeader title="Company profile" subtitle="These details appear on your invoices and receipts." />
      {error && <div className="mb-4"><Alert>{error}</Alert></div>}
      {!mayEdit && <div className="mb-4"><Alert tone="info">You can view the company profile but not change it.</Alert></div>}

      <div className="space-y-5">
        <Card className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
          <h3 className="text-sm font-semibold text-slate-900 sm:col-span-2">Business</h3>
          <div className="sm:col-span-2">{text('company_name', 'Company name', { required: true })}</div>
          {text('mobile', 'Mobile', { maxLength: 20 })}{text('phone', 'Phone', { maxLength: 20 })}
          {text('email', 'Email')}{text('website', 'Website')}
        </Card>

        <Card className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
          <h3 className="text-sm font-semibold text-slate-900 sm:col-span-2">Address</h3>
          {text('country', 'Country')}{text('state', 'State')}{text('city', 'City')}{text('postcode', 'Postcode', { maxLength: 20 })}
          <div className="sm:col-span-2">{text('address', 'Address', { maxLength: 250 })}</div>
        </Card>

        <Card className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
          <h3 className="text-sm font-semibold text-slate-900 sm:col-span-2">Tax and bank</h3>
          {text('gst_no', 'Tax number')}{text('vat_no', 'VAT number')}{text('pan_no', 'Registration number')}
          <div className="sm:col-span-2"><Field label="Bank details" hint="Shown on invoices so customers know where to pay."><textarea className={inputCls} rows={3} value={v.bank_details ?? ''} disabled={!mayEdit} onChange={set('bank_details')} /></Field></div>
          <div className="sm:col-span-2"><Field label="Invoice terms and conditions"><textarea className={inputCls} rows={3} value={v.sales_terms_and_conditions ?? ''} disabled={!mayEdit} onChange={set('sales_terms_and_conditions')} /></Field></div>
        </Card>

        <Card className="grid gap-6 p-5 sm:grid-cols-2 sm:p-6">
          <h3 className="text-sm font-semibold text-slate-900 sm:col-span-2">Logo and signature</h3>
          <Picture label="Company logo" value={logo} busy={up === 'logo'} onPick={(f) => pick('logo', f)} onClear={() => setLogo(null)} hint="Printed at the top of invoices. A clear PNG or JPG works best." />
          <div className="space-y-3">
            <Picture label="Signature" value={signature} busy={up === 'signature'} onPick={(f) => pick('signature', f)} onClear={() => setSignature(null)} hint="Optional. Printed at the bottom of invoices." />
            <label className="flex items-center gap-2.5 text-sm text-slate-700"><input type="checkbox" checked={showSig} onChange={(e) => setShowSig(e.target.checked)} disabled={!mayEdit} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Print the signature on invoices</label>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h3 className="text-sm font-semibold text-slate-900">Number prefixes</h3>
          <p className="mb-4 mt-1 text-xs text-slate-500">The letters at the start of new codes and invoice numbers (for example SL0042). Changing a prefix only affects new records.</p>
          <div className="grid gap-4 sm:grid-cols-3">
            {PREFIXES.map(([k, label]) => <Field key={k} label={label}><input className={`${inputCls} font-mono uppercase`} value={v[k] ?? ''} maxLength={10} disabled={!mayEdit} onChange={set(k)} /></Field>)}
          </div>
        </Card>
      </div>

      {mayEdit && (
        <div className="no-print fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:left-64">
          <div className="mx-auto flex max-w-4xl justify-end"><Button type="submit" busy={busy || up !== null}><Save className="h-4 w-4" /> Save changes</Button></div>
        </div>
      )}
    </form>
  )
}
