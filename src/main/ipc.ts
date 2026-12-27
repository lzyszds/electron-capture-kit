import fs from 'node:fs'
import path from 'node:path'
import { dialog, ipcMain, shell } from 'electron'
import { getDesktopSourceIdForDisplay, grabScreenRect } from './grab'
import { openPinnedCaptureWindow } from './pin'
import {
  closeRecordingPreviewWindow,
  commitRecordingPreviewMedia,
  copyRecordingPreviewToClipboard,
  isRecordingPreviewSender,
  openRecordingPreviewGifJobWindow,
  openRecordingPreviewWindow,
  revealRecordingPreviewFile,
  saveRecordingPreviewFile,
  sendRecordingPreviewMeta,
  takeRecordingPreviewGifJob,
  type RecordingPreviewDeps,
} from './recordingPreview'
import type { CaptureSessionController } from './session'
import type {
  CaptureDestination,
  CaptureLocale,
  CaptureMessages,
  CaptureRect,
  CaptureSettingsStore,
  CaptureStyleSettings,
  InlineTranslateProvider,
  InlineTranslateTarget,
  OcrProvider,
  OpenRecordingPreviewGifJobPayload,
  OpenRecordingPreviewPayload,
  RecordingMediaFormat,
} from '../shared/types'

export interface CaptureIpcDeps {
  session: CaptureSessionController
  previewDeps: RecordingPreviewDeps
  settingsStore: CaptureSettingsStore
  getI18n: () => { locale: CaptureLocale; messages: CaptureMessages }
  sendScrollWheel?: (x: number, y: number, deltaY: number) => void
  ocrProvider?: OcrProvider
  translateProvider?: InlineTranslateProvider
}

const HANDLED_CHANNELS = [
  'eck:settings-get',
  'eck:settings-set',
  'eck:set-hide-main-window',
  'eck:commit',
  'eck:save-png',
  'eck:get-desktop-source',
  'eck:save-recording',
  'eck:reveal-file',
  'eck:open-recording-preview',
  'eck:open-recording-preview-gif-job',
  'eck:recording-preview-take-gif-job',
  'eck:recording-preview-commit-media',
  'eck:recording-preview-save',
  'eck:recording-preview-copy',
  'eck:recording-preview-reveal',
  'eck:pin',
  'eck:grab-rect',
  'eck:scroll-wheel',
  'eck:ocr-recognize',
  'eck:ocr-translate',
] as const

