import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ImageOff, Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useResource, type Row } from '../../lib/useResource'
import { useLookups, nameById } from '../../lib/useLookups'
import { useAuth } from '../../auth/useAuth'
import { useToast } from '../../components/toast'
import { DataTable, StatusSwitch, type Column } from '../../components/DataTable'
import { Badge, Button, ConfirmDialog, PageHeader } from '../../components/ui'

const money = (v: unknown) => (v == null || v === '' ? '—' : Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const qty = (v: unknown) => (v == null ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }))

export default function Items() {
  const { can } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const lookups = useLookups()
  const [category, setCategory] = useState('')
  const res = useResource({
    table: 'db_items', searchCols: ['item_name', 'item_code', 'custom_barcode', 'sku'], order: { col: 'id', asc: false },
    filters: category ? { category_id: Number(category) } : undefined,
  })
  const [deleting, setDeleting] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)

  async function setStatus(r: Row, on: boolean) {
    const { error } = await supabase.from('db_items').update({ status: on ? 1 : 0 }).eq('id', r.id)
    if (error) return toast(error.message, 'error')
    res.reload()
  }

  async function remove() {
    if (!deleting) return
    setBusy(true)
    const { error, count } = await supabase.from('db_items').delete({ count: 'exact' }).eq('id', deleting.id)
    setBusy(false)
    if (error) return toast(error.message, 'error')
    if (!count) return toast("That item couldn't be deleted.", 'error')
    toast('Item deleted')
    setDeleting(null)
    res.reload()
  }

  const columns: Column[] = [
    {
      header: 'Item', sortKey: 'item_name', render: (r) => (
        <div className="flex items-center gap-3">
          {r.item_image
            ? <img src={r.item_image} alt="" className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 object-cover" loading="lazy" />
            : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400"><ImageOff className="h-4 w-4" /></span>}
          <div className="min-w-0">
            <p className="truncate font-medium text-slate-900">{r.item_name}</p>
            <p className="font-mono text-xs text-slate-500">{r.item_code}{r.custom_barcode ? ` · ${r.custom_barcode}` : ''}</p>
          </div>
        </div>
      ),
    },
    { header: 'Category', render: (r) => <span className="text-slate-600">{nameById(lookups.categories, r.category_id, 'category_name') ?? '—'}</span> },
    { header: 'Unit', render: (r) => <span className="text-slate-600">{nameById(lookups.units, r.unit_id, 'unit_name') ?? '—'}</span> },
    { header: 'Purchase price', sortKey: 'purchase_price', align: 'right', render: (r) => <span className="tabular-nums">{money(r.purchase_price)}</span> },
    { header: 'Sales price', sortKey: 'final_price', align: 'right', render: (r) => <span className="tabular-nums font-medium text-slate-900">{money(r.final_price)}</span> },
    {
      header: 'Stock', sortKey: 'stock', align: 'right', render: (r) => {
        const low = Number(r.stock ?? 0) <= Number(r.alert_qty ?? 0) && Number(r.alert_qty ?? 0) > 0
        return <span className={`tabular-nums ${Number(r.stock) < 0 ? 'font-medium text-red-600' : ''}`}>{qty(r.stock)} {low && <Badge tone="amber">Low</Badge>}</span>
      },
    },
    {
      header: 'Status', sortKey: 'status', render: (r) => (
        <div className="flex items-center gap-2">
          <StatusSwitch on={r.status !== 0} disabled={!can('items_edit')} label="Toggle item status" onChange={(v) => setStatus(r, v)} />
          <span className="text-xs text-slate-500">{r.status !== 0 ? 'Active' : 'Inactive'}</span>
        </div>
      ),
    },
    {
      header: 'Actions', align: 'right', render: (r) => (
        <div className="flex justify-end gap-1">
          {can('items_edit') && <Link to={`/items/${r.id}`} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><Pencil className="h-4 w-4" /> Edit</Link>}
          {can('items_delete') && <button onClick={() => setDeleting(r)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Delete item"><Trash2 className="h-4 w-4" /></button>}
        </div>
      ),
    },
  ]

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Items" subtitle="Everything you sell, with prices and live stock." actions={can('items_add') && <Button onClick={() => navigate('/items/new')}><Plus className="h-4 w-4" /> New item</Button>} />
      <DataTable
        res={res}
        columns={columns}
        searchPlaceholder="Search by name, code, barcode or SKU…"
        empty="No items yet."
        minWidth="56rem"
        toolbar={
          <select value={category} onChange={(e) => { setCategory(e.target.value); res.setPage(0) }} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-400 focus:ring-4 focus:ring-brand-100" aria-label="Filter by category">
            <option value="">All categories</option>
            {lookups.categories.map((c) => <option key={c.id} value={c.id}>{c.category_name}</option>)}
          </select>
        }
      />
      {deleting && (
        <ConfirmDialog title="Delete item?" message={<>Delete <b>{deleting.item_name}</b>? An item that appears on any sale or purchase can't be deleted. Set it to Inactive instead.</>} busy={busy} onConfirm={remove} onCancel={() => setDeleting(null)} />
      )}
    </div>
  )
}
