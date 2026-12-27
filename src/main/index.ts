import path from 'node:path'
import { app, nativeTheme } from 'electron'
import { registerCaptureIpc } from './ipc'
import { loadNativeCaptureAddon } from './nativeBridge'
import { closeAllPinnedCaptureWindows, openPinnedCaptureWindow, type PinCapturePayload } from './pin'
import {
  DEFAULT_CAPTURE_PROTOCOL_SCHEME,
  installCaptureProtocolHandler,
  registerCaptureProtocol,
} from './protocol'
import { closeRecordingPreviewWindow } from './recordingPreview'
import { CaptureSessionController } from './session'
import {
  createCaptureTranslator,
  EN_MESSAGES,
  formatCaptureMessage,
  getRegisteredCaptureLocales,
  normalizeBuiltInLocale,
  registerCaptureLocale,
  registerCaptureLocales,
  resolveCaptureMessages,
  unregisterCaptureLocale,
  ZH_CN_MESSAGES,
} from '../shared/i18n'
import type {
  CaptureDestination,
  CaptureKitOptions,
  CaptureLocale,
  CaptureLocalePack,
  CaptureMessages,
  CaptureSettingsStore,
  CaptureStyleSettings,
  CaptureThemeConfig,
  ResolvedCaptureTheme,
} from '../shared/types'

export { registerCaptureProtocol, DEFAULT_CAPTURE_PROTOCOL_SCHEME }
export { openPinnedCaptureWindow, closeAllPinnedCaptureWindows, type PinCapturePayload }
export {
  ZH_CN_MESSAGES,
  EN_MESSAGES,
  registerCaptureLocale,
  registerCaptureLocales,
  unregisterCaptureLocale,
  getRegisteredCaptureLocales,
  normalizeBuiltInLocale,
  resolveCaptureMessages,
  formatCaptureMessage,
  createCaptureTranslator,
}
export * from '../shared/types'

export interface ScreenCaptureKit {
  /** 后台预热遮罩窗口，消除首次唤起的冷启动延迟 */
  warmUp: () => void
  /** 打开全屏截图/录屏/长截图遮罩 */
  open: (destination?: CaptureDestination) => Promise<void>
  /** 主动取消当前正在进行的截图会话 */
  cancel: (reason?: string) => void
  /** 关闭所有置顶贴图窗 */
  closeAllPins: () => void
  /** 关闭录屏预览窗口 */
  closeRecordingPreview: () => void
  /** 销毁所有窗口与 IPC 监听（应用退出时会自动调用） */
  dispose: () => void
}

function createMemorySettingsStore(): CaptureSettingsStore {
  let state: CaptureStyleSettings = {
    cornerRadius: 0,
    shadow: false,
    shadowSize: 28,
  }
  return {
    get: () => ({ ...state }),
    set: (patch) => {
      state = {
        cornerRadius:
          typeof patch.cornerRadius === 'number'
            ? Math.max(0, Math.min(32, Math.round(patch.cornerRadius)))
            : state.cornerRadius,
        shadow: typeof patch.shadow === 'boolean' ? patch.shadow : state.shadow,
        shadowSize:
          typeof patch.shadowSize === 'number'
            ? Math.max(8, Math.min(64, Math.round(patch.shadowSize)))
            : state.shadowSize,
      }
      return { ...state }
    },
  }
}

function resolveThemeConfig(input?: CaptureThemeConfig): ResolvedCaptureTheme {
  const resolveMode = (mode?: string): 'light' | 'dark' => {
    if (mode === 'dark') return 'dark'
    if (mode === 'system') return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
    return 'light'
  }
  if (!input || typeof input === 'string') {
    return { mode: resolveMode(input) }
  }
  return {
    mode: resolveMode(input.mode),
    accentColor: input.accentColor,
    cssVars: input.cssVars,
  }
}

/**
 * 在 app.whenReady() 之后初始化截图工具套件。
 * 自动注册自定义内存协议、IPC 通道、预热遮罩窗与退出清理钩子。
 */
