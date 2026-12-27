/*
 * 独立录屏预览与保存窗口（?recordingPreview=1）：
 * - 录制完成后全屏高优先级遮罩即刻关闭，改由本普通层级窗口承载预览与保存，
 *   确保系统文件夹保存弹窗（Sheet / 模态框）始终显示在最上方；
 * - 内置自研视频播放器（不使用浏览器原生 <video controls>），贴合全仓冷白毛玻璃 / 马卡龙视觉规范。
 */
import {
  Check,
  Copy,
  Download,
  Film,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Video,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createCaptureTranslator, type CaptureTranslator } from '../shared/i18n'
import type { RecordingPreviewMeta } from '../shared/types'
import { applyCaptureTheme, getCaptureBridge } from './bridge'
import { GifEncoder } from './gifEncoder'

type PreviewMeta = RecordingPreviewMeta

const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const
const DRAG_REGION_STYLE = { WebkitAppRegion: 'drag' } as CSSProperties
const NO_DRAG_REGION_STYLE = { WebkitAppRegion: 'no-drag' } as CSSProperties

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const total = Math.floor(seconds)
  const min = Math.floor(total / 60)
  const sec = total % 60
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/*
 * 仅服务本录屏预览窗的自研视频播放器（不进公共组件库）：
 * 隐藏浏览器原生黑色 controls，使用与主题令牌一致的悬浮毛玻璃播控条、
 * 自定义可拖拽进度条、倍速与循环开关。
 */
