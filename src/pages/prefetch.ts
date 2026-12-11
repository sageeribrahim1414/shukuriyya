// While the person is looking at the first screen, quietly fetch the screens they will most likely open next,
// so clicking them is instant. Runs only when the browser is idle and the connection is not in "save data" mode.
export function prefetchLikelyPages() {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } }
  if (nav.connection?.saveData) return
  const run = () => {
    void import('./Dashboard')
    void import('./pos/Pos')
    void import('./docs/DocRoute')
    void import('./items/Items')
    void import('./contacts/pages')
    void import('./reports/ReportPage')
  }
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback
  if (ric) ric(run, { timeout: 4000 }); else setTimeout(run, 2500)
}
