export type CaptureDestination = 'screenshot' | 'translate' | (string & {})

export type CaptureThemeMode = 'light' | 'dark' | 'system'

export interface CaptureThemeObject {
  mode?: CaptureThemeMode
  /** 快速替换主题强调色（选区边框、滑块、主按钮、扫描线等） */
  accentColor?: string
  /** 深度自定义 CSS 变量（键名需以 -- 开头，例如 --cap-shell-bg、--cap-cta-bg） */
  cssVars?: Record<string, string>
}

export type CaptureThemeConfig = CaptureThemeMode | CaptureThemeObject

export interface ResolvedCaptureTheme {
  mode: 'light' | 'dark'
  accentColor?: string
  cssVars?: Record<string, string>
}

export type InlineTranslateTarget = 'zh' | 'en' | 'ja' | 'ko'

export interface InlineOcrTranslateOutcome {
  ok: boolean
  results: string[]
  error?: string
}

export type InlineTranslateProvider = (
  lines: string[],
  targetLang: InlineTranslateTarget,
) => Promise<InlineOcrTranslateOutcome>

export type CapturePhase =
  | 'idle'
  | 'preparing'
  | 'selecting'
  | 'delivering'
  | 'failed'
  | 'cancelled'

export type RecordingMediaFormat = 'mp4' | 'webm' | 'gif'

export interface CaptureRect {
  x: number
  y: number
  width: number
  height: number
}

export interface DisplayShot {
  displayId: string
  bounds: CaptureRect
  imageWidth: number
  imageHeight: number
  png: Buffer
}

export interface CaptureWindowRect {
  x: number
  y: number
  width: number
  height: number
  title: string
}

export interface CaptureStyleSettings {
  cornerRadius: number
  shadow: boolean
  shadowSize: number
}

export interface CaptureOverlaySession {
  sessionId: string
  displayId: string
  bounds: CaptureRect
  imageWidth: number
  imageHeight: number
  shotUrl: string
  windows?: CaptureWindowRect[]
  theme?: ResolvedCaptureTheme
  hideMainWindow?: boolean
  canHideMainWindow?: boolean
  ocrEnabled?: boolean
  inlineTranslateEnabled?: boolean
  translateEnabled?: boolean
}

export interface CaptureResult {
  png: Buffer
  destination: CaptureDestination
}

export interface OcrLineItem {
  text: string
  box?: {
    x: number
    y: number
    width: number
    height: number
  }
}

export interface OcrChunkPayload {
  requestId: number
  imageWidth: number
  imageHeight: number
  lines: OcrLineItem[]
}

export type OcrOutcome =
  | {
      status: 'ok'
      text: string
      imageWidth?: number
      imageHeight?: number
      lines?: OcrLineItem[]
    }
  | {
      status: 'unsupported' | 'failed'
      reason?: string
    }

export type OcrProvider = (
  dataUrl: string,
  options: {
    requestId: number
    emitChunk: (chunk: Omit<OcrChunkPayload, 'requestId'>) => void
  },
) => Promise<OcrOutcome>

export interface RawGifFrameTransfer {
  rgba: ArrayBuffer
  delayMs: number
}

export interface OpenRecordingPreviewPayload {
  sessionId: string
  data: ArrayBuffer
  format: RecordingMediaFormat
  width: number
  height: number
  durationMs: number
  displayBounds?: CaptureRect
}

export interface OpenRecordingPreviewGifJobPayload {
  sessionId: string
  width: number
  height: number
  durationMs: number
  frames: RawGifFrameTransfer[]
  displayBounds?: CaptureRect
}

export interface RecordingPreviewMeta {
  id: string
  mediaUrl: string | null
  format: RecordingMediaFormat
  width: number
  height: number
  durationMs: number
  sizeBytes: number
  pendingGifEncoding?: boolean
  frameCount?: number
  theme: ResolvedCaptureTheme
}

export interface CaptureSettingsStore {
  get: () => CaptureStyleSettings | Promise<CaptureStyleSettings>
  set: (patch: Partial<CaptureStyleSettings>) => CaptureStyleSettings | Promise<CaptureStyleSettings>
}

