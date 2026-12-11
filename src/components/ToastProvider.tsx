import { useCallback, useState, type ReactNode } from 'react'
import { CheckCircle2, XCircle } from 'lucide-react'
import { ToastContext, type ToastTone } from './toast'

interface Item { id: number; message: string; tone: ToastTone }

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([])
  const notify = useCallback((message: string, tone: ToastTone = 'success') => {
    const id = Date.now() + Math.random()
    setItems((l) => [...l, { id, message, tone }])
    setTimeout(() => setItems((l) => l.filter((i) => i.id !== id)), tone === 'error' ? 7000 : 3500)
  }, [])

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="no-print pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className="pointer-events-auto flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-pop">
            {i.tone === 'success' ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" /> : <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />}
            <span className="text-slate-700">{i.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