export function createScreenCapture(options: CaptureKitOptions = {}): ScreenCaptureKit {
  const scheme = options.protocolScheme ?? DEFAULT_CAPTURE_PROTOCOL_SCHEME
  installCaptureProtocolHandler(scheme)

  const distRoot = path.resolve(__dirname, '..')
  const preloadPath = path.join(distRoot, 'preload', 'index.js')
  const overlayHtmlPath = path.join(distRoot, 'renderer', 'overlay.html')
  const previewHtmlPath = path.join(distRoot, 'renderer', 'preview.html')

  const useNative = options.useNonActivatingPanel !== false
  const addon = useNative ? loadNativeCaptureAddon(options.nativeAddonPath) : null
  const settingsStore = options.settingsStore ?? createMemorySettingsStore()
  const readTheme = (): ResolvedCaptureTheme =>
    resolveThemeConfig(options.getTheme ? options.getTheme() : options.theme)
  const localLocalePacks = options.locales?.length
    ? new Map<string, CaptureLocalePack>(
        options.locales.map((pack) => [
          pack.locale.trim().toLowerCase().replace(/_/g, '-'),
          pack,
        ]),
      )
    : undefined
  const readI18n = (): { locale: CaptureLocale; messages: CaptureMessages } => {
    const locale = options.getLocale ? options.getLocale() : (options.locale ?? 'zh-CN')
    const overrides = options.getMessages ? options.getMessages(locale) : options.messages
    return {
      locale,
      messages: resolveCaptureMessages(locale, overrides, localLocalePacks),
    }
  }
  let memoryHideMainWindow = false
  const getHideMainWindow = options.getHideMainWindow ?? (() => memoryHideMainWindow)
  const setHideMainWindow =
    options.setHideMainWindow ??
    ((enabled: boolean) => {
      memoryHideMainWindow = Boolean(enabled)
    })

  const session = new CaptureSessionController({
    preloadPath,
    overlayHtmlPath,
    appName: options.appName,
    ocrEnabled: Boolean(options.ocrProvider),
    inlineTranslateEnabled: Boolean(options.translateProvider),
    translateEnabled: Boolean(options.enableTranslateDestination),
    getMainWindow: options.getMainWindow,
    getHideMainWindow,
    setHideMainWindow,
    hideMainWindow: options.hideMainWindow,
    restoreMainWindow: options.restoreMainWindow,
    ensurePermission: options.ensurePermission,
    grabDisplay: options.grabDisplay,
    applyNonActivating: addon?.makeNonActivating,
    disableWindowAnimation: addon?.disableWindowAnimation,
    prepareNonActivatingPanel: addon?.prepareNonActivatingPanel,
    showNonActivatingPanel: addon?.showNonActivatingPanel,
    listVisibleWindows: options.listVisibleWindows ?? addon?.listVisibleWindows,
    getTheme: readTheme,
    getI18n: readI18n,
    onCapture: options.onCapture,
    onCancel: options.onCancel,
    logger: options.logger,
  })

  const unregisterIpc = registerCaptureIpc({
    session,
    previewDeps: {
      getTheme: readTheme,
      getI18n: readI18n,
      preloadPath,
      previewHtmlPath,
    },
    settingsStore,
    getI18n: readI18n,
    sendScrollWheel: addon?.sendScrollWheel,
    ocrProvider: options.ocrProvider,
    translateProvider: options.translateProvider,
  })

  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    unregisterIpc()
    session.dispose()
    closeRecordingPreviewWindow()
    closeAllPinnedCaptureWindows()
  }

  const onBeforeQuit = () => {
    dispose()
  }
  app.once('before-quit', onBeforeQuit)

  return {
    warmUp: () => session.warmUp(),
    open: (destination = 'screenshot') => session.open(destination),
    cancel: (reason) => session.cancel(reason),
    closeAllPins: () => closeAllPinnedCaptureWindows(),
    closeRecordingPreview: () => closeRecordingPreviewWindow(),
    dispose: () => {
      app.removeListener('before-quit', onBeforeQuit)
      dispose()
    },
  }
}
