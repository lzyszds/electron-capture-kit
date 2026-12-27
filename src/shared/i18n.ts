export type CaptureBuiltInLocale = 'zh-CN' | 'en'
export type CaptureLocale = CaptureBuiltInLocale | (string & {})

export interface CaptureLocalePack {
  locale: CaptureLocale
  /** 缺失文案的回落内置底包；不传时 zh-* 回落到 'zh-CN'，其余回落到 'en' */
  fallback?: CaptureBuiltInLocale
  messages: Partial<CaptureMessages>
}

export interface CaptureMessages {
  // ─── Common / Dialogs ──────────────────────────────────────────────
  'common.cancel': string
  'common.close': string
  'common.done': string
  'common.copy': string
  'common.copied': string
  'common.copying': string
  'common.save': string
  'common.saving': string
  'common.savePng': string
  'common.pin': string
  'common.undo': string
  'common.redo': string
  'common.dragToolbar': string
  'common.closeWithEsc': string

  // ─── Main process / Permission / Errors ────────────────────────────
  'error.unsupportedPlatform': string
  'error.overlayTimeout': string
  'error.captureFailedTitle': string
  'error.deliverFailedTitle': string
  'error.overlayLoadFailedTitle': string
  'error.rendererGone': string
  'error.invalidSession': string
  'error.imageDecodeFailed': string
  'error.canvasUnavailable': string
  'error.outputCanvasUnavailable': string
  'error.baseImageNotReady': string
  'error.encodeFailed': string
  'error.cropFailed': string
  'error.saveFailed': string
  'error.pinFailed': string
  'error.copyClipboardFailed': string
  'error.recordingClipboardUnsupported': string
  'permission.screenTitle': string
  'permission.screenRestricted': string
  'permission.screenDenied': string
  'permission.gotIt': string
  'permission.openSettings': string
  'dialog.saveScreenshotTitle': string
  'dialog.pngFilterName': string
  'dialog.saveGifTitle': string
  'dialog.saveVideoTitle': string
  'dialog.mp4FilterName': string
  'dialog.webmFilterName': string
  'dialog.gifFilterName': string

  // ─── Pin Window ────────────────────────────────────────────────────
  'pin.ghost': string
  'pin.closeTitle': string

  // ─── Mode Bar & Hide Main Window ───────────────────────────────────
  'mode.switcherAria': string
  'mode.region': string
  'mode.scroll': string
  'mode.video': string
  'mode.hideMainWindow': string
  'mode.hideMainWindowOnTitle': string
  'mode.hideMainWindowOffTitle': string
  'mode.hideMainWindowOnToast': string
  'mode.hideMainWindowOffToast': string
  'mode.hideMainWindowFailedToast': string
  'mode.reselect': string
  'mode.reselectTitle': string
  'mode.scrollToast': string
  'mode.videoToast': string

  // ─── Selection & Magnifier ─────────────────────────────────────────
  'selection.aria': string
  'selection.styleBadge': string
  'selection.windowClickHint': string
  'magnifier.copyHint': string
  'magnifier.copiedToast': string
  'eyedropper.copiedToast': string

  // ─── Tools & Styles ────────────────────────────────────────────────
  'tool.groupAria': string
  'tool.select': string
  'tool.rect': string
  'tool.ellipse': string
  'tool.arrow': string
  'tool.pen': string
  'tool.highlighter': string
  'tool.text': string
  'tool.step': string
  'tool.mosaic': string
  'tool.mosaicShort': string
  'tool.spotlight': string
  'tool.eyedropper': string
  'tool.ocr': string
  'tool.ocrTip': string
  'tool.eyedropperTip': string
  'tool.undoTip': string
  'tool.redoTip': string
  'tool.pinTip': string
  'tool.savePngTip': string
  'tool.cancelTip': string
  'tool.doneTip': string
  'tool.outputGroupAria': string
  'tool.textPlaceholder': string
  'tool.textAria': string
  'style.pixelMosaic': string
  'style.gaussianBlur': string
  'style.granularity': string
  'style.strokeWidthAria': string
  'style.strokeWidthItem': string
  'style.stroke': string
  'style.fill': string
  'style.cornerRadius': string
  'style.shadow': string

