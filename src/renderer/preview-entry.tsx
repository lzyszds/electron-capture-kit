import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './base.css'
import RecordingPreviewWindow from './RecordingPreviewWindow'

const rootEl = document.getElementById('root')
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <RecordingPreviewWindow />
    </StrictMode>,
  )
}
