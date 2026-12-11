import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

export type ThemeChoice = 'light' | 'dark' | 'system'
interface ThemeValue {
  choice: ThemeChoice
  /** What is actually showing right now. */
  resolved: 'light' | 'dark'
  setChoice: (c: ThemeChoice) => void
  /** Pages that are paper (invoices, receipts) call this so they always show in light colours. */
  forceLight: (on: boolean) => void
}

const KEY = 'shukuriyya-theme'
const ThemeContext = createContext<ThemeValue>({ choice: 'light', resolved: 'light', setChoice: () => undefined, forceLight: () => undefined })
export const useTheme = () => useContext(ThemeContext)

const systemDark = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
const stored = (): ThemeChoice => {
  try { const v = localStorage.getItem(KEY); if (v === 'light' || v === 'dark' || v === 'system') return v } catch { /* blocked storage: fall back */ }
  return 'system'
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(stored)
  const [sysDark, setSysDark] = useState(systemDark)
  const [light, setLight] = useState(0)

  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const on = () => setSysDark(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  const wanted: 'light' | 'dark' = choice === 'system' ? (sysDark ? 'dark' : 'light') : choice
  const resolved = light > 0 ? 'light' : wanted

  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolved === 'dark')
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#20262b' : '#137a71')
  }, [resolved])

  const setChoice = useCallback((c: ThemeChoice) => {
    setChoiceState(c)
    try { localStorage.setItem(KEY, c) } catch { /* private window */ }
  }, [])
  const forceLight = useCallback((on: boolean) => setLight((n) => Math.max(0, n + (on ? 1 : -1))), [])

  const value = useMemo(() => ({ choice, resolved: wanted, setChoice, forceLight }), [choice, wanted, setChoice, forceLight])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