  // ─── Scroll Capture ────────────────────────────────────────────────
  'scroll.modeAria': string
  'scroll.manual': string
  'scroll.auto': string
  'scroll.start': string
  'scroll.autoHint': string
  'scroll.manualHint': string
  'scroll.framesStat': string
  'scroll.previewStat': string
  'scroll.previewAlt': string
  'scroll.copyDone': string
  'scroll.maxHeightDone': string
  'scroll.reachedBottomDone': string
  'scroll.manualDone': string
  'scroll.autoUnsupportedToast': string
  'scroll.notReady': string
  'scroll.encodeFailed': string
  'scroll.frameDecodeFailed': string
  'scroll.frameCanvasFailed': string
  'scroll.copyFailed': string
  'scroll.saveFailed': string
  'scroll.pinFailed': string

  // ─── Screen Recording & Preview ────────────────────────────────────
  'record.formatAria': string
  'record.video': string
  'record.fpsAria': string
  'record.qualityLabel': string
  'record.qualityAria': string
  'record.quality480p': string
  'record.quality720p': string
  'record.qualityOriginal': string
  'record.delayLabel': string
  'record.delayAria': string
  'record.delayNow': string
  'record.delayNowTitle': string
  'record.delaySecTitle': string
  'record.startGif': string
  'record.startVideo': string
  'record.startAfterDelayGif': string
  'record.startAfterDelayVideo': string
  'record.startingSoon': string
  'record.cancelCountdown': string
  'record.paused': string
  'record.resume': string
  'record.pause': string
  'record.cancelTip': string
  'record.cancelAria': string
  'record.stop': string
  'record.noSourceToast': string
  'record.startFailed': string
  'record.generateFailed': string
  'record.gifMaxDurationAutoStop': string
  'record.streamInitFailed': string
  'record.invalidFrameSize': string
  'record.canvasCreateFailed': string
  'record.ended': string
  'record.noGifFrames': string

  'preview.title': string
  'preview.formatGif': string
  'preview.formatMp4': string
  'preview.formatWebm': string
  'preview.generating': string
  'preview.loading': string
  'preview.encodingGif': string
  'preview.encodingFrames': string
  'preview.preparingFrames': string
  'preview.gifAlt': string
  'preview.rerecord': string
  'preview.savedFile': string
  'preview.saveGif': string
  'preview.saveVideo': string
  'preview.closeWindowAria': string
  'preview.playVideoAria': string
  'preview.playAria': string
  'preview.pauseAria': string
  'preview.progressAria': string
  'preview.speedTitle': string
  'preview.loopOnTitle': string
  'preview.loopOffTitle': string
  'preview.loopAria': string
  'preview.gifDataMissing': string
  'preview.gifCommitFailed': string
  'preview.gifEncodeFailed': string

  // ─── OCR & Inline Translate ────────────────────────────────────────
  'ocr.unsupported': string
  'ocr.engineNotReady': string
  'ocr.noTextFound': string
  'ocr.failed': string
  'ocr.canvasFailed': string
  'ocr.running': string
  'ocr.runningWithCount': string
  'ocr.recognizedCount': string
  'ocr.translating': string
  'ocr.translatedCount': string
  'ocr.translateFailed': string
  'ocr.switchTargetTitle': string
  'ocr.targetPrefix': string
  'ocr.langZh': string
  'ocr.langEn': string
  'ocr.langJa': string
  'ocr.langKo': string
  'ocr.inlineTranslation': string
  'ocr.showTranslation': string
  'ocr.translatingBtn': string
  'ocr.translateBtn': string
  'ocr.reRecognize': string
  'ocr.highlightBoxes': string
  'ocr.copyAllTranslations': string
  'ocr.copyAllText': string
  'ocr.copiedAllTranslationsToast': string
  'ocr.copiedAllTextToast': string
  'ocr.copiedSelectionToast': string
  'ocr.copiedLinePrefix': string
  'ocr.copiedTranslationPrefix': string
  'ocr.lineClickToCopy': string
  'ocr.lineTranslatedTooltip': string
}

