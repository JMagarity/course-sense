import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './ui/theme.css'
import { App } from './ui/App'
import { watchForOfflineCache } from './course/courseFiles'

// Course files opened before offline mode starts on a first visit are fetched again so they play offline.
watchForOfflineCache()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
