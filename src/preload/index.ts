import { contextBridge, ipcRenderer } from 'electron'
import type {
  CaptureDestination,
  CaptureOverlaySession,
  CaptureRect,
  CaptureStyleSettings,
  ElectronCaptureBridge,
  InlineTranslateTarget,
  OcrChunkPayload,
  OpenRecordingPreviewGifJobPayload,
  OpenRecordingPreviewPayload,
  RecordingMediaFormat,
  RecordingPreviewMeta,
} from '../shared/types'

const bridge: ElectronCaptureBridge = {
  getSettings: () => ipcRenderer.invoke('eck:settings-get'),
  setSettings: (patch: Partial<CaptureStyleSettings>) => ipcRenderer.invoke('eck:settings-set', patch),
  requestSession: () => ipcRenderer.send('eck:session-request'),
  onSession: (callback: (payload: CaptureOverlaySession | null) => void) => {
    const listener = (_: unknown, payload: CaptureOverlaySession | null) => callback(payload)
    ipcRenderer.on('capture:session', listener)
    return () => ipcRenderer.removeListener('capture:session', listener)
  },
  notifyReady: (sessionId: string) => ipcRenderer.send('eck:ready', sessionId),
  commitCapture: (sessionId: string, png: ArrayBuffer, destination?: CaptureDestination) =>
    ipcRenderer.invoke('eck:commit', { sessionId, png, destination }),
  savePng: (png: ArrayBuffer) => ipcRenderer.invoke('eck:save-png', png),
  getDesktopSource: (displayId: string) => ipcRenderer.invoke('eck:get-desktop-source', displayId),
  saveRecording: (payload: {
    data: ArrayBuffer
    format: RecordingMediaFormat
    defaultName?: string
  }) => ipcRenderer.invoke('eck:save-recording', payload),
  revealFile: (filePath: string) => ipcRenderer.invoke('eck:reveal-file', filePath),
  openRecordingPreview: (payload: OpenRecordingPreviewPayload) =>
    ipcRenderer.invoke('eck:open-recording-preview', payload),
  openRecordingPreviewGifJob: (payload: OpenRecordingPreviewGifJobPayload) =>
    ipcRenderer.invoke('eck:open-recording-preview-gif-job', payload),
  requestRecordingPreviewData: () => ipcRenderer.send('eck:recording-preview-request'),
  onRecordingPreviewData: (callback: (payload: RecordingPreviewMeta) => void) => {
    const listener = (_: unknown, payload: RecordingPreviewMeta) => callback(payload)
    ipcRenderer.on('recording-preview:data', listener)
    return () => ipcRenderer.removeListener('recording-preview:data', listener)
  },
  takeRecordingPreviewGifJob: (id: string) =>
    ipcRenderer.invoke('eck:recording-preview-take-gif-job', id),
  commitRecordingPreviewMedia: (payload: {
    id: string
    data: ArrayBuffer
    format: RecordingMediaFormat
  }) => ipcRenderer.invoke('eck:recording-preview-commit-media', payload),
  saveRecordingPreview: () => ipcRenderer.invoke('eck:recording-preview-save'),
  copyRecordingPreview: () => ipcRenderer.invoke('eck:recording-preview-copy'),
  revealRecordingPreviewFile: (filePath: string) =>
    ipcRenderer.invoke('eck:recording-preview-reveal', filePath),
  rerecordFromPreview: () => ipcRenderer.send('eck:recording-preview-rerecord'),
  closeRecordingPreview: () => ipcRenderer.send('eck:recording-preview-close'),
  pinCapture: (payload) => ipcRenderer.invoke('eck:pin', payload),
  setMouseThrough: (enabled: boolean) => ipcRenderer.send('eck:mouse-through', enabled),
  setExcludeFromShot: (enabled: boolean) => ipcRenderer.send('eck:exclude-from-shot', enabled),
  grabRect: (rect: CaptureRect) => ipcRenderer.invoke('eck:grab-rect', rect),
  sendScrollWheel: (payload: { x: number; y: number; deltaY: number }) =>
    ipcRenderer.invoke('eck:scroll-wheel', payload),
  cancelSession: (sessionId: string) => ipcRenderer.send('eck:cancel', sessionId),
  setHideMainWindow: (enabled: boolean) => ipcRenderer.invoke('eck:set-hide-main-window', enabled),
  recognizeOcr: (dataUrl: string, requestId: number) =>
    ipcRenderer.invoke('eck:ocr-recognize', { dataUrl, requestId }),
  onOcrChunk: (callback: (chunk: OcrChunkPayload) => void) => {
    const listener = (_: unknown, chunk: OcrChunkPayload) => callback(chunk)
    ipcRenderer.on('eck:ocr-chunk', listener)
    return () => ipcRenderer.removeListener('eck:ocr-chunk', listener)
  },
  translateOcrLines: (lines: string[], targetLang: InlineTranslateTarget) =>
    ipcRenderer.invoke('eck:ocr-translate', { lines, targetLang }),
}

contextBridge.exposeInMainWorld('__ELECTRON_CAPTURE_API__', bridge)
