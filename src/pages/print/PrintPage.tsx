import { useEffect, useRef } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { DOCS, type DocId } from '../docs/docConfigs'
import { useAuth } from '../../auth/useAuth'
import NoAccess from '../NoAccess'
import { Alert, Button } from '../../components/ui'
import { Spinner } from '../../components/Brand'
import { usePrintDoc } from './printData'
import { useTheme } from '../../theme/ThemeProvider'
import { A4Default, A4Format2, A4Format3 } from './A4Layouts'
import Receipt80 from './Receipt80'
import Receipt58 from './Receipt58'

const SLUG: Record<string, DocId> = { sale: 'sale', 'sales-return': 'sales_return', purchase: 'purchase', 'purchase-return': 'purchase_return' }

/** Opens a print page in a hidden frame and prints it, without leaving the screen you are on (used by the POS). */
export function printInFrame(path: string) {
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;'
  f.src = `${path}${path.includes('?') ? '&' : '?'}auto=1&embed=1`
  document.body.appendChild(f)
  setTimeout(() => f.remove(), 120_000)
}

export default function PrintPage() {
  const { doc: slug = '', id = '' } = useParams()
  const docId = SLUG[slug]
  const kind = docId ? DOCS[docId] : null
  const { can } = useAuth()
  if (!kind) return <div className="p-6"><Alert>Unknown document type.</Alert></div>
  if (!can(kind.perms.view, kind.perms.add, kind.perms.edit)) return <NoAccess />
  return <Inner docId={docId} id={Number(id)} />
}

function Inner({ docId, id }: { docId: DocId; id: number }) {
  const [q, setQ] = useSearchParams()
  const navigate = useNavigate()
  const { doc, error } = usePrintDoc(docId, id)
  const printed = useRef(false)
  const { forceLight } = useTheme()
  // paper is always light, whatever theme the screen uses
  useEffect(() => { forceLight(true); return () => forceLight(false) }, [forceLight])
  const embed = q.get('embed') === '1'

  // Which layout: a receipt (sales only) or one of the A4 layouts (default = the one chosen in Site settings).
  // f=pos means "the receipt paper chosen in Settings"; f=80 / f=58 / f=a4 pick a size for this print only.
  const siteFmt = Number(doc?.site.sales_invoice_format_id ?? 1)
  const sitePaper = String(doc?.site.receipt_paper ?? '80mm')
  const f = docId === 'sale' ? q.get('f') : null
  const mode: 'a4' | '80' | '58' = f === '80' || f === '58' ? f : f === 'pos' ? (sitePaper === '58mm' ? '58' : sitePaper === 'a4' ? 'a4' : '80') : 'a4'
  const fmt = docId === 'sale' ? Number(q.get('fmt') ?? siteFmt) : 1
  const choice = mode === 'a4' ? String(fmt) : mode

  // Print automatically once the page (and its pictures) are ready, when asked to.
  useEffect(() => {
    if (!doc || q.get('auto') !== '1' || printed.current) return
    printed.current = true
    const t = setTimeout(async () => {
      await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r }))))
      window.print()
    }, 600)
    return () => { clearTimeout(t); printed.current = false }
  }, [doc, q])

  useEffect(() => {
    if (doc) document.title = `${doc.kind.singular} ${doc.h[doc.kind.codeCol] ?? ''}`
  }, [doc])

  function pick(v: string) {
    const next = new URLSearchParams(q)
    next.delete('auto')
    if (v === '80' || v === '58') { next.set('f', v); next.delete('fmt') } else { next.set('f', 'a4'); next.set('fmt', v) }
    setQ(next, { replace: true })
  }

  return (
    <div className="min-h-full bg-slate-200 print:bg-white">
      <style>{mode === '80' ? '@page { size: 80mm auto; margin: 3mm; }' : mode === '58' ? '@page { size: 58mm auto; margin: 2mm; }' : '@page { size: A4; margin: 10mm; }'}</style>

      {!embed && (
        <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-slate-300 bg-white px-4 py-3">
          <Button variant="secondary" onClick={() => (window.history.length > 1 ? navigate(-1) : window.close())}><ArrowLeft className="h-4 w-4" /> Back</Button>
          <div className="min-w-0 flex-1 text-sm font-semibold text-slate-800">{doc ? `${doc.kind.singular} ${doc.h[doc.kind.codeCol] ?? ''}` : 'Preparing…'}</div>
          {docId === 'sale' && (
            <select value={choice} onChange={(e) => pick(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm" aria-label="Layout">
              <option value="1">A4 · Default</option><option value="2">A4 · Format 2</option><option value="3">A4 · Format 3</option><option value="80">80 mm receipt</option><option value="58">58 mm receipt</option>
            </select>
          )}
          <Button onClick={() => window.print()} disabled={!doc}><Printer className="h-4 w-4" /> Print</Button>
        </div>
      )}

      <div className="p-4 print:p-0">
        {error && <div className="mx-auto max-w-xl"><Alert>{error}</Alert></div>}
        {!doc && !error && <div className="flex justify-center py-20 text-brand-500"><Spinner className="h-8 w-8" /></div>}
        {doc && (
          <div className={`mx-auto bg-white text-black shadow-pop print:shadow-none ${mode === '80' ? 'w-[78mm] p-[3mm] print:w-auto print:p-0' : mode === '58' ? 'w-[52mm] p-[2mm] print:w-auto print:p-0' : 'min-h-[297mm] w-[210mm] p-[10mm] print:min-h-0 print:w-auto print:p-0'}`} style={{ fontFamily: mode !== 'a4' ? 'Arial, sans-serif' : "'Open Sans', Arial, sans-serif" }}>
            {mode === '80' ? <Receipt80 d={doc} /> : mode === '58' ? <Receipt58 d={doc} /> : fmt === 3 ? <A4Format3 d={doc} /> : fmt === 2 ? <A4Format2 d={doc} /> : <A4Default d={doc} />}
          </div>
        )}
      </div>
    </div>
  )
}