export const ZH_CN_MESSAGES: CaptureMessages = {
  'common.cancel': '取消',
  'common.close': '关闭',
  'common.done': '完成',
  'common.copy': '复制',
  'common.copied': '已复制',
  'common.copying': '复制中...',
  'common.save': '保存',
  'common.saving': '保存中...',
  'common.savePng': '保存 PNG',
  'common.pin': '置顶贴图',
  'common.undo': '撤销',
  'common.redo': '重做',
  'common.dragToolbar': '拖拽移动工具栏',
  'common.closeWithEsc': '关闭（Esc）',

  'error.unsupportedPlatform': '截图仅支持 macOS 和 Windows',
  'error.overlayTimeout': '截图界面加载超时，请重试',
  'error.captureFailedTitle': '截图失败',
  'error.deliverFailedTitle': '截图交付失败',
  'error.overlayLoadFailedTitle': '截图界面加载失败',
  'error.rendererGone': '截图渲染进程已退出',
  'error.invalidSession': '截图会话无效',
  'error.imageDecodeFailed': '截图解码失败',
  'error.canvasUnavailable': '当前环境拿不到画布',
  'error.outputCanvasUnavailable': '当前环境拿不到输出画布',
  'error.baseImageNotReady': '截图底图未就绪',
  'error.encodeFailed': '截图编码失败',
  'error.cropFailed': '裁剪失败',
  'error.saveFailed': '保存失败',
  'error.pinFailed': '贴图失败',
  'error.copyClipboardFailed': '复制到剪贴板失败',
  'error.recordingClipboardUnsupported': '当前系统暂不支持复制视频文件到剪贴板',
  'permission.screenTitle': '需要「屏幕录制」权限才能截图',
  'permission.screenRestricted': '当前系统策略限制了屏幕录制权限，无法授权。',
  'permission.screenDenied': '请在系统设置 → 隐私与安全性 → 屏幕录制里勾选 {appName}，然后重试。',
  'permission.gotIt': '知道了',
  'permission.openSettings': '打开设置',
  'dialog.saveScreenshotTitle': '保存截图',
  'dialog.pngFilterName': 'PNG 图片',
  'dialog.saveGifTitle': '保存 GIF 动图',
  'dialog.saveVideoTitle': '保存录屏视频',
  'dialog.mp4FilterName': 'MP4 视频',
  'dialog.webmFilterName': 'WebM 视频',
  'dialog.gifFilterName': 'GIF 动图',

  'pin.ghost': '半透明',
  'pin.closeTitle': '关闭贴图',

  'mode.switcherAria': '截屏模式切换',
  'mode.region': '截图',
  'mode.scroll': '长截图',
  'mode.video': '录屏',
  'mode.hideMainWindow': '隐藏主窗',
  'mode.hideMainWindowOnTitle': '截图/录屏时自动隐藏应用主窗口（点击关闭）',
  'mode.hideMainWindowOffTitle': '点击隐藏当前应用主窗口并刷新底图',
  'mode.hideMainWindowOnToast': '已隐藏主窗口（下次截屏自动隐藏）',
  'mode.hideMainWindowOffToast': '已显示主窗口',
  'mode.hideMainWindowFailedToast': '切换隐藏主窗口失败',
  'mode.reselect': '重选',
  'mode.reselectTitle': '重新框选区域',
  'mode.scrollToast': '长截图模式：框选滚动区域后可选择手动或自动滚动拼接',
  'mode.videoToast': '录屏模式：框选录制区域后可选择视频或 GIF 格式录制',

  'selection.aria': '截图框选区域',
  'selection.styleBadge': 'R{radius} · 阴影{shadow}',
  'selection.windowClickHint': '· {title} (单击捕获)',
  'magnifier.copyHint': '按 C 复制',
  'magnifier.copiedToast': '已复制像素色值 {hex}',
  'eyedropper.copiedToast': '已复制当前像素色值 {hex}',

  'tool.groupAria': '标注与识别工具',
  'tool.select': '选区',
  'tool.rect': '矩形',
  'tool.ellipse': '椭圆',
  'tool.arrow': '箭头',
  'tool.pen': '画笔',
  'tool.highlighter': '荧光笔',
  'tool.text': '文字',
  'tool.step': '步骤序号',
  'tool.mosaic': '马赛克 / 模糊',
  'tool.mosaicShort': '马赛克',
  'tool.spotlight': '聚光灯',
  'tool.eyedropper': '取色器',
  'tool.ocr': 'OCR 识字',
  'tool.ocrTip': 'OCR 识字 (O)',
  'tool.eyedropperTip': '像素取色 (I)',
  'tool.undoTip': '撤销 (⌘Z)',
  'tool.redoTip': '重做 (⌘Y)',
  'tool.pinTip': '置顶贴图 (F3)',
  'tool.savePngTip': '保存 PNG (⌘S)',
  'tool.cancelTip': '取消 (Esc)',
  'tool.doneTip': '复制并完成 (Enter)',
  'tool.outputGroupAria': '输出操作',
  'tool.textPlaceholder': '输入文字，回车确认',
  'tool.textAria': '标注文字',
  'style.pixelMosaic': '像素打码',
  'style.gaussianBlur': '高斯模糊',
  'style.granularity': '粒度',
  'style.strokeWidthAria': '线宽',
  'style.strokeWidthItem': '粗细 {index}',
  'style.stroke': '描边',
  'style.fill': '填充',
  'style.cornerRadius': '圆角',
  'style.shadow': '阴影',

  'scroll.modeAria': '滚动方式',
  'scroll.manual': '手动滚动',
  'scroll.auto': '自动滚动',
  'scroll.start': '开始拼接',
  'scroll.autoHint': '自动滚动拼接中',
  'scroll.manualHint': '请滚动选区内容',
  'scroll.framesStat': '{frames} 帧 · {width}×{height}',
  'scroll.previewStat': '已拼接 {frames} 帧 · {width} × {height} px',
  'scroll.previewAlt': '长截图预览',
  'scroll.copyDone': '复制完成',
  'scroll.maxHeightDone': '已达到最大拼接高度，自动完成',
  'scroll.reachedBottomDone': '已滚到底部，长截图拼接完成',
  'scroll.manualDone': '长截图拼接完成',
  'scroll.autoUnsupportedToast': '当前平台暂不支持自动滚轮，已切换为手动滚动',
  'scroll.notReady': '长截图结果未就绪',
  'scroll.encodeFailed': '长截图编码失败',
  'scroll.frameDecodeFailed': '长截图帧解码失败',
  'scroll.frameCanvasFailed': '无法创建帧画布',
  'scroll.copyFailed': '长截图复制失败',
  'scroll.saveFailed': '长截图保存失败',
  'scroll.pinFailed': '长截图贴图失败',

  'record.formatAria': '录制格式',
  'record.video': '视频',
  'record.fpsAria': '帧率',
  'record.qualityLabel': '清晰度',
  'record.qualityAria': '录制清晰度',
  'record.quality480p': '标准 480p',
  'record.quality720p': '高清 720p',
  'record.qualityOriginal': '原图',
  'record.delayLabel': '延迟',
  'record.delayAria': '延迟开始录制',
  'record.delayNow': '立即',
  'record.delayNowTitle': '立即开始录制',
  'record.delaySecTitle': '延迟 {sec} 秒后开始录制',
  'record.startGif': '开始录 GIF',
  'record.startVideo': '开始录制',
  'record.startAfterDelayGif': '{sec}s 后录 GIF',
  'record.startAfterDelayVideo': '{sec}s 后录制',
  'record.startingSoon': '即将开始录制',
  'record.cancelCountdown': '取消倒计时',
  'record.paused': '已暂停',
  'record.resume': '继续录制',
  'record.pause': '暂停录制',
  'record.cancelTip': '取消录制 (Esc)',
  'record.cancelAria': '取消录制',
  'record.stop': '结束录制',
  'record.noSourceToast': '未能获取当前屏幕录制源，请检查屏幕录制权限',
  'record.startFailed': '启动录屏失败',
  'record.generateFailed': '录屏生成失败',
  'record.gifMaxDurationAutoStop': '已达到 GIF 最长 60 秒录制限制，自动结束',
  'record.streamInitFailed': '屏幕视频流初始化失败',
  'record.invalidFrameSize': '无法获取有效的屏幕画面尺寸',
  'record.canvasCreateFailed': '无法创建录制画布',
  'record.ended': '录制已结束',
  'record.noGifFrames': '未采集到任何 GIF 画面帧',

  'preview.title': '录屏预览',
  'preview.formatGif': 'GIF 动图',
  'preview.formatMp4': 'MP4 视频',
  'preview.formatWebm': 'WebM 视频',
  'preview.generating': '正在生成...',
  'preview.loading': '正在加载录屏预览...',
  'preview.encodingGif': '正在生成高清 GIF',
  'preview.encodingFrames': '已编码 {done} / {total} 帧 · {width} × {height} px',
  'preview.preparingFrames': '正在准备画面帧...',
  'preview.gifAlt': 'GIF 录屏预览',
  'preview.rerecord': '重新录制',
  'preview.savedFile': '已保存 {name}',
  'preview.saveGif': '保存 GIF',
  'preview.saveVideo': '保存视频',
  'preview.closeWindowAria': '关闭窗口',
  'preview.playVideoAria': '播放视频',
  'preview.playAria': '播放',
  'preview.pauseAria': '暂停',
  'preview.progressAria': '播放进度',
  'preview.speedTitle': '切换播放倍速',
  'preview.loopOnTitle': '已开启循环播放',
  'preview.loopOffTitle': '点击开启循环播放',
  'preview.loopAria': '循环播放',
  'preview.gifDataMissing': '未能读取待编码的 GIF 帧数据',
  'preview.gifCommitFailed': 'GIF 编码结果写入失败',
  'preview.gifEncodeFailed': 'GIF 编码失败',

  'ocr.unsupported': '当前环境不支持本地文字识别',
  'ocr.engineNotReady': '本地 OCR 识别引擎未就绪',
  'ocr.noTextFound': '未在选区内识别到文字',
  'ocr.failed': '文字识别失败',
  'ocr.canvasFailed': '无法创建识别画布',
  'ocr.running': '正在识别文字…',
  'ocr.runningWithCount': '正在识别… 已出 {count} 处',
  'ocr.recognizedCount': '已识别 {count} 处文本',
  'ocr.translating': '正在译为{lang}…',
  'ocr.translatedCount': '已译 {count} 处',
  'ocr.translateFailed': '翻译失败',
  'ocr.switchTargetTitle': '切换翻译目标语言',
  'ocr.targetPrefix': '译→{lang}',
  'ocr.langZh': '中',
  'ocr.langEn': '英',
  'ocr.langJa': '日',
  'ocr.langKo': '韩',
  'ocr.inlineTranslation': '原位译文',
  'ocr.showTranslation': '显示译文',
  'ocr.translatingBtn': '翻译中…',
  'ocr.translateBtn': '翻译',
  'ocr.reRecognize': '重新识别',
  'ocr.highlightBoxes': '文本高亮',
  'ocr.copyAllTranslations': '复制译文',
  'ocr.copyAllText': '复制全部',
  'ocr.copiedAllTranslationsToast': '已复制全部 {count} 处译文',
  'ocr.copiedAllTextToast': '已复制全部 {count} 处识别文本',
  'ocr.copiedSelectionToast': '已复制选中文字',
  'ocr.copiedLinePrefix': '已复制：',
  'ocr.copiedTranslationPrefix': '已复制译文：',
  'ocr.lineClickToCopy': '单击复制：{text}',
  'ocr.lineTranslatedTooltip': '原文：{text}\n译文：{translated}\n（单击复制译文）',
}

