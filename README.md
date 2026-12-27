# electron-capture-kit

一套面向 Electron 桌面应用的专业级截图、标注、贴图、长截图与区域录屏（MP4 / WebM / GIF）工具库。

无需修改宿主项目的前端构建配置，也不依赖宿主的前端框架（React / Vue / Svelte / 纯 HTML 均可直接接入）：遮罩窗、录屏预览窗与独立 Preload 均已预构建在包内，主进程几行代码即可集成。

## 核心特性

- **零感唤起与预热**：支持后台常驻预热遮罩窗口，macOS 原生 N-API 插件支持 `nonactivatingPanel`（不抢前台应用焦点、不切 Space）、关闭系统弹出动画、两阶段防闪显屏。
- **零 base64 内存传输**：通过自定义特权协议直接从主进程内存提供 Retina 底图与录屏视频 Range 流，避免 IPC 序列化大字符串。
- **完整截图与标注**：多显示器光标跟随、macOS `screencapture` 保阴影抓屏 + `desktopCapturer` 回退、Z 序窗口自动吸附、像素放大镜与取色、矩形/椭圆/箭头/画笔/荧光笔/马赛克/序号/文字标注、撤销重做、圆角与阴影实时调节。
- **贴图置顶**：一键将截图以透明无边框置顶窗贴在桌面，支持拖拽、半透明切换、双击或按 Esc 关闭。
- **滚动长截图**：支持手动滚动与 macOS 自动像素级滚轮注入，内置行特征重叠检测与实时缩略图预览，采集期间自动开启窗口内容保护防止工具栏被录进长图。
- **区域录屏与 GIF 动图**：支持 MP4 / WebM / 纯前端 GIF 延迟编码，自带独立预览与保存窗口，支持一键将视频/GIF 文件写入系统文件剪贴板（可直接粘贴至微信、飞书、访达或资源管理器）。
- **可插拔原地 OCR**：不捆绑任何重型 OCR 模型，宿主按需注入 `ocrProvider`（支持流式分块回调）即可在选区内直接原位点亮文字框并复制。

## 安装

```bash
npm install electron-capture-kit
# 或在本地开发阶段通过相对路径引用
npm install file:../electron-capture-kit
```

## 快速接入

```ts
import { app, globalShortcut } from 'electron'
import { registerCaptureProtocol, createScreenCapture } from 'electron-capture-kit'

// 1. 必须在 app.whenReady() 之前注册自定义协议
registerCaptureProtocol()

app.whenReady().then(() => {
  // 2. 初始化截图套件
  const capture = createScreenCapture({
    theme: 'light', // 'light' | 'dark' | 'system'，也支持 { mode, accentColor, cssVars }
    onCapture: ({ png, destination }) => {
      // 返回 true 表示自行处理；不返回或返回 false 时，destination === 'screenshot' 会自动写入系统剪贴板
      console.log('captured bytes:', png.length, 'destination:', destination)
    },
    // 可选：接入任意 OCR 引擎后，遮罩工具栏自动显示「OCR 识字」按钮
    // ocrProvider: async (dataUrl, { emitChunk }) => { ... },
  })

  // 3. 后台预热，消除首次唤起延迟
  capture.warmUp()

  // 4. 绑定全局快捷键
  globalShortcut.register('CommandOrControl+Shift+A', () => {
    void capture.open('screenshot')
  })
})
```

## 配置项（`CaptureKitOptions`）