export function registerCaptureIpc(deps: CaptureIpcDeps): () => void {
  const {
    session,
    previewDeps,
    settingsStore,
    getI18n,
    sendScrollWheel,
    ocrProvider,
    translateProvider,
  } = deps

  const isOverlaySender = (sender: Electron.WebContents): boolean =>
    Boolean(session.getWindow() && sender === session.getWindow()?.webContents)

  ipcMain.handle('eck:settings-get', async (event) => {
    if (!isOverlaySender(event.sender)) return { cornerRadius: 0, shadow: false, shadowSize: 28 }
    return settingsStore.get()
  })

  ipcMain.handle('eck:settings-set', async (event, patch: Partial<CaptureStyleSettings>) => {
    if (!isOverlaySender(event.sender)) return { cornerRadius: 0, shadow: false, shadowSize: 28 }
    return settingsStore.set(patch)
  })

  ipcMain.handle('eck:set-hide-main-window', (event, enabled: boolean) =>
    session.setHideMainWindow(event.sender, enabled),
  )

  const onSessionRequest = (event: Electron.IpcMainEvent) => {
    session.sendSession(event.sender)
  }
  const onReady = (event: Electron.IpcMainEvent, sessionId: string) => {
    session.markReady(event.sender, sessionId)
  }
  const onCancel = (event: Electron.IpcMainEvent, sessionId: string) => {
    if (isOverlaySender(event.sender)) session.cancel('用户取消', sessionId)
  }
  const onMouseThrough = (event: Electron.IpcMainEvent, enabled: boolean) => {
    const win = session.getWindow()
    if (!win || event.sender !== win.webContents || win.isDestroyed()) return
    win.setIgnoreMouseEvents(Boolean(enabled), { forward: true })
  }
  const onExcludeFromShot = (event: Electron.IpcMainEvent, enabled: boolean) => {
    const win = session.getWindow()
    if (!win || event.sender !== win.webContents || win.isDestroyed()) return
    win.setContentProtection(Boolean(enabled))
  }
  const onPreviewRequest = (event: Electron.IpcMainEvent) => {
    sendRecordingPreviewMeta(event.sender)
  }
  const onPreviewRerecord = (event: Electron.IpcMainEvent) => {
    if (!isRecordingPreviewSender(event.sender)) return
    closeRecordingPreviewWindow()
    void session.open('screenshot')
  }
  const onPreviewClose = (event: Electron.IpcMainEvent) => {
    if (!isRecordingPreviewSender(event.sender)) return
    closeRecordingPreviewWindow()
  }

  ipcMain.on('eck:session-request', onSessionRequest)
  ipcMain.on('eck:ready', onReady)
  ipcMain.on('eck:cancel', onCancel)
  ipcMain.on('eck:mouse-through', onMouseThrough)
  ipcMain.on('eck:exclude-from-shot', onExcludeFromShot)
  ipcMain.on('eck:recording-preview-request', onPreviewRequest)
  ipcMain.on('eck:recording-preview-rerecord', onPreviewRerecord)
  ipcMain.on('eck:recording-preview-close', onPreviewClose)

  ipcMain.handle(
    'eck:commit',
    (
      event,
      payload: { sessionId: string; png: ArrayBuffer; destination?: CaptureDestination },
    ) => session.commit(event.sender, payload.sessionId, payload.png, payload.destination),
  )

  ipcMain.handle('eck:save-png', async (event, png: ArrayBuffer) => {
    if (!isOverlaySender(event.sender)) return null
    const { messages } = getI18n()
    const result = await dialog.showSaveDialog({
      title: messages['dialog.saveScreenshotTitle'],
      defaultPath: 'screenshot.png',
      filters: [{ name: messages['dialog.pngFilterName'], extensions: ['png'] }],
    })
    if (result.canceled || !result.filePath) return null
    await fs.promises.writeFile(result.filePath, Buffer.from(png))
    return { path: result.filePath, name: path.basename(result.filePath) }
  })

  ipcMain.handle('eck:get-desktop-source', async (event, displayId: string) => {
    if (!isOverlaySender(event.sender)) return null
    return getDesktopSourceIdForDisplay(displayId)
  })

  ipcMain.handle(
    'eck:save-recording',
    async (
      event,
      payload: { data: ArrayBuffer; format: RecordingMediaFormat; defaultName?: string },
    ) => {
      if (!isOverlaySender(event.sender)) return null
      const ext = payload.format
      const { messages } = getI18n()
      const filterMap: Record<RecordingMediaFormat, { name: string; extensions: string[] }> = {
        mp4: { name: messages['dialog.mp4FilterName'], extensions: ['mp4'] },
        webm: { name: messages['dialog.webmFilterName'], extensions: ['webm'] },
        gif: { name: messages['dialog.gifFilterName'], extensions: ['gif'] },
      }
      const now = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
      const defaultPath = payload.defaultName || `recording-${stamp}.${ext}`
      const result = await dialog.showSaveDialog({
        title:
          ext === 'gif'
            ? messages['dialog.saveGifTitle']
            : messages['dialog.saveVideoTitle'],
        defaultPath,
        filters: [filterMap[ext]],
      })
      if (result.canceled || !result.filePath) return null
      await fs.promises.writeFile(result.filePath, Buffer.from(payload.data))
      return { path: result.filePath, name: path.basename(result.filePath) }
    },
  )

  ipcMain.handle('eck:reveal-file', async (event, filePath: string) => {
    if (!isOverlaySender(event.sender) || !filePath) return
    shell.showItemInFolder(filePath)
  })

  ipcMain.handle('eck:open-recording-preview', (event, payload: OpenRecordingPreviewPayload) => {
    if (!isOverlaySender(event.sender)) return
    session.cancel('录制完成，打开预览保存窗口', payload.sessionId)
    openRecordingPreviewWindow(payload, previewDeps)
  })

  ipcMain.handle(
    'eck:open-recording-preview-gif-job',
    (event, payload: OpenRecordingPreviewGifJobPayload) => {
      if (!isOverlaySender(event.sender)) return
      session.cancel('GIF 录制完成，打开预览窗口编码', payload.sessionId)
      openRecordingPreviewGifJobWindow(payload, previewDeps)
    },
  )

  ipcMain.handle('eck:recording-preview-take-gif-job', (event, id: string) =>
    takeRecordingPreviewGifJob(event.sender, id),
  )

  ipcMain.handle(
    'eck:recording-preview-commit-media',
    (event, payload: { id: string; data: ArrayBuffer; format: RecordingMediaFormat }) =>
      commitRecordingPreviewMedia(event.sender, payload),
  )

  ipcMain.handle('eck:recording-preview-save', (event) => saveRecordingPreviewFile(event.sender))
  ipcMain.handle('eck:recording-preview-copy', (event) => copyRecordingPreviewToClipboard(event.sender))
  ipcMain.handle('eck:recording-preview-reveal', (event, filePath: string) => {
    revealRecordingPreviewFile(event.sender, filePath)
  })

  ipcMain.handle(
    'eck:pin',
    (
      event,
      payload: { sessionId: string; png: ArrayBuffer; x: number; y: number; width: number; height: number },
    ) => {
      if (!isOverlaySender(event.sender)) return
      session.cancel('贴图置顶', payload.sessionId)
      const i18n = getI18n()
      openPinnedCaptureWindow({
        ...payload,
        locale: i18n.locale,
        messages: i18n.messages,
      })
    },
  )

  ipcMain.handle('eck:grab-rect', async (event, rect: CaptureRect) => {
    if (!isOverlaySender(event.sender)) return null
    const frame = await grabScreenRect(rect)
    return {
      width: frame.width,
      height: frame.height,
      dataUrl: `data:image/png;base64,${frame.png.toString('base64')}`,
    }
  })

  ipcMain.handle('eck:scroll-wheel', (event, payload: { x: number; y: number; deltaY: number }) => {
    if (!isOverlaySender(event.sender) || !sendScrollWheel) return false
    try {
      sendScrollWheel(payload.x, payload.y, payload.deltaY)
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle(
    'eck:ocr-recognize',
    async (event, payload: { dataUrl: string; requestId: number }) => {
      if (!isOverlaySender(event.sender)) return { status: 'failed', reason: 'unauthorized' }
      if (!ocrProvider) return { status: 'unsupported', reason: 'OCR 未配置' }
      try {
        return await ocrProvider(payload.dataUrl, {
          requestId: payload.requestId,
          emitChunk: (chunk) => {
            if (!event.sender.isDestroyed()) {
              event.sender.send('eck:ocr-chunk', {
                requestId: payload.requestId,
                imageWidth: chunk.imageWidth,
                imageHeight: chunk.imageHeight,
                lines: chunk.lines,
              })
            }
          },
        })
      } catch (error) {
        return {
          status: 'failed',
          reason: error instanceof Error ? error.message : String(error),
        }
      }
    },
  )

  ipcMain.handle(
    'eck:ocr-translate',
    async (event, payload: { lines: string[]; targetLang: InlineTranslateTarget }) => {
      if (!isOverlaySender(event.sender)) {
        return { ok: false, results: payload.lines, error: 'unauthorized' }
      }
      if (!translateProvider) {
        return { ok: false, results: payload.lines, error: '原位翻译未配置' }
      }
      try {
        return await translateProvider(payload.lines, payload.targetLang)
      } catch (error) {
        return {
          ok: false,
          results: payload.lines,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    },
  )

  return () => {
    ipcMain.removeListener('eck:session-request', onSessionRequest)
    ipcMain.removeListener('eck:ready', onReady)
    ipcMain.removeListener('eck:cancel', onCancel)
    ipcMain.removeListener('eck:mouse-through', onMouseThrough)
    ipcMain.removeListener('eck:exclude-from-shot', onExcludeFromShot)
    ipcMain.removeListener('eck:recording-preview-request', onPreviewRequest)
    ipcMain.removeListener('eck:recording-preview-rerecord', onPreviewRerecord)
    ipcMain.removeListener('eck:recording-preview-close', onPreviewClose)
    for (const channel of HANDLED_CHANNELS) {
      ipcMain.removeHandler(channel)
    }
  }
}
