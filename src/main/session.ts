import { randomUUID } from 'node:crypto'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  nativeImage,
  screen,
  shell,
  systemPreferences,
  type WebContents,
} from 'electron'
import { grabDisplayAtCursor } from './grab'
import {
  clearCaptureProtocolSession,
  getCaptureProtocolScheme,
  setCaptureProtocolSession,
} from './protocol'
import type {
  CaptureAppTheme,
  CaptureDestination,
  CaptureOverlaySession,
  CapturePhase,
  CaptureResult,
  CaptureWindowRect,
  DisplayShot,
} from '../shared/types'

export interface CaptureSessionDeps {
  preloadPath: string
  overlayHtmlPath: string
  appName?: string
  ocrEnabled?: boolean
  translateEnabled?: boolean
  applyNonActivating?: (handle: Buffer) => void
  disableWindowAnimation?: (handle: Buffer) => void
  prepareNonActivatingPanel?: (handle: Buffer) => void
  showNonActivatingPanel?: (handle: Buffer) => void
  listVisibleWindows?: () => CaptureWindowRect[]
  getAppTheme?: () => CaptureAppTheme
  onCapture?: (result: CaptureResult) => boolean | void | Promise<boolean | void>
  onCancel?: (reason: string) => void
  logger?: (...args: unknown[]) => void
}

interface ActiveSession {
  id: string
  destination: CaptureDestination
  phase: CapturePhase
  shot: DisplayShot
  windows: CaptureWindowRect[]
  window: BrowserWindow
  loadTimer: ReturnType<typeof setTimeout>
}

const OVERLAY_LOAD_TIMEOUT_MS = 10_000

export class CaptureSessionController {
  private active: ActiveSession | null = null
  private overlayWindow: BrowserWindow | null = null
  private overlayLoaded = false
  private opening = false
  private quitting = false

  constructor(private readonly deps: CaptureSessionDeps) {}

