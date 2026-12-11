import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, CloudCog, DatabaseBackup, Download, History, LockKeyhole, ShieldCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { collectBackup, encodeBackup, verifyBackup, type Progress, type Rpc } from '../../lib/backup'
import { useAuth } from '../../auth/useAuth'
import { Alert, Button, Card, PageHeader } from '../../components/ui'
import { Spinner } from '../../components/Brand'

interface Done { name: string; bytes: number; tables: number; records: number; at: Date; blob: Blob }

const rpc: Rpc = async (fn, args) => {
  // a flaky connection should not ruin a backup: each call is tried up to three times
  for (let attempt = 1; ; attempt++) {
    const { data, error } = await supabase.rpc(fn, args)
    if (!error) return data
    if (attempt >= 3 || /permission|unknown table|not allowed/i.test(error.message)) throw new Error(error.message)
    await new Promise((r) => setTimeout(r, 600 * attempt))
  }
}

const size = (b: number) => (b > 1_000_000 ? `${(b / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1000))} KB`)
const when = (d: Date | string) => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' })

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** Settings > Backup: one button that saves every record to a file on this computer. */
export default function Backup() {
  const { profile } = useAuth()
  const [last, setLast] = useState<{ at: string; by: string } | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [phase, setPhase] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const running = useRef(false)

  const loadLast = useCallback(async () => {
    try { setLast((await rpc('last_backup')) as { at: string; by: string } | null) } catch { setLast(null) }
  }, [])
  useEffect(() => { void loadLast() }, [loadLast])

  async function run() {
    if (running.current) return
    running.current = true
    setBusy(true); setError(null); setDone(null); setProgress(null); setPhase('Collecting your records…')
    try {
      const file = await collectBackup(rpc, profile?.username ?? 'unknown', setProgress)
      setPhase('Checking the file…')
      const check = await verifyBackup(file)
      const { blob, name } = await encodeBackup(file)
      save(blob, name)
      await rpc('record_backup', { p_tables: check.tables, p_records: check.records })
      setDone({ name, bytes: blob.size, tables: check.tables, records: check.records, at: new Date(file.created_at), blob })
      void loadLast()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The backup could not be made.')
    } finally {
      running.current = false
      setBusy(false); setPhase('')
    }
  }

  const pct = progress && progress.recordsTotal > 0 ? Math.min(100, Math.round((progress.recordsDone / progress.recordsTotal) * 100)) : 0
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Backup" subtitle="Save a copy of all your records on this computer, to bring the system back if anything ever goes wrong." />

      <Card className="p-6 sm:p-7">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-brand-600"><DatabaseBackup className="h-6 w-6" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-slate-900">Download a backup now</h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-500">
              One file with every sale, purchase, payment, customer, supplier, item, expense, stock figure, staff profile, role, setting and the audit trail.
              It takes under a minute. You can keep working while it runs.
            </p>
            <p className="mt-3 text-sm text-slate-500">
              {last === undefined ? 'Checking…' : last ? <>Last backup downloaded: <b className="text-slate-800">{when(last.at)}</b> by {last.by}.</> : 'No backup has been downloaded from here yet.'}
            </p>
            <div className="mt-5">
              <Button onClick={run} disabled={busy}>{busy ? <Spinner className="h-4 w-4" /> : <Download className="h-4 w-4" />} {busy ? 'Making your backup…' : 'Download backup'}</Button>
            </div>
          </div>
        </div>

        {busy && (
          <div className="mt-6" aria-live="polite">
            <div className="flex items-baseline justify-between text-sm"><span className="font-medium text-slate-700">{phase}</span><span className="tabular-nums text-slate-500">{pct}%</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} /></div>
            {progress && <p className="mt-2 text-xs text-slate-500">Table {Math.min(progress.tablesDone + 1, progress.tablesTotal)} of {progress.tablesTotal} · {progress.recordsDone.toLocaleString()} of {progress.recordsTotal.toLocaleString()} records</p>}
          </div>
        )}

        {error && <div className="mt-6"><Alert>{error}</Alert></div>}

        {done && (
          <div className="mt-6 rounded-2xl border border-emerald-100 bg-emerald-50 p-5">
            <p className="flex items-center gap-2 font-semibold text-emerald-900"><CheckCircle2 className="h-5 w-5" /> Backup saved and checked</p>
            <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm text-emerald-900 sm:grid-cols-[9rem_1fr]">
              <dt className="text-emerald-700">File</dt><dd className="break-all font-mono text-xs sm:text-sm">{done.name}</dd>
              <dt className="text-emerald-700">Size</dt><dd>{size(done.bytes)}</dd>
              <dt className="text-emerald-700">Contains</dt><dd>{done.records.toLocaleString()} records in {done.tables} tables</dd>
              <dt className="text-emerald-700">Taken</dt><dd>{when(done.at)}</dd>
            </dl>
            <p className="mt-3 text-sm text-emerald-800">Your browser saved it in its Downloads folder. Every table was counted and matched against the database before the file was offered.</p>
            <button onClick={() => save(done.blob, done.name)} className="mt-3 text-sm font-semibold text-emerald-900 underline">Save the same file again</button>
          </div>
        )}
      </Card>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><LockKeyhole className="h-4 w-4 text-amber-600" /> Keep the file private</h3>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">It holds every customer’s and supplier’s details and your SMS settings. Keep it on your own computer or a flash drive. Do not send it by email or chat, and do not put it on a shared computer.</p>
        </Card>
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><ShieldCheck className="h-4 w-4 text-emerald-600" /> How to bring the system back</h3>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">Give the file to your developer. They load it into a fresh database in a few minutes and check every table’s count. Staff sign-in passwords are not inside the file: after a restore, each person gets a new temporary password under Users &amp; Roles.</p>
        </Card>
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><CloudCog className="h-4 w-4 text-brand-600" /> Automatic backup</h3>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">Every night your developer’s GitHub account also saves a copy and keeps the last 30. That job also contacts the database daily so the free plan is never paused for inactivity.</p>
        </Card>
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><History className="h-4 w-4 text-slate-500" /> A good habit</h3>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">Download one at the end of each week, and always before any big change. Each download is written to the Audit Trail.</p>
        </Card>
      </div>
    </div>
  )
}