export const EN_MESSAGES: CaptureMessages = {
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.done': 'Done',
  'common.copy': 'Copy',
  'common.copied': 'Copied',
  'common.copying': 'Copying...',
  'common.save': 'Save',
  'common.saving': 'Saving...',
  'common.savePng': 'Save PNG',
  'common.pin': 'Pin to Screen',
  'common.undo': 'Undo',
  'common.redo': 'Redo',
  'common.dragToolbar': 'Drag toolbar',
  'common.closeWithEsc': 'Close (Esc)',

  'error.unsupportedPlatform': 'Screen capture is only supported on macOS and Windows',
  'error.overlayTimeout': 'Capture overlay timed out, please try again',
  'error.captureFailedTitle': 'Capture Failed',
  'error.deliverFailedTitle': 'Capture Delivery Failed',
  'error.overlayLoadFailedTitle': 'Failed to Load Capture Overlay',
  'error.rendererGone': 'Capture renderer process exited',
  'error.invalidSession': 'Invalid capture session',
  'error.imageDecodeFailed': 'Failed to decode screenshot',
  'error.canvasUnavailable': 'Canvas is unavailable',
  'error.outputCanvasUnavailable': 'Output canvas is unavailable',
  'error.baseImageNotReady': 'Base screenshot is not ready',
  'error.encodeFailed': 'Failed to encode screenshot',
  'error.cropFailed': 'Crop failed',
  'error.saveFailed': 'Save failed',
  'error.pinFailed': 'Pin failed',
  'error.copyClipboardFailed': 'Failed to copy to clipboard',
  'error.recordingClipboardUnsupported': 'Copying video files to clipboard is not supported on this OS',
  'permission.screenTitle': 'Screen Recording permission required',
  'permission.screenRestricted': 'Screen recording is restricted by system policy.',
  'permission.screenDenied': 'Enable {appName} in System Settings → Privacy & Security → Screen Recording, then try again.',
  'permission.gotIt': 'Got it',
  'permission.openSettings': 'Open Settings',
  'dialog.saveScreenshotTitle': 'Save Screenshot',
  'dialog.pngFilterName': 'PNG Image',
  'dialog.saveGifTitle': 'Save GIF',
  'dialog.saveVideoTitle': 'Save Recording',
  'dialog.mp4FilterName': 'MP4 Video',
  'dialog.webmFilterName': 'WebM Video',
  'dialog.gifFilterName': 'GIF Animation',

  'pin.ghost': 'Translucent',
  'pin.closeTitle': 'Close pin',

  'mode.switcherAria': 'Capture mode switcher',
  'mode.region': 'Capture',
  'mode.scroll': 'Scroll',
  'mode.video': 'Record',
  'mode.hideMainWindow': 'Hide Window',
  'mode.hideMainWindowOnTitle': 'Hide app window while capturing (click to disable)',
  'mode.hideMainWindowOffTitle': 'Hide app window and refresh screenshot',
  'mode.hideMainWindowOnToast': 'Main window hidden (auto-hide next time)',
  'mode.hideMainWindowOffToast': 'Main window shown',
  'mode.hideMainWindowFailedToast': 'Failed to toggle main window visibility',
  'mode.reselect': 'Reselect',
  'mode.reselectTitle': 'Reselect region',
  'mode.scrollToast': 'Scroll capture: select a scrollable area for manual or auto stitching',
  'mode.videoToast': 'Record mode: select an area to record Video or GIF',

  'selection.aria': 'Capture selection area',
  'selection.styleBadge': 'R{radius} · Shadow {shadow}',
  'selection.windowClickHint': '· {title} (Click to capture)',
  'magnifier.copyHint': 'Press C to copy',
  'magnifier.copiedToast': 'Copied color {hex}',
  'eyedropper.copiedToast': 'Copied pixel color {hex}',

  'tool.groupAria': 'Annotation and OCR tools',
  'tool.select': 'Select',
  'tool.rect': 'Rectangle',
  'tool.ellipse': 'Ellipse',
  'tool.arrow': 'Arrow',
  'tool.pen': 'Pen',
  'tool.highlighter': 'Highlighter',
  'tool.text': 'Text',
  'tool.step': 'Step',
  'tool.mosaic': 'Mosaic / Blur',
  'tool.mosaicShort': 'Mosaic',
  'tool.spotlight': 'Spotlight',
  'tool.eyedropper': 'Eyedropper',
  'tool.ocr': 'OCR',
  'tool.ocrTip': 'Extract Text (O)',
  'tool.eyedropperTip': 'Color Picker (I)',
  'tool.undoTip': 'Undo (⌘Z)',
  'tool.redoTip': 'Redo (⌘Y)',
  'tool.pinTip': 'Pin to Screen (F3)',
  'tool.savePngTip': 'Save PNG (⌘S)',
  'tool.cancelTip': 'Cancel (Esc)',
  'tool.doneTip': 'Copy & Done (Enter)',
  'tool.outputGroupAria': 'Output actions',
  'tool.textPlaceholder': 'Type text, press Enter',
  'tool.textAria': 'Annotation text',
  'style.pixelMosaic': 'Pixelate',
  'style.gaussianBlur': 'Blur',
  'style.granularity': 'Size',
  'style.strokeWidthAria': 'Stroke width',
  'style.strokeWidthItem': 'Size {index}',
  'style.stroke': 'Stroke',
  'style.fill': 'Fill',
  'style.cornerRadius': 'Radius',
  'style.shadow': 'Shadow',

  'scroll.modeAria': 'Scroll mode',
  'scroll.manual': 'Manual',
  'scroll.auto': 'Auto',
  'scroll.start': 'Start',
  'scroll.autoHint': 'Auto-scrolling…',
  'scroll.manualHint': 'Scroll inside selection',
  'scroll.framesStat': '{frames} frames · {width}×{height}',
  'scroll.previewStat': '{frames} frames · {width} × {height} px',
  'scroll.previewAlt': 'Scroll capture preview',
  'scroll.copyDone': 'Copy & Done',
  'scroll.maxHeightDone': 'Max height reached, finished automatically',
  'scroll.reachedBottomDone': 'Reached bottom, stitching complete',
  'scroll.manualDone': 'Scroll capture complete',
  'scroll.autoUnsupportedToast': 'Auto-scroll is not supported on this platform, switched to manual',
  'scroll.notReady': 'Scroll capture is not ready',
  'scroll.encodeFailed': 'Failed to encode scroll capture',
  'scroll.frameDecodeFailed': 'Failed to decode scroll frame',
  'scroll.frameCanvasFailed': 'Failed to create frame canvas',
  'scroll.copyFailed': 'Failed to copy scroll capture',
  'scroll.saveFailed': 'Failed to save scroll capture',
  'scroll.pinFailed': 'Failed to pin scroll capture',

  'record.formatAria': 'Recording format',
  'record.video': 'Video',
  'record.fpsAria': 'Frame rate',
  'record.qualityLabel': 'Quality',
  'record.qualityAria': 'Recording quality',
  'record.quality480p': '480p',
  'record.quality720p': '720p',
  'record.qualityOriginal': 'Original',
  'record.delayLabel': 'Delay',
  'record.delayAria': 'Recording countdown',
  'record.delayNow': 'Now',
  'record.delayNowTitle': 'Start immediately',
  'record.delaySecTitle': 'Start after {sec}s delay',
  'record.startGif': 'Record GIF',
  'record.startVideo': 'Record',
  'record.startAfterDelayGif': 'GIF in {sec}s',
  'record.startAfterDelayVideo': 'Record in {sec}s',
  'record.startingSoon': 'Starting recording…',
  'record.cancelCountdown': 'Cancel',
  'record.paused': 'Paused',
  'record.resume': 'Resume',
  'record.pause': 'Pause',
  'record.cancelTip': 'Cancel recording (Esc)',
  'record.cancelAria': 'Cancel recording',
  'record.stop': 'Stop',
  'record.noSourceToast': 'Failed to get screen source, please check Screen Recording permission',
  'record.startFailed': 'Failed to start recording',
  'record.generateFailed': 'Failed to generate recording',
  'record.gifMaxDurationAutoStop': 'GIF 60s limit reached, stopped automatically',
  'record.streamInitFailed': 'Failed to initialize screen video stream',
  'record.invalidFrameSize': 'Invalid screen frame dimensions',
  'record.canvasCreateFailed': 'Failed to create recording canvas',
  'record.ended': 'Recording ended',
  'record.noGifFrames': 'No GIF frames captured',

  'preview.title': 'Recording Preview',
  'preview.formatGif': 'GIF',
  'preview.formatMp4': 'MP4 Video',
  'preview.formatWebm': 'WebM Video',
  'preview.generating': 'Generating...',
  'preview.loading': 'Loading preview...',
  'preview.encodingGif': 'Encoding GIF',
  'preview.encodingFrames': 'Encoded {done} / {total} frames · {width} × {height} px',
  'preview.preparingFrames': 'Preparing frames...',
  'preview.gifAlt': 'GIF recording preview',
  'preview.rerecord': 'Re-record',
  'preview.savedFile': 'Saved {name}',
  'preview.saveGif': 'Save GIF',
  'preview.saveVideo': 'Save Video',
  'preview.closeWindowAria': 'Close window',
  'preview.playVideoAria': 'Play video',
  'preview.playAria': 'Play',
  'preview.pauseAria': 'Pause',
  'preview.progressAria': 'Playback progress',
  'preview.speedTitle': 'Playback speed',
  'preview.loopOnTitle': 'Loop enabled',
  'preview.loopOffTitle': 'Enable loop',
  'preview.loopAria': 'Loop playback',
  'preview.gifDataMissing': 'Failed to read GIF frames',
  'preview.gifCommitFailed': 'Failed to commit encoded GIF',
  'preview.gifEncodeFailed': 'GIF encoding failed',

  'ocr.unsupported': 'Local OCR is not supported',
  'ocr.engineNotReady': 'OCR engine is not ready',
  'ocr.noTextFound': 'No text detected in selection',
  'ocr.failed': 'OCR failed',
  'ocr.canvasFailed': 'Failed to create OCR canvas',
  'ocr.running': 'Recognizing text…',
  'ocr.runningWithCount': 'Recognizing… {count} found',
  'ocr.recognizedCount': '{count} text blocks',
  'ocr.translating': 'Translating to {lang}…',
  'ocr.translatedCount': '{count} translated',
  'ocr.translateFailed': 'Translation failed',
  'ocr.switchTargetTitle': 'Switch target language',
  'ocr.targetPrefix': '→ {lang}',
  'ocr.langZh': 'ZH',
  'ocr.langEn': 'EN',
  'ocr.langJa': 'JA',
  'ocr.langKo': 'KO',
  'ocr.inlineTranslation': 'Inline',
  'ocr.showTranslation': 'Show',
  'ocr.translatingBtn': 'Translating…',
  'ocr.translateBtn': 'Translate',
  'ocr.reRecognize': 'Retry',
  'ocr.highlightBoxes': 'Highlights',
  'ocr.copyAllTranslations': 'Copy Translation',
  'ocr.copyAllText': 'Copy All',
  'ocr.copiedAllTranslationsToast': 'Copied all {count} translations',
  'ocr.copiedAllTextToast': 'Copied all {count} text blocks',
  'ocr.copiedSelectionToast': 'Copied selected text',
  'ocr.copiedLinePrefix': 'Copied: ',
  'ocr.copiedTranslationPrefix': 'Copied translation: ',
  'ocr.lineClickToCopy': 'Click to copy: {text}',
  'ocr.lineTranslatedTooltip': 'Original: {text}\nTranslation: {translated}\n(Click to copy)',
}

