import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Send } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import type { Row } from '../../lib/useResource'
import { useAuth } from '../../auth/useAuth'
import { AsyncPicker, type PickerOption } from '../../components/AsyncPicker'
import { Alert, Button, Card, Field, PageHeader, inputCls } from '../../components/ui'

type Outcome = { tone: 'success' | 'error' | 'info'; text: string }

export default function SmsSend() {
  const { can } = useAuth()
  const [on, setOn] = useState<boolean | null>(null)
  const [mobile, setMobile] = useState('')
  const [who, setWho] = useState<{ id: number; label: string } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    supabase.from('db_company').select('sms_status').order('id').limit(1).maybeSingle().then(({ data }) => setOn(data?.sms_status === 1))
    return () => clearTimeout(timer.current)
  }, [])

  const searchCustomers = async (term: string): Promise<PickerOption[]> => {
    const t = term.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    let q = supabase.from('db_customers').select('id, customer_name, mobile').neq('mobile', '').order('customer_name').limit(20)
    if (t) q = q.or(`customer_name.ilike.%${t}%,mobile.ilike.%${t}%`)
    const { data } = await q
    return ((data ?? []) as Row[]).filter((r) => r.mobile).map((r) => ({ id: r.id, label: r.customer_name, sub: r.mobile, data: r }))
  }

  async function send(e: FormEvent) {
    e.preventDefault()
    setOutcome(null)
    setBusy(true)
    const { data, error } = await supabase.rpc('send_sms', { p_mobile: mobile, p_message: message })
    setBusy(false)
    if (error) return setOutcome({ tone: 'error', text: error.message })
    const r = data as { ok: boolean; error?: string; request?: number }
    if (!r.ok) return setOutcome({ tone: 'error', text: r.error ?? 'The message could not be sent.' })
    setOutcome({ tone: 'info', text: 'Sending…' })
    const id = r.request
    // the gateway answers a moment later; look once or twice
    const look = async (tries: number) => {
      const { data: res } = await supabase.rpc('sms_result', { p_request: id })
      const s = res as { done: boolean; ok?: boolean; status?: number; error?: string } | null
      if (s?.done) setOutcome(s.ok ? { tone: 'success', text: `The gateway accepted the message for ${mobile}.` } : { tone: 'error', text: `The gateway refused it${s.status ? ` (code ${s.status})` : ''}${s.error ? `: ${s.error}` : ''}. Check the SMS API settings.` })
      else if (tries > 0) timer.current = setTimeout(() => void look(tries - 1), 2000)
      else setOutcome({ tone: 'info', text: 'The message was handed over. The gateway has not answered yet.' })
    }
    timer.current = setTimeout(() => void look(4), 2000)
    setMessage('')
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Send SMS" subtitle="Send a text message to a customer or any mobile number." />
      {on === false && <div className="mb-5"><Alert tone="info">SMS is switched off. {can('sms_api_view', 'sms_api_edit') ? <>Set it up under <Link to="/sms/api" className="font-medium underline">SMS API</Link>.</> : 'Ask an administrator to set it up.'}</Alert></div>}
      <Card className="p-5 sm:p-6">
        <form onSubmit={send} className="space-y-4">
          <Field label="Pick a customer (optional)">
            <AsyncPicker value={who?.id ?? null} valueLabel={who?.label} search={searchCustomers} clearable placeholder="Search customers with a mobile number…"
              onPick={(o) => { setWho(o ? { id: o.id, label: o.label } : null); if (o) setMobile(String((o.data as Row).mobile)) }} />
          </Field>
          <Field label="Mobile number" required hint="With country code if your provider needs it, e.g. 2348012345678.">
            <input className={inputCls} value={mobile} onChange={(e) => { setMobile(e.target.value); setWho(null) }} inputMode="tel" required />
          </Field>
          <Field label="Message" required hint={`${message.length} / 1000 characters`}>
            <textarea className={inputCls} rows={5} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} required />
          </Field>
          {outcome && <Alert tone={outcome.tone === 'error' ? 'error' : outcome.tone}>{outcome.text}</Alert>}
          <div className="flex justify-end"><Button type="submit" busy={busy} disabled={on === false || !mobile.trim() || !message.trim()}><Send className="h-4 w-4" /> Send message</Button></div>
        </form>
      </Card>
    </div>
  )
}
