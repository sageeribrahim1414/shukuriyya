import { useState } from 'react'
import { useBrand } from '../landing/publicInfo'

/**
 * The company logo, in a soft rounded frame: the picture uploaded under Settings > Company Profile, or a neutral placeholder
 * until one is uploaded. `large` picks the sharper placeholder file for big uses. While the company's details are still
 * arriving for the very first time on a device it shows an empty frame, so a placeholder never flashes before the real logo.
 */
export function BrandMark({ className = 'h-9 w-9', large }: { className?: string; large?: boolean }) {
  const { logo, name, ready } = useBrand()
  const [broken, setBroken] = useState<string | null>(null)
  const frame = `${className} shrink-0 rounded-[22%] shadow-sm ring-1 ring-black/5`
  if (logo && broken !== logo) {
    return <img src={logo} alt={name} className={`${frame} bg-white object-contain p-[5%]`} draggable={false} onError={() => setBroken(logo)} />
  }
  if (!ready) return <span className={`${frame} bg-slate-200/70 dark:bg-white/10`} aria-hidden="true" />
  return <img src={large ? '/logo.webp' : '/logo-sm.webp'} alt={name} className={`${frame} object-cover`} draggable={false} />
}

export function Spinner({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-label="Loading">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.2" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function FullScreenLoader() {
  return (
    <div className="flex h-full items-center justify-center text-brand-500">
      <Spinner className="h-8 w-8" />
    </div>
  )
}
