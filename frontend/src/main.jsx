import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// One-time fresh start: wipe any previously stored personal data (sessions, libraries,
// reading progress, saved API keys) from this device the first time this build loads.
const FRESH_START_VERSION = 'fresh-start-1'
try {
  window.localStorage.removeItem('folio_google_auth_token')
  window.localStorage.removeItem('folio_google_auth_user')
  if (window.localStorage.getItem('folio_data_version') !== FRESH_START_VERSION) {
    const stale = []
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      if (key && key.toLowerCase().startsWith('folio')) stale.push(key)
    }
    stale.forEach((key) => window.localStorage.removeItem(key))
    window.sessionStorage.clear()
    window.localStorage.setItem('folio_data_version', FRESH_START_VERSION)
  }
} catch {}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
