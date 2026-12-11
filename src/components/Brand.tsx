/** The Shukuriyya logo, in a soft rounded frame. `size` picks the sharper large file for big uses. */
export function BrandMark({ className = 'h-9 w-9', large }: { className?: string; large?: boolean }) {
  return (
    <img
      src={large ? '/logo.webp' : '/logo-sm.webp'}
      alt="Shukuriyya"
      className={`${className} shrink-0 rounded-[22%] object-cover shadow-sm ring-1 ring-black/5`}
      draggable={false}
    />
  )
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
