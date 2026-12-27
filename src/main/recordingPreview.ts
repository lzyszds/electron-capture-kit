import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, screen, shell, type WebContents } from 'electron'
import {
  clearCaptureRecordingMedia,
  getCaptureRecordingMedia,
  setCaptureRecordingMedia,
} from './protocol'
import type {
  CaptureLocale,
  CaptureMessages,
  CaptureRect,
  OpenRecordingPreviewGifJobPayload,
  OpenRecordingPreviewPayload,
  RecordingMediaFormat,
  RecordingPreviewMeta,
  ResolvedCaptureTheme,
} from '../shared/types'

export interface RecordingPreviewDeps {
  getTheme: () => ResolvedCaptureTheme
  getI18n: () => { locale: CaptureLocale; messages: CaptureMessages }
  preloadPath: string
  previewHtmlPath: string
}

interface PendingGifJob {
  id: string
  width: number
  height: number
  frames: Array<{ rgba: Uint8Array; delayMs: number }>
}

let previewWindow: BrowserWindow | null = null
let currentMeta: RecordingPreviewMeta | null = null
let currentCopiedFilePath: string | null = null
let pendingGifJob: PendingGifJob | null = null

const RECORDING_CLIPBOARD_TTL_MS = 24 * 60 * 60 * 1000

function buildRecordingFilename(ext: RecordingMediaFormat): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `recording-${stamp}.${ext}`
}

async function pruneOldClipboardRecordings(dir: string): Promise<void> {
  try {
    const entries = await fs.promises.readdir(dir)
    const now = Date.now()
    await Promise.all(
      entries.map(async (name) => {
        const fullPath = path.join(dir, name)
        const stat = await fs.promises.stat(fullPath).catch(() => null)
        if (stat && stat.isFile() && now - stat.mtimeMs > RECORDING_CLIPBOARD_TTL_MS) {
          await fs.promises.unlink(fullPath).catch(() => undefined)
        }
      }),
    )
  } catch {
    /* 清理失败不影响复制流程 */
  }
}

function writeFileToSystemClipboard(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (process.platform === 'darwin') {
      execFile(
        '/usr/bin/osascript',
        [
          '-e',
          'on run argv',
          '-e',
          'set the clipboard to (POSIX file (item 1 of argv))',
          '-e',
          'end run',
          filePath,
        ],
        { timeout: 10_000 },
        (error) => {
          if (error) reject(error)
          else resolve()
        },
      )
      return
    }
    if (process.platform === 'win32') {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-STA',
          '-Command',
          'param($p) Add-Type -AssemblyName System.Windows.Forms; $c = New-Object System.Collections.Specialized.StringCollection; [void]$c.Add($p); [System.Windows.Forms.Clipboard]::SetFileDropList($c)',
          filePath,
        ],
        { timeout: 10_000, windowsHide: true },
        (error) => {
          if (error) reject(error)
          else resolve()
        },
      )
      return
    }
    reject(new Error(currentMeta?.messages?.['error.recordingClipboardUnsupported'] ?? 'Copying video files to clipboard is not supported on this OS'))
  })
}

function spawnPreviewWindow(
  meta: RecordingPreviewMeta,
  deps: RecordingPreviewDeps,
  displayBounds?: CaptureRect,
): void {
  const id = meta.id
  currentMeta = meta

  const targetDisplay = displayBounds
    ? screen.getDisplayNearestPoint({
        x: Math.round(displayBounds.x + displayBounds.width / 2),
        y: Math.round(displayBounds.y + displayBounds.height / 2),
      })
    : screen.getPrimaryDisplay()

  const workArea = targetDisplay.workArea
  const winW = Math.min(820, Math.max(560, Math.round(workArea.width * 0.62)))
  const winH = Math.min(620, Math.max(460, Math.round(workArea.height * 0.68)))
  const x = Math.round(workArea.x + (workArea.width - winW) / 2)
  const y = Math.round(workArea.y + (workArea.height - winH) / 2)

  const win = new BrowserWindow({
    x,
    y,
    width: winW,
    height: winH,
    minWidth: 520,
    minHeight: 420,
    frame: false,
    transparent: true,
    hasShadow: true,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: deps.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  })

  previewWindow = win

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return
    win.show()
    win.focus()
  })

  win.webContents.on('did-finish-load', () => {
    if (win.isDestroyed() || currentMeta?.id !== id) return
    win.webContents.send('recording-preview:data', currentMeta)
  })

  win.on('closed', () => {
    if (previewWindow === win) previewWindow = null
    if (currentMeta?.id === id) {
      currentMeta = null
      currentCopiedFilePath = null
      if (pendingGifJob?.id === id) pendingGifJob = null
      clearCaptureRecordingMedia(id)
    }
  })

  void win.loadFile(deps.previewHtmlPath)
}

export function openRecordingPreviewWindow(
  payload: OpenRecordingPreviewPayload,
  deps: RecordingPreviewDeps,
): void {
  const buffer = Buffer.from(payload.data)
  if (buffer.length === 0) return

  closeRecordingPreviewWindow()

  const id = randomUUID()
  const mediaUrl = setCaptureRecordingMedia(id, buffer, payload.format)
  const i18n = deps.getI18n()
  const meta: RecordingPreviewMeta = {
    id,
    mediaUrl,
    format: payload.format,
    width: Math.max(1, Math.round(payload.width)),
    height: Math.max(1, Math.round(payload.height)),
    durationMs: Math.max(0, Math.round(payload.durationMs)),
    sizeBytes: buffer.length,
    theme: deps.getTheme(),
    locale: i18n.locale,
    messages: i18n.messages,
  }
  spawnPreviewWindow(meta, deps, payload.displayBounds)
}

