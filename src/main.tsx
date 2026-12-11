import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import '@fontsource-variable/inter'
import './index.css'
import App from './App.tsx'
import { ThemeProvider } from './theme/ThemeProvider.tsx'

// Development-only visual preview with sample data (?mock). Dropped from production builds.
if (import.meta.env.DEV && new URLSearchParams(location.search).has('mock')) {
  const { installMockApi } = await import('./dev/mockApi.ts')
  installMockApi()
}

// A screen's file is fetched the first time it is opened. If this tab is older than the latest publish, that file may be gone:
// load the current version once (not in a loop) instead of leaving a broken page.
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault()
  try { if (sessionStorage.getItem('shukuriyya-reloaded') === '1') return; sessionStorage.setItem('shukuriyya-reloaded', '1') } catch { /* private window */ }
  location.reload()
})
window.addEventListener('load', () => setTimeout(() => { try { sessionStorage.removeItem('shukuriyya-reloaded') } catch { /* ignore */ } }, 10_000))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ThemeProvider>
  </StrictMode>,
)
