import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// Rename migration (Folio -> Flow): copy any legacy `folio_*` browser-storage keys to `flow_*`
// BEFORE anything else runs, so existing Library, Continue Reading, and saved settings carry over.
// The legacy `folio_data_version` marker is copied too, which keeps the one-time wipe below from running.
function migrateLegacyStorageKeys(storage) {
  const legacy = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key && key.startsWith('folio_')) legacy.push(key)
  }
  legacy.forEach((oldKey) => {
    const newKey = 'flow_' + oldKey.slice('folio_'.length)
    if (storage.getItem(newKey) === null) {
      storage.setItem(newKey, storage.getItem(oldKey))
    }
    storage.removeItem(oldKey)
  })
}
try {
  migrateLegacyStorageKeys(window.localStorage)
  migrateLegacyStorageKeys(window.sessionStorage)
} catch {}

// One-time fresh start: wipe any previously stored personal data (sessions, libraries,
// reading progress, saved API keys) from this device the first time this build loads.
const FRESH_START_VERSION = 'fresh-start-1'
try {
  window.localStorage.removeItem('flow_google_auth_token')
  window.localStorage.removeItem('flow_google_auth_user')
  if (window.localStorage.getItem('flow_data_version') !== FRESH_START_VERSION) {
    const stale = []
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      if (key && key.toLowerCase().startsWith('flow')) stale.push(key)
    }
    stale.forEach((key) => window.localStorage.removeItem(key))
    window.sessionStorage.clear()
    window.localStorage.setItem('flow_data_version', FRESH_START_VERSION)
  }
} catch {}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
