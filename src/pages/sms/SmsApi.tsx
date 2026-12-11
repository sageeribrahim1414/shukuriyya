import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/useAuth'
import { useToast } from '../../components/toast'
import { Alert, Button, Card, PageHeader, inputCls } from '../../components/ui'
import { Spinner } from '../../components/Brand'

interface ApiRow { info: string; key: string; key_value: string }
const KINDS: [string, string][] = [['url', 'Web link'], ['mobile', 'Mobile number field'], ['message', 'Message field'], ['', 'Fixed value']]

const STARTER: ApiRow[] = [
  { info: 'url', key: 'weblink', key_value: '' },
  { info: 'mobile', key: '', key_value: '' },
  { info: 'message', key: '', key_value: '' },
]

/** The SMS gateway settings, exactly as the original had them: a web link, the name of the mobile and message fields, and any fixed fields (login, password, sender…). */
export default function SmsApi() {
  const { can } = useAuth()
  const toast = useToast()
  const mayEdit = can('sms_api_edit')
  const [rows, setRows] = useState<ApiRow[] | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const [a, b] = await Promise.all([supabase.from('db_smsapi').select('info, key, key_value').order('id'), supabase.from('db_company').select('sms_status').order('id').limit(1).maybeSingle()])
      if (!alive) return
      if (a.error) return setError(a.error.message)
      setRows(a.data?.length ? (a.data as ApiRow[]).map((r) => ({ info: r.info ?? '', key: r.key ?? '', key_value: r.key_value ?? '' })) : STARTER)
      setEnabled(b.data?.sms_status === 1)
    })()
    return () => { alive = false }
  }, [])

  const set = (i: number, patch: Partial<ApiRow>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  async function save() {
    if (!rows) return
    setError(null)
    const live = rows.filter((r) => r.key.trim())
    if (enabled) {
      if (!live.some((r) => r.info === 'url' && r.key_value.trim())) return setError('Enter the web link of your SMS gateway.')
      if (!live.some((r) => r.info === 'mobile')) return setError('Say which field carries the mobile number.')
      if (!live.some((r) => r.info === 'message')) return setError('Say which field carries the message text.')
    }
    setBusy(true)
    const { error: err } = await supabase.rpc('save_sms_api', { p_enabled: enabled, p_rows: live })
    setBusy(false)
    if (err) return setError(err.message)
    toast('SMS settings saved')
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="SMS API" subtitle="Connect your SMS provider. Ask the provider for the web link and the field names." />
      {!rows ? (error ? <Alert>{error}</Alert> : <div className="flex justify-center py-16 text-brand-500"><Spinner className="h-7 w-7" /></div>) : (
        <Card className="p-5 sm:p-6">
          {error && <div className="mb-4"><Alert>{error}</Alert></div>}
          <label className="mb-5 flex items-center gap-3 text-sm font-medium text-slate-800">
            <input type="checkbox" checked={enabled} disabled={!mayEdit} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
            SMS is on (messages are sent when you use Send SMS or tick “Send SMS” on a sale)
          </label>

          <div className="space-y-3">
            <div className="hidden grid-cols-[11rem_1fr_1.4fr_2.5rem] gap-3 px-1 text-xs font-medium uppercase tracking-wide text-slate-400 sm:grid"><span>Kind</span><span>Field name</span><span>Value</span><span /></div>
            {rows.map((r, i) => (
              <div key={i} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[11rem_1fr_1.4fr_2.5rem] sm:items-center sm:gap-3 sm:border-0 sm:p-0">
                <select className={inputCls} value={r.info} disabled={!mayEdit} onChange={(e) => set(i, { info: e.target.value, key: e.target.value === 'url' ? 'weblink' : r.key })} aria-label="Kind">
                  {KINDS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}
                </select>
                <input className={inputCls} value={r.key} disabled={!mayEdit || r.info === 'url'} onChange={(e) => set(i, { key: e.target.value })} placeholder={r.info === 'mobile' ? 'e.g. mobiles' : r.info === 'message' ? 'e.g. message' : 'e.g. authkey'} aria-label="Field name" />
                {r.info === 'mobile' || r.info === 'message'
                  ? <span className="px-1 text-sm text-slate-400">filled in for each message</span>
                  : <input className={inputCls} value={r.key_value} disabled={!mayEdit} onChange={(e) => set(i, { key_value: e.target.value })} placeholder={r.info === 'url' ? 'https://…' : 'value'} aria-label="Value" autoComplete="off" />}
                {mayEdit ? <button onClick={() => setRows((rs) => rs!.filter((_, j) => j !== i))} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Remove row"><Trash2 className="h-4 w-4" /></button> : <span />}
              </div>
            ))}
          </div>
          {mayEdit && <button onClick={() => setRows((rs) => [...rs!, { info: '', key: '', key_value: '' }])} className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:text-brand-800"><Plus className="h-4 w-4" /> Add a fixed field (login, password, sender…)</button>}

          <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm leading-relaxed text-slate-500">
            Each message is sent as a web request to the link, with the mobile number, the message text and your fixed fields added to the address, and <code className="rounded bg-white px-1">unicode=1</code> so symbols like ₦ arrive correctly.
            The password stays on the server: it is never shown to people who may only send messages.
          </p>
          {mayEdit && <div className="mt-5 flex justify-end"><Button onClick={save} busy={busy}>Save settings</Button></div>}
        </Card>
      )}
    </div>
  )
}
