// Applies the saved light/dark choice before the page paints, so there is no white flash in dark mode.
// (Only the staff system uses dark mode; the public landing page is always light.)
try {
  var t = localStorage.getItem('shukuriyya-theme') || 'system'
  if (t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark')
} catch (e) { /* storage blocked: stay light */ }
