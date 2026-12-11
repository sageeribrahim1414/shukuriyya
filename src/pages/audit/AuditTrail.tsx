import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Clock, Eye, History, Info } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useResource, type Row } from '../../lib/useResource'
import { Badge, Button, Card, Modal, PageHeader, inputCls } from '../../components/ui'
import { DataTable, type Column } from '../../components/DataTable'
import { DateRange } from '../reports/ReportPage'

const ACTIONS: [string, string][] = [
  ['created', 'Created'], ['updated', 'Changed'], ['deleted', 'Deleted'], ['permissions', 'Permissions changed'], ['login', 'Signed in'], ['logout', 'Signed out'],
]
const TONE: Record<string, 'green' | 'blue' | 'red' | 'violet' | 'slate'> = { created: 'green', updated: 'blue', deleted: 'red', permissions: 'violet', login: 'slate', logout: 'slate' }
const ACTION_LABEL = Object.fromEntries(ACTIONS) as Record<string, string>

const pretty = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const when = (iso: string) => new Date(iso)
const dayStart = (d: string) => new Date(`${d}T00:00:00`).toISOString()
const dayEnd = (d: string) => new Date(new Date(`${d}T00:00:00`).getTime() + 86_400_000).toISOString()

export default function AuditTrail() {
  const [f, setF] = useState({ from: '', to: '', action: '', entity: '', user: '', source: '' })
  const [lists, setLists] = useState<{ entities: string[]; users: string[]; total: number; first: string | null }>({ entities: [], users: [], total: 0, first: null })
  const [detail, setDetail] = useState<Row | null>(null)

  useEffect(() => {
    supabase.rpc('audit_filters').then(({ data }) => { if (data) setLists(data as typeof lists) })
  }, [])

  const key = JSON.stringify(f)
  const res = useResource({
    table: 'audit_log',
    searchCols: ['summary', 'record_label', 'username'],
    order: { col: 'at', asc: false },
    pageSize: 25,
    applyKey: key,
    apply: (q) => {
      if (f.from) q = q.gte('at', dayStart(f.from))
      if (f.to) q = q.lt('at', dayEnd(f.to))
      if (f.action) q = q.eq('action', f.action)
      if (f.entity) q = q.eq('entity', f.entity)
      if (f.user) q = q.eq('username', f.user)
      if (f.source) q = q.eq('source', f.source)
      return q
    },
  })
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }); res.setPage(0) }

  const columns: Column[] = useMemo(() => [
    { header: 'When', sortKey: 'at', className: 'whitespace-nowrap', render: (r) => {
      const d = when(r.at)
      return <><span className="font-medium text-slate-800">{d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</span><br /><span className="text-xs text-slate-400">{d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}{r.details?.time_estimated ? ' (approx.)' : ''}</span></>
    } },
    { header: 'Who', sortKey: 'username', render: (r) => <span className="font-medium text-slate-800">{r.username ?? '—'}</span> },
    { header: 'What', render: (r) => (
      <div className="flex items-center gap-2.5">
        <Badge tone={TONE[r.action] ?? 'slate'}>{ACTION_LABEL[r.action] ?? r.action}</Badge>
        <span className="min-w-0 text-slate-700">{r.summary}</span>
        {r.source === 'legacy' && <Badge tone="amber">Old system</Badge>}
      </div>
    ) },
    { header: 'From', render: (r) => <span className="text-xs text-slate-500" title={r.device ?? ''}>{r.ip ?? '—'}<br /><span className="block max-w-[11rem] truncate text-slate-400">{r.device ?? ''}</span></span> },
    { header: '', align: 'right', render: (r) => <button onClick={() => setDetail(r)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50"><Eye className="h-3.5 w-3.5" /> Details</button> },
  ], [])

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Audit Trail" subtitle="Who did what, and when. Records cannot be changed or deleted." />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Card className="flex items-center gap-3.5 p-4"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><History className="h-5 w-5" /></span><div><p className="text-xs text-slate-500">Entries recorded</p><p className="text-lg font-bold tabular-nums text-slate-900">{Number(lists.total).toLocaleString()}</p></div></Card>
        <Card className="flex items-center gap-3.5 p-4"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"><Clock className="h-5 w-5" /></span><div><p className="text-xs text-slate-500">History goes back to</p><p className="text-lg font-bold text-slate-900">{lists.first ? when(lists.first).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</p></div></Card>
        <Card className="flex items-start gap-3.5 p-4 text-[0.8rem] leading-relaxed text-slate-500"><Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" /><p><b className="text-slate-700">Old system</b> entries come from the “created by / date / computer” stamps the previous system saved on every record. It did not record edits, deletions or sign-ins, so those appear only from the day this system went live.</p></Card>
      </div>

      <Card className="no-print mb-5 p-4 sm:p-5">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="md:col-span-2"><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Period</p><DateRange from={f.from} to={f.to} onChange={(a, b) => set({ from: a, to: b })} /></div>
          <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">What happened</p>
            <select className={inputCls} value={f.action} onChange={(e) => set({ action: e.target.value })}><option value="">Anything</option>{ACTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">On what</p>
            <select className={inputCls} value={f.entity} onChange={(e) => set({ entity: e.target.value })}><option value="">Everything</option>{lists.entities.map((e) => <option key={e}>{e}</option>)}</select></div>
          <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">By whom</p>
            <select className={inputCls} value={f.user} onChange={(e) => set({ user: e.target.value })}><option value="">Everyone</option>{lists.users.map((u) => <option key={u}>{u}</option>)}</select></div>
          <div><p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">Recorded by</p>
            <select className={inputCls} value={f.source} onChange={(e) => set({ source: e.target.value })}><option value="">Both systems</option><option value="app">This system</option><option value="legacy">Old system</option></select></div>
        </div>
      </Card>

      <DataTable res={res} columns={columns} searchPlaceholder="Search invoice number, name or person…" empty="No activity matches these filters." minWidth="52rem" />

      {detail && <DetailModal row={detail} onClose={() => setDetail(null)} />}
    </div>
  )
}

function DetailModal({ row, onClose }: { row: Row; onClose: () => void }) {
  const d = row.details as Record<string, unknown> | null
  const when_ = new Date(row.at)
  const meta: [string, string][] = [
    ['When', `${when_.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}, ${when_.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}${d?.time_estimated ? ' (approximate time)' : ''}`],
    ['Who', row.username ?? '—'],
    ['What', ACTION_LABEL[row.action] ?? row.action],
    ['On', [row.entity, row.record_label].filter(Boolean).join(' · ') || '—'],
    [row.source === 'legacy' ? 'Computer' : 'Device', row.device ?? '—'],
    ['Network address', row.ip ?? '—'],
    ['Recorded by', row.source === 'legacy' ? 'The previous system (creation stamp)' : 'This system'],
  ]
  const entries = d ? Object.entries(d).filter(([k]) => k !== 'time_estimated') : []

  return (
    <Modal wide title={row.summary} onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[8rem_1fr]">
        {meta.map(([k, v]) => (<div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="break-words font-medium text-slate-800">{v}</dd></div>))}
      </dl>

      {row.action === 'updated' && entries.length > 0 && (
        <>
          <h4 className="mb-2 mt-6 text-sm font-semibold text-slate-900">What changed</h4>
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2 font-medium">Field</th><th className="px-3 py-2 font-medium">Before</th><th className="w-6" /><th className="px-3 py-2 font-medium">After</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {entries.map(([k, v]) => { const [a, b] = Array.isArray(v) ? v : [null, v]; return (
                  <tr key={k}><td className="px-3 py-2 font-medium text-slate-700">{pretty(k)}</td><td className="px-3 py-2 text-slate-500 line-through decoration-slate-300">{show(a)}</td><td><ArrowRight className="h-3.5 w-3.5 text-slate-300" /></td><td className="px-3 py-2 font-medium text-slate-900">{show(b)}</td></tr>
                ) })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {row.action === 'permissions' && d && (
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <PermList title="Allowed" tone="green" items={d.added as string[]} />
          <PermList title="Taken away" tone="red" items={d.removed as string[]} />
        </div>
      )}

      {(row.action === 'created' || row.action === 'deleted') && entries.length > 0 && (
        <>
          <h4 className="mb-2 mt-6 text-sm font-semibold text-slate-900">{row.action === 'deleted' ? 'What was removed' : 'What was saved'}</h4>
          <dl className="grid gap-x-6 gap-y-1.5 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-[10rem_1fr]">
            {entries.map(([k, v]) => (<div key={k} className="contents"><dt className="text-slate-500">{pretty(k)}</dt><dd className="break-words text-slate-800">{show(v)}</dd></div>))}
          </dl>
        </>
      )}
    </Modal>
  )
}

function PermList({ title, tone, items }: { title: string; tone: 'green' | 'red'; items: string[] }) {
  return (
    <div>
      <h4 className="mb-2 text-sm font-semibold text-slate-900">{title}</h4>
      {items?.length ? <div className="flex flex-wrap gap-1.5">{items.map((i) => <Badge key={i} tone={tone}>{pretty(i)}</Badge>)}</div> : <p className="text-sm text-slate-400">None</p>}
    </div>
  )
}