const BUILTIN_MAP: Record<CaptureBuiltInLocale, CaptureMessages> = {
  'zh-CN': ZH_CN_MESSAGES,
  en: EN_MESSAGES,
}

const registeredLocalePacks = new Map<string, CaptureLocalePack>()

function canonicalLocaleKey(locale: string): string {
  return locale.trim().toLowerCase().replace(/_/g, '-')
}

export function normalizeBuiltInLocale(locale?: string): CaptureBuiltInLocale {
  if (!locale) return 'zh-CN'
  const lower = canonicalLocaleKey(locale)
  if (lower === 'zh' || lower.startsWith('zh-')) {
    return 'zh-CN'
  }
  return 'en'
}

/**
 * 以插件方式注册额外语言包（例如 zh-HK、ja-JP、ko-KR 等）。
 * 注册后在 locale / getLocale 返回对应语种时自动生效，未覆盖的 key 自动回落到内置底包。
 */
export function registerCaptureLocale(pack: CaptureLocalePack): void
export function registerCaptureLocale(
  locale: CaptureLocale,
  messages: Partial<CaptureMessages>,
  fallback?: CaptureBuiltInLocale,
): void
export function registerCaptureLocale(
  localeOrPack: CaptureLocale | CaptureLocalePack,
  messages?: Partial<CaptureMessages>,
  fallback?: CaptureBuiltInLocale,
): void {
  const pack: CaptureLocalePack =
    typeof localeOrPack === 'string'
      ? { locale: localeOrPack, messages: messages ?? {}, fallback }
      : localeOrPack
  const key = canonicalLocaleKey(pack.locale)
  if (!key) return
  registeredLocalePacks.set(key, pack)
}