| 选项 | 类型 | 说明 |
|---|---|---|
| `protocolScheme` | `string` | 自定义协议名，需与 `registerCaptureProtocol(scheme)` 一致，默认 `'electron-capture'` |
| `appName` | `string` | macOS 权限引导弹窗中显示的应用名称，默认取 `app.getName()` |
| `useNonActivatingPanel` | `boolean` | macOS 是否启用无感面板原生增强，默认 `true`（如需上架 Mac App Store 请设为 `false`） |
| `nativeAddonPath` | `string` | 自定义 `nonactivating.node` 路径（如 `electron-builder` 的 `extraResources` 目录） |
| `theme` | `'light' \| 'dark' \| 'system' \| { mode?, accentColor?, cssVars? }` | 静态主题配置，默认 `'light'`；可传 `accentColor` 一键换主色或 `cssVars` 深度自定义 CSS 变量 |
| `getTheme` | `() => CaptureThemeConfig` | 动态返回当前主题（每次唤起截图或录屏预览窗时调用，优先级高于 `theme`） |
| `locale` | `'zh-CN' \| 'en' \| string` | 静态语言设置，默认内置简中（`'zh-CN'`）与英文（`'en'`） |
| `getLocale` | `() => CaptureLocale` | 动态读取当前语言（每次唤起截图/贴图/录屏预览窗时调用，优先级高于 `locale`） |
| `locales` | `CaptureLocalePack[]` | 插件式挂载额外语言包（如 `zh-HK`、`ja-JP`、`ko-KR`），也可通过 `registerCaptureLocale` 全局注册 |
| `messages` | `Partial<CaptureMessages>` | 静态文案覆盖字典，可用于微调局部文本 |
| `getMessages` | `(locale: string) => Partial<CaptureMessages> \| undefined` | 动态返回文案覆盖字典（优先级高于 `messages`） |
| `ensurePermission` | `() => boolean \| Promise<boolean>` | 可选：自定义屏幕录制权限前置校验（返回 `false` 中止截图，跳过内置弹窗） |
| `grabDisplay` | `(display: Display) => Buffer \| null \| Promise<Buffer \| null>` | 可选：自定义单屏抓图实现（返回 PNG Buffer，返回 `null`/抛错时自动回退内置抓屏） |
| `listVisibleWindows` | `() => CaptureWindowRect[] \| Promise<CaptureWindowRect[]>` | 可选：自定义 Z 序窗口枚举（全局 DIP 坐标）；传入后在 Windows 与 macOS 上均启用窗口吸附 |
| `getMainWindow` | `() => BrowserWindow \| null` | 提供宿主主窗口后，顶部栏自动开启「隐藏主窗」实时切换与无闪烁重抓底图 |
| `hideMainWindow` / `restoreMainWindow` | `(win: BrowserWindow) => boolean \| void \| Promise<...>` | 可选：自定义主窗口隐藏/恢复策略（如 macOS 透明隐藏不离 Dock、Windows 最小化） |
| `getHideMainWindow` / `setHideMainWindow` | `() => boolean` / `(v: boolean) => void` | 持久化「截图时隐藏主窗口」偏好 |
| `settingsStore` | `{ get, set }` | 持久化圆角与阴影样式配置；不传时使用内存状态 |
| `onCapture` | `(result) => boolean \| void` | 截图确认回调；返回 `true` 接管交付，否则默认写入系统剪贴板 |
| `onCancel` | `(reason) => void` | 截图取消回调 |
| `ocrProvider` | `OcrProvider` | 可选原地 OCR 识别插件（支持流式分块 `emitChunk`） |
| `translateProvider` | `InlineTranslateProvider` | 可选截图原位翻译插件（按 OCR 行原地覆盖实色译文块，支持中/英/日/韩切换） |

## 多语言插件扩展

默认内置简体中文（`zh-CN`）与英文（`en`）。如需支持繁体中文、日文、韩文等其他语言，可像插件一样按需注册语言包（未提供的 key 会自动回落到内置底包）：

```ts
import { registerCaptureLocale, createScreenCapture } from 'electron-capture-kit'

// 方式一：全局注册语言包插件
registerCaptureLocale('ja-JP', {
  'mode.region': 'スクリーンショット',
  'mode.scroll': 'ロングキャプチャ',
  'mode.video': '録画',
  'common.done': '完了',
})

// 方式二：初始化时按实例挂载
const capture = createScreenCapture({
  getLocale: () => currentAppLocale, // 例如 'zh-CN' | 'en-US' | 'ja-JP' | 'zh-HK'
  locales: [
    { locale: 'zh-HK', fallback: 'zh-CN', messages: zhHKMessages },
  ],
})
```

## 平台能力说明

- **macOS**：完整支持（保阴影抓屏、Universal `arm64 + x86_64` 无感面板原生模块、Z 序窗口吸附、手动/自动长截图、标注、贴图、MP4/WebM/GIF 录屏及文件剪贴板）。若未编译或禁用原生 `.node` 模块，会自动降级为纯 Electron 路径。
- **Windows**：内置支持基础框选、标注、贴图、手动滚动长截图、MP4/WebM/GIF 录屏及文件剪贴板；通过 `grabDisplay` 与 `listVisibleWindows` 钩子可无缝接入 `node-screenshots` 等原生模块，实现保阴影抓屏与 Z 序窗口自动吸附。

## 本地开发与构建

```bash
npm install
npm run build                  # 编译主进程、Preload 与渲染层静态产物
npm run build:native           # macOS 下编译当前架构 N-API 原生模块（可选）
npm run build:native:universal # macOS 下编译 arm64 + x86_64 通用二进制（可选）
npm run typecheck              # 全量 TypeScript 类型检查
```

## License

MIT
