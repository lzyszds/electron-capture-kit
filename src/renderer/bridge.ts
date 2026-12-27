import type { ElectronCaptureBridge, ResolvedCaptureTheme } from '../shared/types'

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

const appliedCustomVarNames = new Set<string>()

export function applyCaptureTheme(theme?: ResolvedCaptureTheme): void {
  const root = document.documentElement
  for (const key of appliedCustomVarNames) {
    root.style.removeProperty(key)
  }
  appliedCustomVarNames.clear()

  if (theme?.mode === 'dark') {
    root.classList.add('dark')
  } else {
    root.classList.remove('dark')
  }

  const setVar = (name: string, value: string) => {
    root.style.setProperty(name, value)
    appliedCustomVarNames.add(name)
  }

  if (theme?.accentColor) {
    const accent = theme.accentColor.trim()
    if (accent) {
      setVar('--cap-accent', accent)
      setVar('--cap-cta-bg', accent)
      setVar('--cap-swatch-ring-out', accent)
      setVar('--cap-scan-line', accent)
      setVar('--eck-cobalt', accent)
    }
  }

  if (theme?.cssVars) {
    for (const [key, value] of Object.entries(theme.cssVars)) {
      if (key.startsWith('--') && typeof value === 'string') {
        setVar(key, value)
      }
    }
  }
}
