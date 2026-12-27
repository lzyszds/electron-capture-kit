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
  type Display,
  type WebContents,
} from 'electron'
import { grabDisplayAtCursor, grabDisplayById, type CustomGrabDisplay } from './grab'
import {
  clearCaptureProtocolSession,
  getCaptureProtocolScheme,
  setCaptureProtocolSession,
} from './protocol'
import {
  formatCaptureMessage,
  resolveCaptureMessages,
  type CaptureLocale,
  type CaptureMessages,
} from '../shared/i18n'
import type {
  CaptureDestination,
  CaptureOverlaySession,
  CapturePhase,
  CaptureResult,
  CaptureWindowRect,
  DisplayShot,
  ResolvedCaptureTheme,
} from '../shared/types'

export interface CaptureSessionDeps {
  preloadPath: string
  overlayHtmlPath: string
  appName?: string
  ocrEnabled?: boolean
  inlineTranslateEnabled?: boolean
  translateEnabled?: boolean
  getMainWindow?: () => BrowserWindow | null
  getHideMainWindow?: () => boolean
  setHideMainWindow?: (enabled: boolean) => void
  hideMainWindow?: (win: BrowserWindow) => boolean | void | Promise<boolean | void>
  restoreMainWindow?: (win: BrowserWindow) => void | Promise<void>
  ensurePermission?: () => boolean | Promise<boolean>
  grabDisplay?: CustomGrabDisplay
  applyNonActivating?: (handle: Buffer) => void
  disableWindowAnimation?: (handle: Buffer) => void
  prepareNonActivatingPanel?: (handle: Buffer) => void
  showNonActivatingPanel?: (handle: Buffer) => void
  listVisibleWindows?: () => CaptureWindowRect[] | Promise<CaptureWindowRect[]>
  getTheme?: () => ResolvedCaptureTheme
  getI18n?: () => { locale: CaptureLocale; messages: CaptureMessages }
  onCapture?: (result: CaptureResult) => boolean | void | Promise<boolean | void>
  onCancel?: (reason: string) => void
  logger?: (...args: unknown[]) => void
}

interface ActiveSession {
  id: string
  destination: CaptureDestination
  phase: CapturePhase
  shot: DisplayShot
  shotRev: number
  windows: CaptureWindowRect[]
  window: BrowserWindow
  loadTimer: ReturnType<typeof setTimeout>
  mainWindowHiddenByCapture: boolean
  locale: CaptureLocale
  messages: CaptureMessages
}

