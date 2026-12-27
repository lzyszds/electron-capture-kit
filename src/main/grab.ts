import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { desktopCapturer, screen, type Display } from 'electron'
import type { CaptureRect, DisplayShot } from '../shared/types'

const MAC_SCREENCAPTURE_TIMEOUT_MS = 10_000

/**
 * 直接从 PNG IHDR 头读取像素宽高，避免在主进程再把整张 Retina PNG 解码一遍。
 */
function readPngDimensions(png: Buffer): { width: number; height: number } | null {
  if (png.length < 24 || png.toString('ascii', 12, 16) !== 'IHDR') return null
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  return width > 0 && height > 0 ? { width, height } : null
}

function runMacScreencapture(display: Display, isPrimary: boolean, outputPath: string): Promise<void> {
  const { x, y, width, height } = display.bounds
  const args = isPrimary
    ? ['-x', '-m', '-t', 'png', outputPath]
    : ['-x', `-R${Math.round(x)},${Math.round(y)},${Math.round(width)},${Math.round(height)}`, '-t', 'png', outputPath]
  return new Promise((resolve, reject) => {
    execFile(
      '/usr/sbin/screencapture',
      args,
      { timeout: MAC_SCREENCAPTURE_TIMEOUT_MS },
      (error) => {
        if (error) reject(error)
        else resolve()
      },
    )
  })
}

async function grabWithMacScreencapture(display: Display, isPrimary: boolean): Promise<DisplayShot> {
  const dir = await mkdtemp(path.join(tmpdir(), 'electron-capture-grab-'))
  const file = path.join(dir, 'display.png')
  try {
    await runMacScreencapture(display, isPrimary, file)
    const png = await readFile(file)
    if (png.length === 0) throw new Error('系统抓屏返回空文件')
    const scale = display.scaleFactor || 1
    const dims = readPngDimensions(png)
    return {
      displayId: String(display.id),
      bounds: display.bounds,
      imageWidth: dims?.width ?? Math.round(display.size.width * scale),
      imageHeight: dims?.height ?? Math.round(display.size.height * scale),
      png,
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function grabWithDesktopCapturer(display: Display): Promise<DisplayShot> {
  const scale = display.scaleFactor || 1
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.size.width * scale),
      height: Math.round(display.size.height * scale),
    },
  })
  const source = sources.find((item) => item.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) throw new Error('没有可截取的屏幕')
  const size = source.thumbnail.getSize()
  const png = source.thumbnail.toPNG()
  if (png.length === 0) throw new Error('截图为空')
  return {
    displayId: String(display.id),
    bounds: display.bounds,
    imageWidth: size.width,
    imageHeight: size.height,
    png,
  }
}

export type CustomGrabDisplay = (
  display: Display,
) => Buffer | null | Promise<Buffer | null>

async function grabDisplay(
  display: Display,
  customGrabDisplay?: CustomGrabDisplay,
): Promise<DisplayShot> {
  if (customGrabDisplay) {
    try {
      const png = await customGrabDisplay(display)
      if (png && png.length > 0) {
        const scale = display.scaleFactor || 1
        const dims = readPngDimensions(png)
        return {
          displayId: String(display.id),
          bounds: display.bounds,
          imageWidth: dims?.width ?? Math.round(display.size.width * scale),
          imageHeight: dims?.height ?? Math.round(display.size.height * scale),
          png,
        }
      }
    } catch {
      /* 自定义抓图失败时自动回退到内置抓屏 */
    }
  }
  const isPrimary = display.id === screen.getPrimaryDisplay().id
  if (process.platform === 'darwin') {
    try {
      return await grabWithMacScreencapture(display, isPrimary)
    } catch {
      /* screencapture 异常时回退到 desktopCapturer */
    }
  }
  return grabWithDesktopCapturer(display)
}

export async function grabDisplayAtCursor(
  customGrabDisplay?: CustomGrabDisplay,
): Promise<DisplayShot> {
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor)
  return grabDisplay(display, customGrabDisplay)
}

export async function grabPrimaryDisplay(
  customGrabDisplay?: CustomGrabDisplay,
): Promise<DisplayShot> {
  return grabDisplay(screen.getPrimaryDisplay(), customGrabDisplay)
}

export async function grabDisplayById(
  displayId: string,
  customGrabDisplay?: CustomGrabDisplay,
): Promise<DisplayShot> {
  const matched = screen.getAllDisplays().find((item) => String(item.id) === String(displayId))
  return grabDisplay(matched ?? screen.getPrimaryDisplay(), customGrabDisplay)
}

export async function getDesktopSourceIdForDisplay(displayId: string): Promise<string | null> {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1, height: 1 },
  })
  if (sources.length === 0) return null
  const matched = sources.find((item) => item.display_id === String(displayId)) ?? sources[0]
  return matched?.id ?? null
}

export async function grabScreenRect(rect: CaptureRect): Promise<{
  width: number
  height: number
  png: Buffer
}> {
  const rx = Math.round(rect.x)
  const ry = Math.round(rect.y)
  const rw = Math.max(8, Math.round(rect.width))
  const rh = Math.max(8, Math.round(rect.height))

  if (process.platform === 'darwin') {
    const dir = await mkdtemp(path.join(tmpdir(), 'electron-capture-scroll-'))
    const file = path.join(dir, 'frame.png')
    try {
      await new Promise<void>((resolve, reject) => {
        execFile(
          '/usr/sbin/screencapture',
          ['-x', `-R${rx},${ry},${rw},${rh}`, '-t', 'png', file],
          { timeout: MAC_SCREENCAPTURE_TIMEOUT_MS },
          (error) => {
            if (error) reject(error)
            else resolve()
          },
        )
      })
      const png = await readFile(file)
      if (png.length === 0) throw new Error('长截图单帧为空')
      const dims = readPngDimensions(png)
      return {
        width: dims?.width ?? rw,
        height: dims?.height ?? rh,
        png,
      }
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  const display = screen.getDisplayNearestPoint({ x: rx, y: ry })
  const scale = display.scaleFactor || 1
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.size.width * scale),
      height: Math.round(display.size.height * scale),
    },
  })
  const source = sources.find((item) => item.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) throw new Error('没有可截取的屏幕')
  const cropped = source.thumbnail.crop({
    x: Math.max(0, Math.round((rx - display.bounds.x) * scale)),
    y: Math.max(0, Math.round((ry - display.bounds.y) * scale)),
    width: Math.max(1, Math.round(rw * scale)),
    height: Math.max(1, Math.round(rh * scale)),
  })
  const size = cropped.getSize()
  return {
    width: size.width,
    height: size.height,
    png: cropped.toPNG(),
  }
}
