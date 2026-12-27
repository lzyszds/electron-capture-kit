import { BrowserWindow, screen } from 'electron'
import { resolveCaptureMessages, type CaptureLocale, type CaptureMessages } from '../shared/i18n'

const activePinWindows = new Set<BrowserWindow>()

export interface PinCapturePayload {
  png: ArrayBuffer
  x: number
  y: number
  width: number
  height: number
  locale?: CaptureLocale
  messages?: Partial<CaptureMessages>
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function buildPinHtml(dataUrl: string, locale: string, messages: CaptureMessages): string {
  const langAttr = escapeHtml(locale || 'zh-CN')
  const ghostText = escapeHtml(messages['pin.ghost'])
  const closeTitle = escapeHtml(messages['pin.closeTitle'])
  return `<!doctype html>
<html lang="${langAttr}">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    user-select: none;
    -webkit-app-region: drag;
  }
  .wrap {
    position: relative;
    width: 100%;
    height: 100%;
    transition: opacity 160ms ease;
  }
  .wrap.ghost { opacity: 0.48; }
  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
  }
  .hud {
    position: fixed;
    top: 8px;
    right: 8px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 3px 6px;
    border-radius: 999px;
    background: rgba(16, 20, 30, 0.82);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #fff;
    font: 500 11px/1 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
    opacity: 0;
    transition: opacity 140ms ease;
    -webkit-app-region: no-drag;
  }
  body:hover .hud { opacity: 1; }
  button {
    border: 0;
    background: transparent;
    color: inherit;
    cursor: pointer;
    padding: 3px 6px;
    border-radius: 999px;
    font: inherit;
  }
  button:hover { background: rgba(255, 255, 255, 0.16); }
  .close { color: #f87171; font-weight: 700; }
</style>
</head>
<body>
  <div class="wrap" id="wrap">
    <img src="${dataUrl}" alt="" draggable="false" />
    <div class="hud">
      <button type="button" id="ghostBtn">${ghostText}</button>
      <button type="button" class="close" id="closeBtn" title="${closeTitle}">×</button>
    </div>
  </div>
  <script>
    const wrap = document.getElementById('wrap');
    document.getElementById('ghostBtn').addEventListener('click', () => {
      wrap.classList.toggle('ghost');
    });
    document.getElementById('closeBtn').addEventListener('click', () => window.close());
    window.addEventListener('dblclick', () => window.close());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') window.close();
    });
  </script>
</body>
</html>`
}

export function openPinnedCaptureWindow(payload: PinCapturePayload): void {
  const pngBuffer = Buffer.from(payload.png)
  if (pngBuffer.length === 0) return

  const display = screen.getDisplayNearestPoint({
    x: Math.round(payload.x),
    y: Math.round(payload.y),
  })
  const maxW = Math.max(120, Math.round(display.workArea.width * 0.9))
  const maxH = Math.max(120, Math.round(display.workArea.height * 0.9))
  let width = Math.max(80, Math.round(payload.width))
  let height = Math.max(80, Math.round(payload.height))
  if (width > maxW || height > maxH) {
    const ratio = Math.min(maxW / width, maxH / height)
    width = Math.max(80, Math.round(width * ratio))
    height = Math.max(80, Math.round(height * ratio))
  }

  const x = Math.max(
    display.bounds.x,
    Math.min(display.bounds.x + display.bounds.width - width, Math.round(payload.x)),
  )
  const y = Math.max(
    display.bounds.y,
    Math.min(display.bounds.y + display.bounds.height - height, Math.round(payload.y)),
  )

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    fullscreenable: false,
    minimizable: false,
    maximizable: false,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  win.setAlwaysOnTop(true, 'floating')
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  })
  activePinWindows.add(win)
  win.on('closed', () => {
    activePinWindows.delete(win)
  })
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.showInactive()
  })

  const messages = resolveCaptureMessages(payload.locale, payload.messages)
  const dataUrl = `data:image/png;base64,${pngBuffer.toString('base64')}`
  void win.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(buildPinHtml(dataUrl, payload.locale ?? 'zh-CN', messages))}`,
  )
}

export function closeAllPinnedCaptureWindows(): void {
  for (const win of activePinWindows) {
    if (!win.isDestroyed()) win.destroy()
  }
  activePinWindows.clear()
}