function CustomVideoPlayer({
  src,
  fallbackDurationSec,
  t,
}: {
  src: string
  fallbackDurationSec: number
  t: CaptureTranslator
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const scrubbingRef = useRef(false)

  const [playing, setPlaying] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(Math.max(0.1, fallbackDurationSec))
  const [loop, setLoop] = useState(true)
  const [rateIdx, setRateIdx] = useState(1) // 默认 1x
  const [scrubbing, setScrubbing] = useState(false)

  const rate = PLAYBACK_RATES[rateIdx]

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.loop = loop
  }, [loop])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.playbackRate = rate
  }, [rate])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused || video.ended) {
      if (video.ended) video.currentTime = 0
      void video.play().catch(() => undefined)
    } else {
      video.pause()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        event.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [togglePlay])

  const seekByClientX = useCallback((clientX: number) => {
    const track = trackRef.current
    const video = videoRef.current
    if (!track || !video) return
    const rect = track.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const total = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration
    const target = ratio * total
    video.currentTime = target
    setCurrentTime(target)
  }, [duration])

  const onTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.stopPropagation()
    scrubbingRef.current = true
    setScrubbing(true)
    event.currentTarget.setPointerCapture(event.pointerId)
    seekByClientX(event.clientX)
  }

  const onTrackPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return
    event.stopPropagation()
    seekByClientX(event.clientX)
  }

  const onTrackPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return
    event.stopPropagation()
    scrubbingRef.current = false
    setScrubbing(false)
  }

  const progressPct = duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0

  return (
    <div className="group relative flex h-full w-full flex-col items-center justify-center overflow-hidden rounded-[14px] border border-line bg-desk">
      {/* 干净视频画布：禁用原生 controls，点击画面直接切换播放/暂停 */}
      <video
        ref={videoRef}
        src={src}
        autoPlay
        loop={loop}
        muted
        playsInline
        onClick={togglePlay}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onLoadedMetadata={(event) => {
          const d = event.currentTarget.duration
          // 部分 MediaRecorder WebM 流 duration 为 Infinity，保留录制端测得的真实时长兜底
          if (Number.isFinite(d) && d > 0) setDuration(d)
        }}
        onDurationChange={(event) => {
          const d = event.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDuration(d)
        }}
        onTimeUpdate={(event) => {
          if (!scrubbingRef.current) {
            setCurrentTime(event.currentTarget.currentTime)
          }
        }}
        className="h-full w-full cursor-pointer object-contain"
      />

      {/* 暂停态居中毛玻璃播放浮标 */}
      {!playing && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label={t('preview.playVideoAria')}
          className="absolute left-1/2 top-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-glass-strong text-ink shadow-lg backdrop-blur-md transition-transform duration-150 hover:scale-105 active:scale-95"
        >
          <Play className="ml-0.5 size-6 fill-current" aria-hidden="true" />
        </button>
      )}

      {/* 底部自研毛玻璃悬浮播控条：全排交互控件统一 28px（h-7）高度 */}
      <div
        className={`absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-full border border-line bg-glass-strong p-1.5 shadow-md backdrop-blur-xl transition-opacity duration-200 ${
          !playing || scrubbing ? 'opacity-100' : 'opacity-90 group-hover:opacity-100'
        }`}
      >
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? t('preview.pauseAria') : t('preview.playAria')}
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-cobalt-wash text-cobalt transition-colors hover:bg-cobalt hover:text-sheet"
        >
          {playing ? (
            <Pause className="size-3.5 fill-current" aria-hidden="true" />
          ) : (
            <Play className="ml-0.5 size-3.5 fill-current" aria-hidden="true" />
          )}
        </button>

        {/* 自定义可拖拽进度条 */}
        <div
          ref={trackRef}
          role="slider"
          aria-label={t('preview.progressAria')}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          onPointerDown={onTrackPointerDown}
          onPointerMove={onTrackPointerMove}
          onPointerUp={onTrackPointerUp}
          onPointerCancel={onTrackPointerUp}
          className="relative flex h-7 flex-1 cursor-pointer items-center touch-none select-none"
        >
          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-wash">
            <div
              className="h-full rounded-full bg-cobalt transition-[width] duration-75"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div
            className={`pointer-events-none absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-cobalt bg-sheet shadow-sm transition-transform duration-150 ${
              scrubbing ? 'scale-125' : 'scale-100'
            }`}
            style={{ left: `${progressPct}%` }}
          />
        </div>

        <span className="inline-flex h-7 shrink-0 items-center px-1 font-mono text-[11px] font-medium tabular-nums text-ink-muted">
          {formatClock(currentTime)} / {formatClock(duration)}
        </span>

        <button
          type="button"
          onClick={() => setRateIdx((idx) => (idx + 1) % PLAYBACK_RATES.length)}
          title={t('preview.speedTitle')}
          className="flex h-7 min-w-[40px] shrink-0 items-center justify-center rounded-full bg-wash px-2 font-mono text-[11px] font-semibold text-ink transition-colors hover:bg-cobalt-wash hover:text-cobalt"
        >
          {rate}x
        </button>

        <button
          type="button"
          onClick={() => setLoop((v) => !v)}
          title={loop ? t('preview.loopOnTitle') : t('preview.loopOffTitle')}
          aria-label={t('preview.loopAria')}
          aria-pressed={loop}
          className={`flex size-7 shrink-0 items-center justify-center rounded-full transition-colors ${
            loop ? 'bg-cobalt-wash text-cobalt' : 'text-ink-muted hover:bg-wash hover:text-ink'
          }`}
        >
          <Repeat className="size-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export default function RecordingPreviewWindow() {
  const [meta, setMeta] = useState<PreviewMeta | null>(null)
  const [encodingState, setEncodingState] = useState<{ done: number; total: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [copying, setCopying] = useState(false)
  const [copied, setCopied] = useState(false)
  const [savedFile, setSavedFile] = useState<{ path: string; name: string } | null>(null)
  const [errorText, setErrorText] = useState('')
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const encodingJobIdRef = useRef<string | null>(null)
  const t = useMemo(
    () => createCaptureTranslator(meta?.messages, meta?.locale),
    [meta?.messages, meta?.locale],
  )
  const tRef = useRef(t)
  tRef.current = t

  useEffect(() => {
    const bridge = getCaptureBridge()
    const off = bridge.onRecordingPreviewData((payload) => {
      if (payload.theme) {
        applyCaptureTheme(payload.theme)
      }
      setMeta(payload)
      setSavedFile(null)
      setCopied(false)
      setErrorText('')
      if (payload.pendingGifEncoding) {
        setEncodingState({ done: 0, total: payload.frameCount ?? 0 })
      } else {
        setEncodingState(null)
      }
    })
    bridge.requestRecordingPreviewData()
    return () => {
      off()
      encodingJobIdRef.current = null
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    }
  }, [])

  /*
   * GIF 延迟编码：在独立预览小窗口的渲染进程内异步分片编码，
   * 绝不占用全屏截图/录制窗口，用户可随时拖动窗口、切到其他应用或关闭取消。
   */
  useEffect(() => {
    if (!meta?.pendingGifEncoding) return
    const jobId = meta.id
    if (encodingJobIdRef.current === jobId) return
    encodingJobIdRef.current = jobId

    let cancelled = false

    const runEncoding = async () => {
      try {
        const job = await getCaptureBridge().takeRecordingPreviewGifJob(jobId)
        if (cancelled || encodingJobIdRef.current !== jobId) return
        if (!job || !job.frames.length) {
          setErrorText(tRef.current('preview.gifDataMissing'))
          setEncodingState(null)
          return
        }

        const total = job.frames.length
        setEncodingState({ done: 0, total })

        const encoder = new GifEncoder(job.width, job.height)
        for (let i = 0; i < total; i += 1) {
          if (cancelled || encodingJobIdRef.current !== jobId) return
          const frame = job.frames[i]
          const clamped = new Uint8ClampedArray(
            frame.rgba.buffer,
            frame.rgba.byteOffset,
            frame.rgba.byteLength,
          )
          encoder.addFrame(clamped, frame.delayMs)
          setEncodingState({ done: i + 1, total })
          // 每帧让出主线程，保证窗口拖拽、进度动画与关闭按钮全程流畅响应
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
        }

        if (cancelled || encodingJobIdRef.current !== jobId) return
        const bytes = encoder.finish()
        const updated = await getCaptureBridge().commitRecordingPreviewMedia({
          id: jobId,
          data: bytes.buffer as ArrayBuffer,
          format: 'gif',
        })
        if (cancelled || encodingJobIdRef.current !== jobId) return
        if (updated) {
          setMeta(updated)
          setEncodingState(null)
        } else {
          setErrorText(tRef.current('preview.gifCommitFailed'))
          setEncodingState(null)
        }
      } catch (cause) {
        if (!cancelled) {
          setErrorText(cause instanceof Error ? cause.message : tRef.current('preview.gifEncodeFailed'))
          setEncodingState(null)
        }
      }
    }

    void runEncoding()
    return () => {
      cancelled = true
    }
  }, [meta?.id, meta?.pendingGifEncoding])

  const mediaReady = Boolean(meta && meta.mediaUrl && !meta.pendingGifEncoding)

  const closeWindow = useCallback(() => {
    encodingJobIdRef.current = null
    getCaptureBridge().closeRecordingPreview()
  }, [])

  const handleCopy = useCallback(async () => {
    if (!mediaReady || copying) return
    setCopying(true)
    setErrorText('')
    try {
      const result = await getCaptureBridge().copyRecordingPreview()
      if (result) {
        setCopied(true)
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = setTimeout(() => setCopied(false), 2200)
      }
    } catch (cause) {
      setErrorText(cause instanceof Error ? cause.message : tRef.current('error.copyClipboardFailed'))
    } finally {
      setCopying(false)
    }
  }, [copying, mediaReady])

  const handleSave = useCallback(async () => {
    if (!mediaReady || saving) return
    setSaving(true)
    setErrorText('')
    try {
      const result = await getCaptureBridge().saveRecordingPreview()
      if (result) {
        setSavedFile(result)
      }
    } catch (cause) {
      setErrorText(cause instanceof Error ? cause.message : tRef.current('error.saveFailed'))
    } finally {
      setSaving(false)
    }
  }, [mediaReady, saving])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeWindow()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
        event.preventDefault()
        void handleCopy()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void handleSave()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeWindow, handleCopy, handleSave])

  const formatLabel = meta
    ? meta.format === 'gif'
      ? t('preview.formatGif')
      : meta.format === 'mp4'
        ? t('preview.formatMp4')
        : t('preview.formatWebm')
    : t('preview.title')

  return (
    <main className="flex h-screen w-screen flex-col overflow-hidden rounded-[20px] border border-line bg-sheet/95 text-ink shadow-2xl select-none">
      {/* 顶部可拖拽标题栏 */}
      <header
        style={DRAG_REGION_STYLE}
        className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-cobalt-wash px-2.5 text-xs font-semibold text-cobalt">
            {meta?.format === 'gif' ? (
              <Film className="size-3.5" aria-hidden="true" />
            ) : (
              <Video className="size-3.5" aria-hidden="true" />
            )}
            <span>{formatLabel}</span>
          </span>
          {meta && (
            <span className="truncate font-mono text-xs tabular-nums text-ink-muted">
              {formatClock(meta.durationMs / 1000)} · {meta.width} × {meta.height} px
              {meta.sizeBytes > 0 ? ` · ${formatBytes(meta.sizeBytes)}` : ` · ${t('preview.generating')}`}
            </span>
          )}
        </div>

        <div style={NO_DRAG_REGION_STYLE} className="flex items-center gap-1">
          <button
            type="button"
            onClick={closeWindow}
            aria-label={t('preview.closeWindowAria')}
            className="inline-flex size-7 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-wash hover:text-ink"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* 中间预览舞台 */}
      <section className="flex min-h-0 flex-1 items-center justify-center p-4">
        {!meta ? (
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <Loader2 className="size-4 animate-spin text-cobalt" aria-hidden="true" />
            <span>{t('preview.loading')}</span>
          </div>
        ) : meta.pendingGifEncoding || !meta.mediaUrl ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-4 rounded-[14px] border border-line bg-desk p-6">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-cobalt-wash text-cobalt">
              <Loader2 className="size-6 animate-spin" aria-hidden="true" />
            </div>
            <div className="flex flex-col items-center gap-1 text-center">
              <p className="text-sm font-semibold text-ink">
                {t('preview.encodingGif')}
                {encodingState && encodingState.total > 0
                  ? ` · ${Math.round((encodingState.done / encodingState.total) * 100)}%`
                  : ''}
              </p>
              <p className="font-mono text-xs tabular-nums text-ink-muted">
                {encodingState && encodingState.total > 0
                  ? t('preview.encodingFrames', {
                      done: encodingState.done,
                      total: encodingState.total,
                      width: meta.width,
                      height: meta.height,
                    })
                  : t('preview.preparingFrames')}
              </p>
            </div>
            <div className="h-2 w-60 overflow-hidden rounded-full bg-wash">
              <div
                className="h-full rounded-full bg-cobalt transition-[width] duration-150"
                style={{
                  width: `${
                    encodingState && encodingState.total > 0
                      ? Math.max(4, Math.round((encodingState.done / encodingState.total) * 100))
                      : 8
                  }%`,
                }}
              />
            </div>
          </div>
        ) : meta.format === 'gif' ? (
          <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-[14px] border border-line bg-desk p-3">
            <img
              src={meta.mediaUrl}
              alt={t('preview.gifAlt')}
              className="max-h-full max-w-full rounded-[10px] object-contain shadow-sm"
            />
          </div>
        ) : (
          <CustomVideoPlayer
            src={meta.mediaUrl}
            fallbackDurationSec={meta.durationMs / 1000}
            t={t}
          />
        )}
      </section>

      {/* 底部操作栏 */}
      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line bg-wash/40 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => getCaptureBridge().rerecordFromPreview()}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-ink-muted transition-colors hover:bg-wash hover:text-ink"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t('preview.rerecord')}</span>
          </button>

          {savedFile && (
            <button
              type="button"
              onClick={() => void getCaptureBridge().revealRecordingPreviewFile(savedFile.path)}
              className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-jade transition-colors hover:bg-wash"
            >
              <Check className="size-3.5" aria-hidden="true" />
              <span className="max-w-[180px] truncate">
                {t('preview.savedFile', { name: savedFile.name })}
              </span>
              <FolderOpen className="size-3.5" aria-hidden="true" />
            </button>
          )}

          {errorText && (
            <span className="truncate text-xs text-danger">{errorText}</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={closeWindow}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-sheet px-3 text-xs font-medium text-ink transition-colors hover:bg-wash"
          >
            {t('common.close')}
          </button>
          <button
            type="button"
            disabled={!mediaReady || copying}
            onClick={() => void handleCopy()}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-sheet px-3 text-xs font-medium transition-colors hover:bg-wash disabled:opacity-45 ${
              copied ? 'text-jade' : 'text-ink'
            }`}
          >
            {copied ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            <span>
              {copying ? t('common.copying') : copied ? t('common.copied') : t('common.copy')}
            </span>
          </button>
          <button
            type="button"
            disabled={!mediaReady || saving}
            onClick={() => void handleSave()}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-cobalt px-3 text-xs font-medium text-white shadow-sm transition-opacity hover:opacity-95 disabled:opacity-45"
          >
            <Download className="size-3.5" aria-hidden="true" />
            <span>
              {saving
                ? t('common.saving')
                : meta?.format === 'gif'
                  ? t('preview.saveGif')
                  : t('preview.saveVideo')}
            </span>
          </button>
        </div>
      </footer>
    </main>
  )
}
