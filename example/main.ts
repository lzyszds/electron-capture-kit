import { app, globalShortcut } from 'electron'
import { createScreenCapture, registerCaptureProtocol } from '../dist/main/index'

// 必须在 app.whenReady() 之前调用
registerCaptureProtocol()

app.whenReady().then(() => {
  const capture = createScreenCapture({
    appName: 'CaptureKit Demo',
    getTheme: () => 'glass',
    onCapture: ({ png, destination }) => {
      console.log(`[demo] captured ${png.length} bytes -> ${destination}`)
      // 返回 false 让库自动写入系统剪贴板
      return false
    },
  })

  capture.warmUp()

  globalShortcut.register('CommandOrControl+Shift+1', () => {
    void capture.open('screenshot')
  })

  // 启动后直接演示打开一次
  setTimeout(() => {
    void capture.open('screenshot')
  }, 600)
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})
