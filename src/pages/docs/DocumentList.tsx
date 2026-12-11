import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Eye, Pencil, Plus, Printer, Trash2, Wallet } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useResource, type Row } from '../../lib/useResource'
import { fmtNum, toNum } from '../../lib/money'
import { useAuth } from '../../auth/useAuth'
import { useSite } from '../../site/siteContext'
import { useToast } from '../../components/toast'
import { AsyncPicker, type PickerOption } from '../../components/AsyncPicker'
import { DataTable, type Column } from '../../components/DataTable'
import { Badge, Button, ConfirmDialog, PageHeader, inputCls } from '../../components/ui'
import type { DocKind } from './docConfigs'
import DocumentDetail, { payTone } from './DocumentDetail'
import { printPath } from './printLinks'

export default function DocumentList({ kind }: { kind: DocKind }) {
  const { can } = useAuth()
  const site = useSite()
  const toast = useToast()
  const navigate = useNavigate()
  const [payStatus, setPayStatus] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [partyId, setPartyId] = useState<number | null>(null)
  const [partyLabel, setPartyLabel] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const [deleting, setDeleting] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)

  const res = useResource({
    table: kind.listView, searchCols: [kind.codeCol, 'reference_no', 'created_by', 'party_name'], order: { col: 'id', asc: false },
    filters: { ...(payStatus ? { payment_status: payStatus } : {}), ...(partyId != null ? { [kind.party.idCol]: partyId } : {}) },
    apply: (q) => { let r = q; if (from) r = r.gte(kind.dateCol, from); if (to) r = r.lte(kind.dateCol, to); return r },
    applyKey: `${from}|${to}`,
  })

  const searchParties = async (term: string): Promise<PickerOption[]> => {
    const t = term.trim().replace(/[,()%*\\:"]/g, ' ').trim()
    const { nameCol, codeCol } = kind.party
    let q = supabase.from(kind.party.table).select(`id, ${nameCol}, ${codeCol}`).order(nameCol).limit(20)
    if (t) q = q.or(`${nameCol}.ilike.%${t}%,${codeCol}.ilike.%${t}%`)
    const { data } = await q
    return ((data ?? []) as unknown as Row[]).map((r) => ({ id: r.id, label: r[nameCol], sub: r[codeCol] }))
  }

  async function remove() {
    if (!deleting) return
    setBusy(true)
    const { error } = await supabase.rpc(kind.rpc.remove, { p_ids: [deleting.id] })
    setBusy(false)
    if (error) return toast(error.message, 'error')
    toast(`${kind.singular} deleted`)
    setDeleting(null)
    res.reload()
  }

  const columns: Column[] = [
    { header: 'Code', sortKey: kind.codeCol, render: (r) => <button onClick={() => setOpen(r.id)} className="font-mono text-xs font-medium text-brand-700 hover:underline">{r[kind.codeCol] ?? '—'}</button> },
    { header: 'Date', sortKey: kind.dateCol, render: (r) => <span className="whitespace-nowrap">{r[kind.dateCol] ?? '—'}</span> },
    { header: kind.party.noun, render: (r) => <span className="font-medium text-slate-900">{r.party_name ?? '—'}</span> },
    ...(kind.statusCol ? [{ header: 'Status', sortKey: kind.statusCol, render: (r: Row) => <span className="flex flex-wrap gap-1"><Badge tone={r[kind.statusCol!] === 'Final' || r[kind.statusCol!] === 'Received' ? 'blue' : 'slate'}>{r[kind.statusCol!]}</Badge>{r.return_bit === 1 && <Badge tone="amber">Returned</Badge>}</span> } as Column] : []),
    { header: 'Total', sortKey: 'grand_total', align: 'right', render: (r) => <span className="tabular-nums font-medium text-slate-900">{fmtNum(r.grand_total)}</span> },
    { header: kind.payLabel === 'Refund' ? 'Refunded' : 'Paid', sortKey: 'paid_amount', align: 'right', render: (r) => <span className="tabular-nums">{fmtNum(r.paid_amount ?? 0)}</span> },
    { header: 'Due', align: 'right', render: (r) => { const d = Math.max(0, toNum(r.grand_total) - toNum(r.paid_amount)); return <span className={`tabular-nums ${d > 0 ? 'font-medium text-amber-700' : 'text-slate-400'}`}>{fmtNum(d)}</span> } },
    { header: 'Payment', sortKey: 'payment_status', render: (r) => <Badge tone={payTone(r.payment_status)}>{r.payment_status ?? 'Unpaid'}</Badge> },
    { header: 'By', render: (r) => <span className="text-slate-500">{r.created_by ?? '—'}</span> },
    {
      header: 'Actions', align: 'right', render: (r) => {
        const due = toNum(r.grand_total) - toNum(r.paid_amount)
        return (
          <div className="flex justify-end gap-0.5">
            <button onClick={() => setOpen(r.id)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="View" title="View"><Eye className="h-4 w-4" /></button>
            <a href={printPath(kind.id, r.id)} target="_blank" rel="noopener" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Print" title="Print"><Printer className="h-4 w-4" /></a>
            {can(kind.perms.payAdd) && due > 0 && (!kind.statusCol || r[kind.statusCol] !== 'Quotation') && <button onClick={() => setOpen(r.id)} className="rounded-lg p-2 text-slate-400 hover:bg-emerald-50 hover:text-emerald-700" aria-label={`Add ${kind.payLabel.toLowerCase()}`} title={`Add ${kind.payLabel.toLowerCase()}`}><Wallet className="h-4 w-4" /></button>}
            {can(kind.perms.edit) && <Link to={kind.editPath(r.id)} className="rounded-lg p-2 text-slate-400 hover:bg-brand-50 hover:text-brand-700" aria-label="Edit" title="Edit"><Pencil className="h-4 w-4" /></Link>}
            {can(kind.perms.delete) && <button onClick={() => setDeleting(r)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Delete" title="Delete"><Trash2 className="h-4 w-4" /></button>}
          </div>
        )
      },
    },
  ]

  const reset = () => { setPayStatus(''); setFrom(''); setTo(''); setPartyId(null); setPartyLabel('') }
  const filtered = Boolean(payStatus || from || to || partyId)
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={kind.title} subtitle={kind.blurb} actions={can(kind.perms.add) && <Button onClick={() => navigate(kind.newPath)}><Plus className="h-4 w-4" /> {kind.newLabel}</Button>} />
      <DataTable
        res={res} columns={columns} minWidth="60rem" searchPlaceholder={`Search by number, ${kind.party.noun.toLowerCase()}, reference or user…`} empty={`No ${kind.title.toLowerCase()} yet.`}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-52"><AsyncPicker value={partyId} valueLabel={partyLabel} search={searchParties} clearable placeholder={`All ${kind.party.noun.toLowerCase()}s`} onPick={(o) => { setPartyId(o?.id ?? null); setPartyLabel(o?.label ?? ''); res.setPage(0) }} /></div>
            <input type="date" className={`${inputCls} !w-auto`} value={from} onChange={(e) => { setFrom(e.target.value); res.setPage(0) }} aria-label="From date" />
            <input type="date" className={`${inputCls} !w-auto`} value={to} onChange={(e) => { setTo(e.target.value); res.setPage(0) }} aria-label="To date" />
            <select className={`${inputCls} !w-auto`} value={payStatus} onChange={(e) => { setPayStatus(e.target.value); res.setPage(0) }} aria-label="Payment status"><option value="">Any payment</option><option>Paid</option><option>Partial</option><option>Unpaid</option></select>
            {filtered && <button onClick={reset} className="text-sm font-medium text-brand-700 hover:text-brand-800">Clear</button>}
          </div>
        }
      />
      {open != null && <DocumentDetail kind={kind} id={open} onClose={() => setOpen(null)} onChanged={res.reload} />}
      {deleting && <ConfirmDialog title={`Delete ${kind.singular.toLowerCase()}?`} message={<>Delete <b>{deleting[kind.codeCol]}</b>? Its payments are removed and stock and balances are recalculated. {kind.linked ? '' : 'If it has returns you must delete those first.'}</>} busy={busy} onConfirm={remove} onCancel={() => setDeleting(null)} />}
      <span className="hidden">{site.symbol}</span>
    </div>
  )
}