  warmUp(): void {
    if (this.quitting) return
    if (process.platform !== 'darwin' && process.platform !== 'win32') return
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) return
    const display = screen.getPrimaryDisplay()
    this.ensureOverlayWindow(display.bounds)
  }

  setQuitting(value: boolean): void {
    this.quitting = value
    if (value) {
      this.cancel('应用退出')
      this.destroyOverlayWindow()
    }
  }

  getWindow(): BrowserWindow | null {
    const window = this.active?.window ?? this.overlayWindow
    return window && !window.isDestroyed() ? window : null
  }

  async open(destination: CaptureDestination = 'screenshot'): Promise<void> {
    if (this.opening || this.active || this.quitting) return
    this.opening = true
    try {
      if (process.platform !== 'darwin' && process.platform !== 'win32') {
        throw new Error('截图仅支持 macOS 和 Windows')
      }
      if (!(await this.ensureScreenPermission())) return
      const shot = await grabDisplayAtCursor()
      const windows = this.collectDisplayWindows(shot.bounds)
      const sessionId = randomUUID()
      const window = this.ensureOverlayWindow(shot.bounds)
      window.setBounds(shot.bounds, false)
      const loadTimer = setTimeout(() => {
        this.fail(new Error('截图界面加载超时，请重试'))
      }, OVERLAY_LOAD_TIMEOUT_MS)
      this.active = {
        id: sessionId,
        destination,
        phase: 'preparing',
        shot,
        windows,
        window,
        loadTimer,
      }
      setCaptureProtocolSession(sessionId, [shot])
      if (process.platform === 'darwin' && this.deps.prepareNonActivatingPanel) {
        try {
          this.deps.prepareNonActivatingPanel(window.getNativeWindowHandle())
        } catch {
          /* 原生预备方法不可用时静默跳过 */
        }
      }
      if (this.overlayLoaded) {
        window.webContents.send('capture:session', this.buildOverlayPayload(this.active))
      }
    } catch (error) {
      this.deps.logger?.('[electron-capture-kit] open failed:', error)
      if (!this.quitting) {
        await dialog.showMessageBox({
          type: 'error',
          message: '截图失败',
          detail: error instanceof Error ? error.message : String(error),
        })
      }
    } finally {
      this.opening = false
    }
  }

  markReady(sender: WebContents, sessionId: string): void {
    const active = this.active
    if (!active || active.id !== sessionId || active.window.webContents !== sender) return
    if (active.phase !== 'preparing') return
    active.phase = 'selecting'
    clearTimeout(active.loadTimer)
    if (active.window.isDestroyed()) return
    if (process.platform === 'darwin' && this.deps.showNonActivatingPanel) {
      try {
        this.deps.showNonActivatingPanel(active.window.getNativeWindowHandle())
        return
      } catch {
        /* 原生方法不可用时退回 Electron 标准展示路径 */
      }
    }
    active.window.show()
    active.window.focus()
    active.window.moveTop()
  }

  async commit(
    sender: WebContents,
    sessionId: string,
    payload: ArrayBuffer,
    destination?: CaptureDestination,
  ): Promise<void> {
    const active = this.active
    if (!active || active.id !== sessionId || active.window.webContents !== sender) return
    if (active.phase !== 'selecting') return
    active.phase = 'delivering'
    const png = Buffer.from(payload)
    const targetDestination = destination ?? active.destination
    this.teardown(active)
    try {
      const handled = await this.deps.onCapture?.({ png, destination: targetDestination })
      if (!handled && targetDestination === 'screenshot') {
        const img = nativeImage.createFromBuffer(png)
        if (!img.isEmpty()) {
          clipboard.writeImage(img)
        }
      }
    } catch (error) {
      this.deps.logger?.('[electron-capture-kit] deliver failed:', error)
      if (!this.quitting) {
        await dialog.showMessageBox({
          type: 'error',
          message: '截图交付失败',
          detail: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }

  getSessionId(): string | null {
    return this.active?.id ?? null
  }

  sendSession(sender: WebContents): void {
    const active = this.active
    if (!active || active.window.webContents !== sender || active.window.isDestroyed()) return
    sender.send('capture:session', this.buildOverlayPayload(active))
  }

  cancel(reason = '用户取消', sessionId?: string): void {
    const active = this.active
    if (!active || (sessionId && active.id !== sessionId)) return
    active.phase = 'cancelled'
    this.teardown(active)
    this.deps.onCancel?.(reason)
  }

  dispose(): void {
    this.setQuitting(true)
  }

  private collectDisplayWindows(bounds: Electron.Rectangle): CaptureWindowRect[] {
    if (process.platform !== 'darwin' || !this.deps.listVisibleWindows) return []
    try {
      const raw = this.deps.listVisibleWindows()
      const clipped: CaptureWindowRect[] = []
      for (const item of raw) {
        const left = Math.max(0, item.x - bounds.x)
        const top = Math.max(0, item.y - bounds.y)
        const right = Math.min(bounds.width, item.x + item.width - bounds.x)
        const bottom = Math.min(bounds.height, item.y + item.height - bounds.y)
        const width = right - left
        const height = bottom - top
        if (width >= 24 && height >= 24) {
          clipped.push({
            x: Math.round(left),
            y: Math.round(top),
            width: Math.round(width),
            height: Math.round(height),
            title: item.title || '',
          })
        }
      }
      return clipped
    } catch {
      return []
    }
  }

  private buildOverlayPayload(active: ActiveSession): CaptureOverlaySession {
    const scheme = getCaptureProtocolScheme()
    return {
      sessionId: active.id,
      displayId: active.shot.displayId,
      bounds: active.shot.bounds,
      imageWidth: active.shot.imageWidth,
      imageHeight: active.shot.imageHeight,
      shotUrl: `${scheme}://${active.id}/${active.shot.displayId}.png`,
      windows: active.windows,
      appTheme: this.deps.getAppTheme?.() ?? 'glass',
      ocrEnabled: Boolean(this.deps.ocrEnabled),
      translateEnabled: Boolean(this.deps.translateEnabled),
    }
  }

  private teardown(active: ActiveSession, destroy = false): void {
    clearTimeout(active.loadTimer)
    clearCaptureProtocolSession(active.id)
    if (this.active?.id === active.id) this.active = null
    if (active.window.isDestroyed()) return
    if (destroy || this.quitting) {
      this.destroyOverlayWindow()
      return
    }
    active.window.setIgnoreMouseEvents(false)
    active.window.setContentProtection(false)
    active.window.setOpacity(0)
    active.window.hide()
    active.window.webContents.send('capture:session', null)
  }

  private destroyOverlayWindow(): void {
    const window = this.overlayWindow
    this.overlayWindow = null
    this.overlayLoaded = false
    if (window && !window.isDestroyed()) {
      window.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true })
      window.hide()
      window.destroy()
    }
  }

  private fail(error: Error): void {
    const active = this.active
    if (!active) return
    active.phase = 'failed'
    this.teardown(active, true)
    if (!this.quitting) {
      void dialog.showMessageBox({
        type: 'error',
        message: '截图界面加载失败',
        detail: error.message,
      })
    }
  }

  private ensureOverlayWindow(bounds: Electron.Rectangle): BrowserWindow {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return this.overlayWindow
    }
    const useNonActivatingPanel = process.platform === 'darwin' && Boolean(this.deps.applyNonActivating)
    const window = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      frame: false,
      ...(useNonActivatingPanel ? { type: 'panel' as const } : {}),
      transparent: true,
      paintWhenInitiallyHidden: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: true,
      hasShadow: false,
      enableLargerThanScreen: true,
      roundedCorners: false,
      acceptFirstMouse: true,
      autoHideMenuBar: true,
      useContentSize: true,
      show: false,
      webPreferences: {
        preload: this.deps.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false,
      },
    })
    if (process.platform === 'darwin') {
      const handle = window.getNativeWindowHandle()
      if (useNonActivatingPanel) {
        try {
          this.deps.applyNonActivating?.(handle)
        } catch {
          /* 原生组件不可用时退回普通置顶窗 */
        }
      }
      try {
        this.deps.disableWindowAnimation?.(handle)
      } catch {
        /* 原生组件不可用时静默降级 */
      }
    }
    window.setAlwaysOnTop(true, 'screen-saver', 1)
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    })
    this.overlayWindow = window
    this.overlayLoaded = false
    this.attachOverlayWindowListeners(window)
    void window.loadFile(this.deps.overlayHtmlPath).catch((error) => {
      this.fail(error instanceof Error ? error : new Error(String(error)))
    })
    return window
  }

  private attachOverlayWindowListeners(window: BrowserWindow): void {
    window.on('closed', () => {
      if (this.overlayWindow === window) {
        this.overlayWindow = null
        this.overlayLoaded = false
      }
      if (this.active?.window === window) this.cancel('遮罩窗口关闭', this.active.id)
    })
    window.webContents.on('render-process-gone', () => {
      if (this.overlayWindow === window) {
        this.overlayWindow = null
        this.overlayLoaded = false
      }
      if (this.active?.window === window) this.fail(new Error('截图渲染进程已退出'))
    })
    window.webContents.on('did-finish-load', () => {
      if (this.overlayWindow !== window || window.isDestroyed()) return
      this.overlayLoaded = true
      const active = this.active
      if (!active || active.window !== window) return
      window.webContents.send('capture:session', this.buildOverlayPayload(active))
    })
  }

  private async ensureScreenPermission(): Promise<boolean> {
    if (process.platform !== 'darwin') return true
    const status = systemPreferences.getMediaAccessStatus('screen')
    if (status === 'granted') return true
    if (status === 'denied' || status === 'restricted') {
      const locked = status === 'restricted'
      const displayName = this.deps.appName || app.getName() || '本应用'
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        message: '需要「屏幕录制」权限才能截图',
        detail: locked
          ? '当前系统策略限制了屏幕录制权限，无法授权。'
          : `请在系统设置 → 隐私与安全性 → 屏幕录制里勾选 ${displayName}，然后重试。`,
        buttons: locked ? ['知道了'] : ['打开设置', '取消'],
        defaultId: 0,
        cancelId: locked ? 0 : 1,
      })
      if (!locked && response === 0) {
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
      }
      return false
    }
    return true
  }
}