export interface CaptureKitOptions {
  /**
   * 自定义协议 scheme，必须与 registerCaptureProtocol(scheme) 保持一致。
   * 默认 'electron-capture'。
   */
  protocolScheme?: string
  /**
   * 权限弹窗等处显示的应用名称。默认读取 app.getName()。
   */
  appName?: string
  /**
   * 是否在 macOS 上启用 non-activating 面板原生增强（需 native/nonactivating.node）。
   * 若需要上架 Mac App Store，可设为 false。默认 true。
   */
  useNonActivatingPanel?: boolean
  /**
   * 自定义原生模块 .node 路径（打包进 extraResources 时可显式指定）。
   */
  nativeAddonPath?: string
  /**
   * 静态主题配置（默认 'light'）。若需随宿主状态动态切换，请使用 getTheme。
   */
  theme?: CaptureThemeConfig
  /**
   * 动态读取当前主题（每次唤起截图或录屏预览窗时调用）。
   * 支持返回 'light' | 'dark' | 'system'，或 { mode, accentColor, cssVars }。
   */
  getTheme?: () => CaptureThemeConfig
  /**
   * 截图样式设置（圆角/阴影）持久化接口；不传则使用内置内存状态。
   */
  settingsStore?: CaptureSettingsStore
  /**
   * 截图完成回调。
   * 返回 true 表示宿主已接管交付；未提供或返回 false/void 时，若 destination === 'screenshot' 会自动写入系统剪贴板。
   */
  onCapture?: (result: CaptureResult) => boolean | void | Promise<boolean | void>
  /**
   * 截图取消回调。
   */
  onCancel?: (reason: string) => void
  /**
   * 可选：获取宿主主窗口（提供后支持「截图时隐藏主窗口」并实时无闪烁重抓底图）。
   */
  getMainWindow?: () => import('electron').BrowserWindow | null
  /**
   * 可选：读取/保存「截图时隐藏主窗口」偏好；不传则使用内置内存状态。
   */
  getHideMainWindow?: () => boolean
  setHideMainWindow?: (enabled: boolean) => void
  /**
   * 可选：原地 OCR 提供者。传入后遮罩工具栏会显示「识别文字」按钮，否则自动隐藏。
   */
  ocrProvider?: OcrProvider
  /**
   * 可选：截图原位翻译提供者。传入后 OCR 识别完成可直接按行原位覆盖译文。
   */
  translateProvider?: InlineTranslateProvider
  /**
   * 可选：是否显示「发送到翻译/自定义目的地」快捷按钮（点击会触发 onCapture({ destination: 'translate', png })）。
   * 默认 false。
   */
  enableTranslateDestination?: boolean
  /**
   * 可选：自定义日志函数。
   */
  logger?: (...args: unknown[]) => void
}

export interface ElectronCaptureBridge {
  getSettings: () => Promise<CaptureStyleSettings>
  setSettings: (patch: Partial<CaptureStyleSettings>) => Promise<CaptureStyleSettings>
  requestSession: () => void
  onSession: (callback: (payload: CaptureOverlaySession | null) => void) => () => void
  notifyReady: (sessionId: string) => void
  commitCapture: (sessionId: string, png: ArrayBuffer, destination?: CaptureDestination) => Promise<void>
  savePng: (png: ArrayBuffer) => Promise<{ path: string; name: string } | null>
  getDesktopSource: (displayId: string) => Promise<string | null>
  saveRecording: (payload: {
    data: ArrayBuffer
    format: RecordingMediaFormat
    defaultName?: string
  }) => Promise<{ path: string; name: string } | null>
  revealFile: (filePath: string) => Promise<void>
  openRecordingPreview: (payload: OpenRecordingPreviewPayload) => Promise<void>
  openRecordingPreviewGifJob: (payload: OpenRecordingPreviewGifJobPayload) => Promise<void>
  requestRecordingPreviewData: () => void
  onRecordingPreviewData: (callback: (payload: RecordingPreviewMeta) => void) => () => void
  takeRecordingPreviewGifJob: (id: string) => Promise<{
    width: number
    height: number
    frames: Array<{ rgba: Uint8Array; delayMs: number }>
  } | null>
  commitRecordingPreviewMedia: (payload: {
    id: string
    data: ArrayBuffer
    format: RecordingMediaFormat
  }) => Promise<RecordingPreviewMeta | null>
  saveRecordingPreview: () => Promise<{ path: string; name: string } | null>
  copyRecordingPreview: () => Promise<{ path: string; name: string } | null>
  revealRecordingPreviewFile: (filePath: string) => Promise<void>
  rerecordFromPreview: () => void
  closeRecordingPreview: () => void
  pinCapture: (payload: {
    sessionId: string
    png: ArrayBuffer
    x: number
    y: number
    width: number
    height: number
  }) => Promise<void>
  setMouseThrough: (enabled: boolean) => void
  setExcludeFromShot: (enabled: boolean) => void
  grabRect: (rect: CaptureRect) => Promise<{ width: number; height: number; dataUrl: string } | null>
  sendScrollWheel: (payload: { x: number; y: number; deltaY: number }) => Promise<boolean>
  cancelSession: (sessionId: string) => void
  setHideMainWindow: (enabled: boolean) => Promise<boolean>
  recognizeOcr: (dataUrl: string, requestId: number) => Promise<OcrOutcome>
  onOcrChunk: (callback: (chunk: OcrChunkPayload) => void) => () => void
  translateOcrLines: (
    lines: string[],
    targetLang: InlineTranslateTarget,
  ) => Promise<InlineOcrTranslateOutcome>
}