export function openRecordingPreviewGifJobWindow(
  payload: OpenRecordingPreviewGifJobPayload,
  deps: RecordingPreviewDeps,
): void {
  if (!payload.frames.length) return

  closeRecordingPreviewWindow()

  const id = randomUUID()
  pendingGifJob = {
    id,
    width: Math.max(1, Math.round(payload.width)),
    height: Math.max(1, Math.round(payload.height)),
    frames: payload.frames.map((frame) => ({
      rgba: new Uint8Array(Buffer.from(frame.rgba)),
      delayMs: frame.delayMs,
    })),
  }

  const i18n = deps.getI18n()
  const meta: RecordingPreviewMeta = {
    id,
    mediaUrl: null,
    format: 'gif',
    width: pendingGifJob.width,
    height: pendingGifJob.height,
    durationMs: Math.max(0, Math.round(payload.durationMs)),
    sizeBytes: 0,
    pendingGifEncoding: true,
    frameCount: payload.frames.length,
    theme: deps.getTheme(),
    locale: i18n.locale,
    messages: i18n.messages,
  }
  spawnPreviewWindow(meta, deps, payload.displayBounds)
}

export function takeRecordingPreviewGifJob(
  sender: WebContents,
  id: string,
): { width: number; height: number; frames: Array<{ rgba: Uint8Array; delayMs: number }> } | null {
  if (!isRecordingPreviewSender(sender) || !pendingGifJob || pendingGifJob.id !== id) return null
  const job = pendingGifJob
  pendingGifJob = null
  return {
    width: job.width,
    height: job.height,
    frames: job.frames,
  }
}

export function commitRecordingPreviewMedia(
  sender: WebContents,
  payload: { id: string; data: ArrayBuffer; format: RecordingMediaFormat },
): RecordingPreviewMeta | null {
  if (!isRecordingPreviewSender(sender) || !currentMeta || currentMeta.id !== payload.id) return null
  const buffer = Buffer.from(payload.data)
  if (buffer.length === 0) return null
  const mediaUrl = setCaptureRecordingMedia(payload.id, buffer, payload.format)
  currentMeta = {
    ...currentMeta,
    mediaUrl,
    sizeBytes: buffer.length,
    pendingGifEncoding: false,
  }
  return currentMeta
}

export function isRecordingPreviewSender(sender: WebContents): boolean {
  return Boolean(previewWindow && !previewWindow.isDestroyed() && previewWindow.webContents === sender)
}

export function sendRecordingPreviewMeta(sender: WebContents): void {
  if (!isRecordingPreviewSender(sender) || !currentMeta) return
  sender.send('recording-preview:data', currentMeta)
}

export async function saveRecordingPreviewFile(
  sender: WebContents,
): Promise<{ path: string; name: string } | null> {
  if (!isRecordingPreviewSender(sender) || !previewWindow || !currentMeta) return null
  const media = getCaptureRecordingMedia(currentMeta.id)
  if (!media) return null

  const ext = media.format
  const msg = currentMeta.messages
  const filterMap: Record<RecordingMediaFormat, { name: string; extensions: string[] }> = {
    mp4: { name: msg?.['dialog.mp4FilterName'] ?? 'MP4 Video', extensions: ['mp4'] },
    webm: { name: msg?.['dialog.webmFilterName'] ?? 'WebM Video', extensions: ['webm'] },
    gif: { name: msg?.['dialog.gifFilterName'] ?? 'GIF Animation', extensions: ['gif'] },
  }
  const defaultPath = buildRecordingFilename(ext)

  const result = await dialog.showSaveDialog(previewWindow, {
    title:
      ext === 'gif'
        ? (msg?.['dialog.saveGifTitle'] ?? 'Save GIF')
        : (msg?.['dialog.saveVideoTitle'] ?? 'Save Recording'),
    defaultPath,
    filters: [filterMap[ext]],
  })
  if (result.canceled || !result.filePath) return null
  await fs.promises.writeFile(result.filePath, media.buffer)
  return { path: result.filePath, name: path.basename(result.filePath) }
}

export async function copyRecordingPreviewToClipboard(
  sender: WebContents,
): Promise<{ path: string; name: string } | null> {
  if (!isRecordingPreviewSender(sender) || !currentMeta) return null
  const media = getCaptureRecordingMedia(currentMeta.id)
  if (!media) return null

  const cacheDir = path.join(app.getPath('temp'), 'electron-capture-recordings')
  await fs.promises.mkdir(cacheDir, { recursive: true })
  void pruneOldClipboardRecordings(cacheDir)

  let targetPath = currentCopiedFilePath
  if (!targetPath || !fs.existsSync(targetPath)) {
    targetPath = path.join(cacheDir, buildRecordingFilename(media.format))
    await fs.promises.writeFile(targetPath, media.buffer)
    currentCopiedFilePath = targetPath
  }

  await writeFileToSystemClipboard(targetPath)
  return { path: targetPath, name: path.basename(targetPath) }
}

export function revealRecordingPreviewFile(sender: WebContents, filePath: string): void {
  if (!isRecordingPreviewSender(sender) || !filePath) return
  shell.showItemInFolder(filePath)
}

export function closeRecordingPreviewWindow(): void {
  const win = previewWindow
  previewWindow = null
  if (win && !win.isDestroyed()) {
    win.destroy()
  }
  if (currentMeta) {
    clearCaptureRecordingMedia(currentMeta.id)
    currentMeta = null
    currentCopiedFilePath = null
  }
  pendingGifJob = null
}