export function registerCaptureLocales(packs: readonly CaptureLocalePack[]): void {
  for (const pack of packs) {
    registerCaptureLocale(pack)
  }
}

export function unregisterCaptureLocale(locale: CaptureLocale): boolean {
  return registeredLocalePacks.delete(canonicalLocaleKey(locale))
}

export function getRegisteredCaptureLocales(): string[] {
  return Array.from(registeredLocalePacks.keys())
}

function findLocalePack(
  locale: string | undefined,
  localPacks?: ReadonlyMap<string, CaptureLocalePack>,
): CaptureLocalePack | undefined {
  if (!locale) return undefined
  const key = canonicalLocaleKey(locale)
  if (!key) return undefined
  const prefix = key.split('-')[0]

  if (localPacks) {
    const exact = localPacks.get(key)
    if (exact) return exact
    const byPrefix = localPacks.get(prefix)
    if (byPrefix) return byPrefix
  }

  return registeredLocalePacks.get(key) ?? registeredLocalePacks.get(prefix)
}

export function resolveCaptureMessages(
  locale?: string,
  overrides?: Partial<CaptureMessages>,
  localPacks?: ReadonlyMap<string, CaptureLocalePack>,
): CaptureMessages {
  const pack = findLocalePack(locale, localPacks)
  const baseLocale = pack?.fallback ?? normalizeBuiltInLocale(locale)
  const base = BUILTIN_MAP[baseLocale]
  const merged: CaptureMessages = { ...base }
  if (pack?.messages) {
    for (const [key, value] of Object.entries(pack.messages)) {
      if (typeof value === 'string') {
        merged[key as keyof CaptureMessages] = value
      }
    }
  }
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (typeof value === 'string') {
        merged[key as keyof CaptureMessages] = value
      }
    }
  }
  return merged
}

export function formatCaptureMessage(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  )
}

export type CaptureTranslator = (
  key: keyof CaptureMessages,
  params?: Record<string, string | number>,
) => string

export function createCaptureTranslator(
  messages?: Partial<CaptureMessages>,
  locale?: string,
): CaptureTranslator {
  const dict = resolveCaptureMessages(locale, messages)
  return (key, params) => formatCaptureMessage(dict[key], params)
}
