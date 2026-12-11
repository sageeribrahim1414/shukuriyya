import { Hammer } from 'lucide-react'

const PHASES: Record<number, string> = {
  1: 'Users, roles and permissions',
  2: 'Items, customers, suppliers and settings',
  3: 'Sales, POS, purchases, returns, payments and expenses',
  4: 'Reports and the dashboard',
  5: 'Printing: A4 invoices, 80 mm receipts and labels',
  6: 'SMS, CSV import and remaining pages',
}

export default function Placeholder({ title, phase }: { title: string; phase: number }) {
  return (
    <div className="mx-auto mt-10 max-w-lg rounded-[var(--radius-card)] bg-white p-8 text-center shadow-card">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600">
        <Hammer className="h-6 w-6" />
      </div>
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      <p className="mt-2 text-sm text-slate-500">
        This page is being built{phase ? <> in <span className="font-medium text-slate-700">Phase {phase}</span>: {PHASES[phase]}</> : ''}. Your data is already safely stored and waiting.
      </p>
    </div>
  )
}
