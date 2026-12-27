import type { CaptureAppTheme, ElectronCaptureBridge } from '../shared/types'

declare global {
  interface Window {
    __ELECTRON_CAPTURE_API__?: ElectronCaptureBridge
  }
}

export function getCaptureBridge(): ElectronCaptureBridge {
  const api = window.__ELECTRON_CAPTURE_API__
  if (!api) {
    throw new Error('electron-capture-kit preload bridge is not available')
  }
  return api
}

export function applyCaptureTheme(theme?: CaptureAppTheme): void {
  const root = document.documentElement
  root.classList.remove('dark')
  if (theme === 'dark') {
    root.classList.add('dark')
    root.setAttribute('data-app-theme', 'glass')
    return
  }
  if (theme === 'macaron' || theme === 'tiangong-night' || theme === 'tiangong-jade') {
    root.setAttribute('data-app-theme', theme)
    return
  }
  root.setAttribute('data-app-theme', 'glass')
}