const OVERLAY_LOAD_TIMEOUT_MS = 10_000
const HIDE_MAIN_SETTLE_MS = 90

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class CaptureSessionController {
  private active: ActiveSession | null = null
  private overlayWindow: BrowserWindow | null = null
  private overlayLoaded = false
  private opening = false
  private togglingHideMain = false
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

  private readI18n(): { locale: CaptureLocale; messages: CaptureMessages } {
    if (this.deps.getI18n) return this.deps.getI18n()
    return { locale: 'zh-CN', messages: resolveCaptureMessages('zh-CN') }
  }

  private async hideHostMainWindow(win: BrowserWindow): Promise<boolean> {
    if (this.deps.hideMainWindow) {
      const result = await this.deps.hideMainWindow(win)
      return result !== false
    }
    if (!win.isVisible()) return false
    win.hide()
    return true
  }

  private async restoreHostMainWindow(win: BrowserWindow): Promise<void> {
    if (this.deps.restoreMainWindow) {
      await this.deps.restoreMainWindow(win)
      return
    }
    if (!win.isVisible()) {
      win.showInactive()
    }
  }

  async open(destination: CaptureDestination = 'screenshot'): Promise<void> {
    if (this.opening || this.active || this.quitting) return
    this.opening = true
    const i18n = this.readI18n()
    try {
      if (process.platform !== 'darwin' && process.platform !== 'win32') {
        throw new Error(i18n.messages['error.unsupportedPlatform'])
      }
      if (!(await this.ensureScreenPermission(i18n.messages))) return
      let mainWindowHiddenByCapture = false
      if (this.deps.getHideMainWindow?.()) {
        const mainWin = this.deps.getMainWindow?.()
        if (mainWin && !mainWin.isDestroyed()) {
          mainWindowHiddenByCapture = await this.hideHostMainWindow(mainWin)
          if (mainWindowHiddenByCapture) {
            // 给 WindowServer / DWM 一帧时间将主窗口从合成帧移除，避免截进底图
            await waitMs(HIDE_MAIN_SETTLE_MS)
          }
        }
      }
      const shot = await grabDisplayAtCursor(this.deps.grabDisplay)
      const windows = await this.collectDisplayWindows(shot.bounds)
      const sessionId = randomUUID()
      const window = this.ensureOverlayWindow(shot.bounds)
      this.applyOverlayBounds(window, shot.bounds)
      const loadTimer = setTimeout(() => {
        this.fail(new Error(i18n.messages['error.overlayTimeout']))
      }, OVERLAY_LOAD_TIMEOUT_MS)
      this.active = {
        id: sessionId,
        destination,
        phase: 'preparing',
        shot,
        shotRev: 0,
        windows,
        window,
        loadTimer,
        mainWindowHiddenByCapture,
        locale: i18n.locale,
        messages: i18n.messages,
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
          message: i18n.messages['error.captureFailedTitle'],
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
    /*
     * 非 macOS 原生路径（Windows 与 macOS 降级路径）必须在 show 前恢复不透明度：
     * 否则一旦窗口之前被设为 opacity=0，第二次复用 show() 后窗口仍完全不可见。
     */
    active.window.setOpacity(1)
    active.window.setAlwaysOnTop(true, 'screen-saver', 1)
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
          message: active.messages['error.deliverFailedTitle'],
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

  async setHideMainWindow(sender: WebContents, enabled: boolean): Promise<boolean> {
    const next = Boolean(enabled)
    this.deps.setHideMainWindow?.(next)

    const active = this.active
    if (!active || active.window.webContents !== sender || active.window.isDestroyed()) {
      return next
    }
    if (active.phase !== 'selecting' || this.togglingHideMain) {
      return next
    }

    this.togglingHideMain = true
    try {
      const mainWin = this.deps.getMainWindow?.()
      let changedVisibility = false

      if (next) {
        if (mainWin && !mainWin.isDestroyed()) {
          const hid = await this.hideHostMainWindow(mainWin)
          if (hid) {
            active.mainWindowHiddenByCapture = true
            changedVisibility = true
          }
        }
      } else if (active.mainWindowHiddenByCapture) {
        if (mainWin && !mainWin.isDestroyed()) {
          await this.restoreHostMainWindow(mainWin)
          changedVisibility = true
        }
        active.mainWindowHiddenByCapture = false
      }

      if (changedVisibility) {
        active.window.setContentProtection(true)
        try {
          await waitMs(HIDE_MAIN_SETTLE_MS)
          if (this.active?.id !== active.id || active.window.isDestroyed()) return next
          const nextShot = await grabDisplayById(active.shot.displayId, this.deps.grabDisplay)
          if (this.active?.id !== active.id || active.window.isDestroyed()) return next
          active.shot = nextShot
          active.shotRev += 1
          active.windows = await this.collectDisplayWindows(nextShot.bounds)
          setCaptureProtocolSession(active.id, [nextShot])
        } finally {
          if (!active.window.isDestroyed()) {
            active.window.setContentProtection(false)
          }
        }
      }

      if (this.active?.id === active.id && !active.window.isDestroyed()) {
        active.window.webContents.send('capture:session', this.buildOverlayPayload(active))
      }
      return next
    } finally {
      this.togglingHideMain = false
    }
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

  private async collectDisplayWindows(bounds: Electron.Rectangle): Promise<CaptureWindowRect[]> {
    if (!this.deps.listVisibleWindows) return []
    try {
      const raw = await this.deps.listVisibleWindows()
      if (!Array.isArray(raw)) return []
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
    const revSuffix = active.shotRev > 0 ? `?r=${active.shotRev}` : ''
    return {
      sessionId: active.id,
      displayId: active.shot.displayId,
      bounds: active.shot.bounds,
      imageWidth: active.shot.imageWidth,
      imageHeight: active.shot.imageHeight,
      shotUrl: `${scheme}://${active.id}/${active.shot.displayId}.png${revSuffix}`,
      windows: active.windows,
      theme: this.deps.getTheme?.() ?? { mode: 'light' },
      locale: active.locale,
      messages: active.messages,
      hideMainWindow: Boolean(this.deps.getHideMainWindow?.()),
      canHideMainWindow: Boolean(this.deps.getMainWindow),
      ocrEnabled: Boolean(this.deps.ocrEnabled),
      inlineTranslateEnabled: Boolean(this.deps.inlineTranslateEnabled),
      translateEnabled: Boolean(this.deps.translateEnabled),
    }
  }

  private teardown(active: ActiveSession, destroy = false): void {
    clearTimeout(active.loadTimer)
    clearCaptureProtocolSession(active.id)
    const shouldRestoreMain = active.mainWindowHiddenByCapture && !this.quitting
    active.mainWindowHiddenByCapture = false
    if (this.active?.id === active.id) this.active = null
    if (!active.window.isDestroyed()) {
      if (destroy || this.quitting) {
        this.destroyOverlayWindow()
      } else {
        active.window.setIgnoreMouseEvents(false)
        active.window.setContentProtection(false)
        // 仅 macOS 在隐藏前先置透明以配合 nonactivatingPanel 避免淡出残影；
        // Windows 上不改全局 opacity，避免 DWM 分层窗口透明态残留导致二次打开隐身。
        if (process.platform === 'darwin') {
          active.window.setOpacity(0)
        }
        active.window.hide()
        active.window.webContents.send('capture:session', null)
      }
    }
    if (shouldRestoreMain) {
      const mainWin = this.deps.getMainWindow?.()
      if (mainWin && !mainWin.isDestroyed()) {
        void this.restoreHostMainWindow(mainWin)
      }
    }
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
        message: active.messages['error.overlayLoadFailedTitle'],
        detail: error.message,
      })
    }
  }

  private applyOverlayBounds(window: BrowserWindow, bounds: Electron.Rectangle): void {
    if (process.platform === 'win32') {
      window.setResizable(true)
      window.setBounds(bounds, false)
      window.setResizable(false)
      return
    }
    window.setBounds(bounds, false)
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
      if (this.active?.window === window) {
        this.fail(new Error(this.active.messages['error.rendererGone']))
      }
    })
    window.webContents.on('did-finish-load', () => {
      if (this.overlayWindow !== window || window.isDestroyed()) return
      this.overlayLoaded = true
      const active = this.active
      if (!active || active.window !== window) return
      window.webContents.send('capture:session', this.buildOverlayPayload(active))
    })
  }

  private async ensureScreenPermission(messages: CaptureMessages): Promise<boolean> {
    if (this.deps.ensurePermission) {
      return Boolean(await this.deps.ensurePermission())
    }
    if (process.platform !== 'darwin') return true
    const status = systemPreferences.getMediaAccessStatus('screen')
    if (status === 'granted') return true
    if (status === 'denied' || status === 'restricted') {
      const locked = status === 'restricted'
      const displayName = this.deps.appName || app.getName() || 'App'
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        message: messages['permission.screenTitle'],
        detail: locked
          ? messages['permission.screenRestricted']
          : formatCaptureMessage(messages['permission.screenDenied'], { appName: displayName }),
        buttons: locked
          ? [messages['permission.gotIt']]
          : [messages['permission.openSettings'], messages['common.cancel']],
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
