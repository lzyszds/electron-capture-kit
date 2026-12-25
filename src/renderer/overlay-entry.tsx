import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './base.css'
import CaptureOverlay from './CaptureOverlay'

const rootEl = document.getElementById('root')
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <CaptureOverlay />
    </StrictMode>,
  )
}
