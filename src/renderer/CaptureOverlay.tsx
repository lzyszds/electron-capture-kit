import {
  ArrowUpRight,
  Camera,
  Check,
  Circle,
  Download,
  Eye,
  EyeOff,
  Film,
  Grid3X3,
  GripVertical,
  Highlighter,
  ListOrdered,
  Pause,
  Pencil,
  Pin,
  Pipette,
  Play,
  Redo2,
  RotateCcw,
  ScanText,
  ScrollText,
  Square,
  Sun,
  Timer,
  Type,
  Undo2,
  Video,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createCaptureTranslator, type CaptureMessages } from '../shared/i18n'
import type { CaptureOverlaySession, CaptureWindowRect } from '../shared/types'
import { applyCaptureTheme, getCaptureBridge } from './bridge'
import { isValidSelection, normalizeSelection, physicalSelection, type Selection } from './geometry'
import { findVerticalOverlap, type FramePixels } from './scrollStitch'
import { ScreenRegionRecorder, type RecordFormat, type RecordQuality } from './screenRecorder'
import {
  INLINE_TRANSLATE_TARGETS,
  inferDefaultTargetLang,
  type InlineTranslateTarget,
} from './inlineTranslate'
import './capture-overlay.css'

type CaptureSession = CaptureOverlaySession

type Tool =
  | 'select'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'pen'
  | 'highlighter'
  | 'text'
  | 'step'
  | 'mosaic'
  | 'spotlight'
  | 'eyedropper'

type FillStyle = 'outline' | 'filled'
type MosaicMode = 'pixel' | 'blur'
type BackdropId = 'transparent' | 'sky' | 'peach' | 'mint' | 'dark'
type CaptureMode = 'region' | 'scroll' | 'video'
type ScrollDrive = 'manual' | 'auto'
type ScrollPhase = 'ready' | 'capturing' | 'preview'
type VideoPhase = 'ready' | 'countdown' | 'recording' | 'paused'
type Point = { x: number; y: number }
type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

type DragMode =
  | { kind: 'create'; origin: Point }
  | { kind: 'move'; origin: Point; initial: Selection }
  | { kind: 'resize'; handle: ResizeHandle; origin: Point; initial: Selection }
  | { kind: 'annotate'; origin: Point }
  | { kind: 'move-annotation'; id: number; origin: Point; initial: Annotation; moved: boolean }

interface Annotation {
  id: number
  kind: Exclude<Tool, 'select' | 'eyedropper'>
  color: string
  strokeWidth: number
  fillStyle?: FillStyle
  mosaicMode?: MosaicMode
  mosaicSize?: number
  x1: number
  y1: number
  x2: number
  y2: number
  points?: Point[]
  text?: string
  num?: number
}

interface OcrHitLine {
  text: string
  leftPct: number
  topPct: number
  widthPct: number
  heightPct: number
}

interface TextEditor {
  x: number
  y: number
  editingId?: number
}

interface SourcePixels {
  width: number
  height: number
  data: Uint8ClampedArray
}

/* 复用微小离屏画布执行像素打码下采样/上采样，避免每帧新建画布与数千次 fillRect */
let mosaicScratchCanvas: HTMLCanvasElement | null = null

function buildDimMaskPath(vw: number, vh: number, rect: Selection, radius: number): string {
  const x = rect.x
  const y = rect.y
  const w = Math.max(0, rect.w)
  const h = Math.max(0, rect.h)
  const r = Math.max(0, Math.min(radius, w / 2, h / 2))
  if (r <= 0.5) {
    return `M0 0H${vw}V${vh}H0ZM${x} ${y}h${w}v${h}h${-w}Z`
  }
  return `M0 0H${vw}V${vh}H0ZM${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
}

const MIN_SELECTION_SIZE = 12

const SWATCH_COLORS = [
  { hex: '#FF5E5B', name: '电光珊瑚' },
  { hex: '#FF9F43', name: '焦糖杏橘' },
  { hex: '#A3E635', name: '萤火青柠' },
  { hex: '#2DD4BF', name: '薄荷冰川' },
  { hex: '#38BDF8', name: '冰透天青' },
  { hex: '#8B5CF6', name: '鸢尾电紫' },
  { hex: '#F472B6', name: '樱莓粉红' },
  { hex: '#141518', name: '曜石炭黑' },
] as const

const STROKE_WIDTHS = [2, 4, 7] as const

const BACKDROP_PRESETS: Record<BackdropId, { label: string; stops: [string, string] | null }> = {
  transparent: { label: '透明底', stops: null },
  sky: { label: '冰川蓝', stops: ['#dbeafe', '#c7d2fe'] },
  peach: { label: '马卡龙桃', stops: ['#fed7aa', '#fbcfe8'] },
  mint: { label: '薄荷青', stops: ['#bbf7d0', '#bae6fd'] },
  dark: { label: '暗夜灰', stops: ['#1e293b', '#0f172a'] },
}

const TOOL_META: Array<{ id: Exclude<Tool, 'select' | 'eyedropper'>; labelKey: keyof CaptureMessages; key: string; icon: typeof Square }> = [
  { id: 'rect', labelKey: 'tool.rect', key: 'R', icon: Square },
  { id: 'ellipse', labelKey: 'tool.ellipse', key: 'E', icon: Circle },
  { id: 'arrow', labelKey: 'tool.arrow', key: 'A', icon: ArrowUpRight },
  { id: 'pen', labelKey: 'tool.pen', key: 'P', icon: Pencil },
  { id: 'highlighter', labelKey: 'tool.highlighter', key: 'H', icon: Highlighter },
  { id: 'text', labelKey: 'tool.text', key: 'T', icon: Type },
  { id: 'step', labelKey: 'tool.step', key: 'N', icon: ListOrdered },
  { id: 'mosaic', labelKey: 'tool.mosaic', key: 'M', icon: Grid3X3 },
  { id: 'spotlight', labelKey: 'tool.spotlight', key: 'S', icon: Sun },
]

const TOOL_DRAWER_LABEL_KEYS: Record<Tool, keyof CaptureMessages> = {
  select: 'tool.select',
  rect: 'tool.rect',
  ellipse: 'tool.ellipse',
  arrow: 'tool.arrow',
  pen: 'tool.pen',
  highlighter: 'tool.highlighter',
  text: 'tool.text',
  step: 'tool.step',
  mosaic: 'tool.mosaicShort',
  spotlight: 'tool.spotlight',
  eyedropper: 'tool.eyedropper',
}

const TARGET_LANG_LABEL_KEYS: Record<InlineTranslateTarget, keyof CaptureMessages> = {
  zh: 'ocr.langZh',
  en: 'ocr.langEn',
  ja: 'ocr.langJa',
  ko: 'ocr.langKo',
}

const HANDLE_CURSORS: Record<ResizeHandle, string> = {
  nw: 'cursor-nwse-resize',
  n: 'cursor-ns-resize',
  ne: 'cursor-nesw-resize',
  e: 'cursor-ew-resize',
  se: 'cursor-nwse-resize',
  s: 'cursor-ns-resize',
  sw: 'cursor-nesw-resize',
  w: 'cursor-ew-resize',
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function pointInSelection(point: Point, sel: Selection): boolean {
  return point.x >= sel.x && point.x <= sel.x + sel.w && point.y >= sel.y && point.y <= sel.y + sel.h
}

function clampPointToSelection(point: Point, sel: Selection): Point {
  return {
    x: clamp(point.x, sel.x, sel.x + sel.w),
    y: clamp(point.y, sel.y, sel.y + sel.h),
  }
}

function moveSelection(initial: Selection, dx: number, dy: number, maxW: number, maxH: number): Selection {
  const x = clamp(initial.x + dx, 0, Math.max(0, maxW - initial.w))
  const y = clamp(initial.y + dy, 0, Math.max(0, maxH - initial.h))
  return { x, y, w: initial.w, h: initial.h }
}

function resizeSelection(
  initial: Selection,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  maxW: number,
  maxH: number,
): Selection {
  let left = initial.x
  let top = initial.y
  let right = initial.x + initial.w
  let bottom = initial.y + initial.h

  if (handle.includes('w')) left = clamp(initial.x + dx, 0, right - MIN_SELECTION_SIZE)
  if (handle.includes('e')) right = clamp(initial.x + initial.w + dx, left + MIN_SELECTION_SIZE, maxW)
  if (handle.includes('n')) top = clamp(initial.y + dy, 0, bottom - MIN_SELECTION_SIZE)
  if (handle.includes('s')) bottom = clamp(initial.y + initial.h + dy, top + MIN_SELECTION_SIZE, maxH)

  return { x: left, y: top, w: right - left, h: bottom - top }
}

function pointToSegmentDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y)
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1)
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function getAnnotationBounds(ann: Annotation, ctx?: CanvasRenderingContext2D | null): Selection {
  if ((ann.kind === 'pen' || ann.kind === 'highlighter') && ann.points && ann.points.length > 0) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const pt of ann.points) {
      if (pt.x < minX) minX = pt.x
      if (pt.y < minY) minY = pt.y
      if (pt.x > maxX) maxX = pt.x
      if (pt.y > maxY) maxY = pt.y
    }
    const pad = Math.max(4, ann.kind === 'highlighter' ? ann.strokeWidth * 2.1 : ann.strokeWidth * 0.6)
    return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 }
  }
  if (ann.kind === 'step') {
    const r = 13 + ann.strokeWidth * 0.45 + 2
    return { x: ann.x1 - r, y: ann.y1 - r, w: r * 2, h: r * 2 }
  }
  if (ann.kind === 'text') {
    const fs = Math.max(14, ann.strokeWidth * 3.8)
    let tw = (ann.text?.length ?? 1) * fs * 0.85
    if (ctx && ann.text) {
      ctx.save()
      ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`
      tw = ctx.measureText(ann.text).width
      ctx.restore()
    }
    return { x: ann.x1 - 8, y: ann.y1 - fs - 4, w: tw + 16, h: fs + 12 }
  }
  const minX = Math.min(ann.x1, ann.x2)
  const minY = Math.min(ann.y1, ann.y2)
  return { x: minX, y: minY, w: Math.abs(ann.x2 - ann.x1), h: Math.abs(ann.y2 - ann.y1) }
}

function hitTestAnnotation(point: Point, ann: Annotation, ctx?: CanvasRenderingContext2D | null): boolean {
  const tol = Math.max(8, ann.strokeWidth + 5)
  if (ann.kind === 'step') {
    const r = 13 + ann.strokeWidth * 0.45 + 6
    return Math.hypot(point.x - ann.x1, point.y - ann.y1) <= r
  }
  if (ann.kind === 'text') {
    const b = getAnnotationBounds(ann, ctx)
    return point.x >= b.x - 4 && point.x <= b.x + b.w + 4 && point.y >= b.y - 4 && point.y <= b.y + b.h + 4
  }
  if (ann.kind === 'arrow') {
    return pointToSegmentDist(point, { x: ann.x1, y: ann.y1 }, { x: ann.x2, y: ann.y2 }) <= tol
  }
  if ((ann.kind === 'pen' || ann.kind === 'highlighter') && ann.points && ann.points.length > 1) {
    const strokeTol = Math.max(8, (ann.kind === 'highlighter' ? ann.strokeWidth * 2.2 : ann.strokeWidth) + 5)
    for (let i = 1; i < ann.points.length; i += 1) {
      if (pointToSegmentDist(point, ann.points[i - 1], ann.points[i]) <= strokeTol) return true
    }
    return false
  }
  const b = getAnnotationBounds(ann, ctx)
  if (ann.kind === 'mosaic' || ann.kind === 'spotlight' || ann.fillStyle === 'filled') {
    return point.x >= b.x - 4 && point.x <= b.x + b.w + 4 && point.y >= b.y - 4 && point.y <= b.y + b.h + 4
  }
  if (ann.kind === 'rect') {
    const inOuter = point.x >= b.x - tol && point.x <= b.x + b.w + tol && point.y >= b.y - tol && point.y <= b.y + b.h + tol
    if (!inOuter) return false
    const inInner = b.w > tol * 2 && b.h > tol * 2 && point.x >= b.x + tol && point.x <= b.x + b.w - tol && point.y >= b.y + tol && point.y <= b.y + b.h - tol
    return !inInner
  }
  if (ann.kind === 'ellipse') {
    const rx = Math.max(1, b.w / 2)
    const ry = Math.max(1, b.h / 2)
    const cx = b.x + rx
    const cy = b.y + ry
    const nx = (point.x - cx) / rx
    const ny = (point.y - cy) / ry
    const norm = Math.hypot(nx, ny)
    const edgeTol = tol / Math.max(12, Math.min(rx, ry))
    return Math.abs(norm - 1) <= Math.max(0.18, edgeTol)
  }
  return false
}

function translateAnnotation(ann: Annotation, dx: number, dy: number, sel: Selection, ctx?: CanvasRenderingContext2D | null): Annotation {
  const b = getAnnotationBounds(ann, ctx)
  const clampedDx = clamp(dx, sel.x - b.x, sel.x + sel.w - (b.x + b.w))
  const clampedDy = clamp(dy, sel.y - b.y, sel.y + sel.h - (b.y + b.h))
  return {
    ...ann,
    x1: ann.x1 + clampedDx,
    y1: ann.y1 + clampedDy,
    x2: ann.x2 + clampedDx,
    y2: ann.y2 + clampedDy,
    points: ann.points ? ann.points.map((pt) => ({ x: pt.x + clampedDx, y: pt.y + clampedDy })) : undefined,
  }
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  if (rad <= 0) {
    ctx.rect(x, y, w, h)
  } else {
    ctx.moveTo(x + rad, y)
    ctx.arcTo(x + w, y, x + w, y + h, rad)
    ctx.arcTo(x + w, y + h, x, y + h, rad)
    ctx.arcTo(x, y + h, x, y, rad)
    ctx.arcTo(x, y, x + w, y, rad)
  }
  ctx.closePath()
}

/*
 * 聚光灯合并绘制：所有聚光灯洞口共用同一个 evenodd 路径，
 * 避免多个聚光灯互相覆盖压暗，也避免拖拽初期宽高小于圆角半径时 arcTo 产生交叉伪影。
 */
function drawSpotlights(
  ctx: CanvasRenderingContext2D,
  spotlights: Annotation[],
  selection: Selection,
  originX: number,
  originY: number,
  scaleX: number,
  scaleY: number,
): void {
  if (spotlights.length === 0) return
  const scale = Math.min(scaleX, scaleY)
  const tx = (x: number) => (x - originX) * scaleX
  const ty = (y: number) => (y - originY) * scaleY

  const validRects = spotlights
    .map((ann) => ({
      rx: tx(Math.min(ann.x1, ann.x2)),
      ry: ty(Math.min(ann.y1, ann.y2)),
      rw: Math.abs(ann.x2 - ann.x1) * scaleX,
      rh: Math.abs(ann.y2 - ann.y1) * scaleY,
    }))
    .filter((item) => item.rw >= 2 && item.rh >= 2)

  if (validRects.length === 0) return

  ctx.save()
  ctx.fillStyle = 'rgba(10, 14, 24, 0.56)'
  ctx.beginPath()
  ctx.rect(tx(selection.x), ty(selection.y), selection.w * scaleX, selection.h * scaleY)
  for (const { rx, ry, rw, rh } of validRects) {
    const rad = Math.max(0, Math.min(8 * scale, rw / 2, rh / 2))
    if (rad <= 0) {
      ctx.rect(rx, ry, rw, rh)
    } else {
      ctx.moveTo(rx + rad, ry)
      ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rad)
      ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rad)
      ctx.arcTo(rx, ry + rh, rx, ry, rad)
      ctx.arcTo(rx, ry, rx + rw, ry, rad)
      ctx.closePath()
    }
  }
  ctx.fill('evenodd')

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)'
  ctx.lineWidth = 1.8 * scale
  for (const { rx, ry, rw, rh } of validRects) {
    traceRoundedRect(ctx, rx, ry, rw, rh, 8 * scale)
    ctx.stroke()
  }
  ctx.restore()
}

/*
 * 统一标注绘制函数：实时叠加层（CSS 像素）和最终导出画布（Retina 物理像素）共用，
 * 保证所见即所得，含马赛克像素打码/高斯模糊、荧光笔、步骤序号与文字标签。
 */
function drawSingleAnnotation(
  ctx: CanvasRenderingContext2D,
  ann: Annotation,
  sourceCanvas: HTMLCanvasElement | null,
  originX: number,
  originY: number,
  scaleX: number,
  scaleY: number,
): void {
  const scale = Math.min(scaleX, scaleY)
  const tx = (x: number) => (x - originX) * scaleX
  const ty = (y: number) => (y - originY) * scaleY

  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (ann.kind === 'rect') {
    const x = tx(Math.min(ann.x1, ann.x2))
    const y = ty(Math.min(ann.y1, ann.y2))
    const w = Math.abs(ann.x2 - ann.x1) * scaleX
    const h = Math.abs(ann.y2 - ann.y1) * scaleY
    traceRoundedRect(ctx, x, y, w, h, 6 * scale)
    if (ann.fillStyle === 'filled') {
      ctx.fillStyle = `${ann.color}33`
      ctx.fill()
    }
    ctx.strokeStyle = ann.color
    ctx.lineWidth = ann.strokeWidth * scale
    ctx.stroke()
  } else if (ann.kind === 'ellipse') {
    const cx = tx((ann.x1 + ann.x2) / 2)
    const cy = ty((ann.y1 + ann.y2) / 2)
    const rx = Math.max(1, (Math.abs(ann.x2 - ann.x1) * scaleX) / 2)
    const ry = Math.max(1, (Math.abs(ann.y2 - ann.y1) * scaleY) / 2)
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
    if (ann.fillStyle === 'filled') {
      ctx.fillStyle = `${ann.color}33`
      ctx.fill()
    }
    ctx.strokeStyle = ann.color
    ctx.lineWidth = ann.strokeWidth * scale
    ctx.stroke()
  } else if (ann.kind === 'arrow') {
    const x1 = tx(ann.x1)
    const y1 = ty(ann.y1)
    const x2 = tx(ann.x2)
    const y2 = ty(ann.y2)
    const angle = Math.atan2(y2 - y1, x2 - x1)
    const head = Math.max(14, ann.strokeWidth * 3.8) * scale
    ctx.strokeStyle = ann.color
    ctx.fillStyle = ann.color
    ctx.lineWidth = ann.strokeWidth * scale
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2 - Math.cos(angle) * head * 0.65, y2 - Math.sin(angle) * head * 0.65)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x2, y2)
    ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6.5), y2 - head * Math.sin(angle - Math.PI / 6.5))
    ctx.lineTo(x2 - head * 0.72 * Math.cos(angle), y2 - head * 0.72 * Math.sin(angle))
    ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6.5), y2 - head * Math.sin(angle + Math.PI / 6.5))
    ctx.closePath()
    ctx.fill()
  } else if ((ann.kind === 'pen' || ann.kind === 'highlighter') && ann.points && ann.points.length > 1) {
    ctx.beginPath()
    ctx.moveTo(tx(ann.points[0].x), ty(ann.points[0].y))
    for (let i = 1; i < ann.points.length; i += 1) {
      ctx.lineTo(tx(ann.points[i].x), ty(ann.points[i].y))
    }
    ctx.strokeStyle = ann.color
    ctx.lineWidth = (ann.kind === 'highlighter' ? ann.strokeWidth * 4.2 : ann.strokeWidth) * scale
    ctx.globalAlpha = ann.kind === 'highlighter' ? 0.36 : 1
    ctx.stroke()
  } else if (ann.kind === 'text' && ann.text) {
    const fs = Math.max(14, ann.strokeWidth * 3.8) * scale
    const px = tx(ann.x1)
    const py = ty(ann.y1)
    ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`
    const tw = ctx.measureText(ann.text).width
    traceRoundedRect(ctx, px - 8 * scale, py - fs - 4 * scale, tw + 16 * scale, fs + 12 * scale, 7 * scale)
    ctx.fillStyle = ann.color === '#ffffff' ? 'rgba(20, 24, 36, 0.88)' : 'rgba(255, 255, 255, 0.94)'
    ctx.shadowColor = 'rgba(0, 0, 0, 0.18)'
    ctx.shadowBlur = 8 * scale
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.strokeStyle = ann.color
    ctx.lineWidth = 1.4 * scale
    ctx.stroke()
    ctx.fillStyle = ann.color
    ctx.fillText(ann.text, px, py)
  } else if (ann.kind === 'step') {
    const r = (13 + ann.strokeWidth * 0.45) * scale
    const cx = tx(ann.x1)
    const cy = ty(ann.y1)
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)'
    ctx.shadowBlur = 8 * scale
    ctx.shadowOffsetY = 2 * scale
    ctx.fillStyle = ann.color
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.lineWidth = 2 * scale
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
    ctx.fillStyle = ann.color === '#ffffff' ? '#141518' : '#ffffff'
    ctx.font = `700 ${Math.round(r * 0.95)}px -apple-system, BlinkMacSystemFont, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(ann.num ?? 1), cx, cy + scale)
  } else if (ann.kind === 'mosaic' && sourceCanvas) {
    const rx = Math.max(0, Math.floor(tx(Math.min(ann.x1, ann.x2))))
    const ry = Math.max(0, Math.floor(ty(Math.min(ann.y1, ann.y2))))
    const rw = Math.min(ctx.canvas.width - rx, Math.ceil(Math.abs(ann.x2 - ann.x1) * scaleX))
    const rh = Math.min(ctx.canvas.height - ry, Math.ceil(Math.abs(ann.y2 - ann.y1) * scaleY))
    if (rw > 2 && rh > 2) {
      const vw = Math.max(1, window.innerWidth)
      const vh = Math.max(1, window.innerHeight)
      const sxRatio = sourceCanvas.width / vw
      const syRatio = sourceCanvas.height / vh
      if (ann.mosaicMode === 'blur') {
        // 仅对目标区域加 2 倍模糊半径的局部子图做高斯模糊，避免对整张 5K 全屏画布跑模糊滤镜
        const blurPx = Math.max(4, Math.round((ann.mosaicSize ?? 11) * 0.75 * scale))
        const padLogicalX = (blurPx * 2) / Math.max(0.001, scaleX)
        const padLogicalY = (blurPx * 2) / Math.max(0.001, scaleY)
        const lx1 = clamp(Math.min(ann.x1, ann.x2) - padLogicalX, 0, vw)
        const ly1 = clamp(Math.min(ann.y1, ann.y2) - padLogicalY, 0, vh)
        const lx2 = clamp(Math.max(ann.x1, ann.x2) + padLogicalX, 0, vw)
        const ly2 = clamp(Math.max(ann.y1, ann.y2) + padLogicalY, 0, vh)
        const lw = lx2 - lx1
        const lh = ly2 - ly1
        if (lw > 0 && lh > 0) {
          ctx.save()
          traceRoundedRect(ctx, rx, ry, rw, rh, 6 * scale)
          ctx.clip()
          ctx.filter = `blur(${blurPx}px)`
          ctx.drawImage(
            sourceCanvas,
            lx1 * sxRatio,
            ly1 * syRatio,
            lw * sxRatio,
            lh * syRatio,
            tx(lx1),
            ty(ly1),
            lw * scaleX,
            lh * scaleY,
          )
          ctx.restore()
        }
      } else {
        // GPU 硬件加速像素打码：先下采样到网格像素尺寸，再关闭插值放大回目标矩形，零 getImageData / fillRect 循环
        const blk = Math.max(6, Math.round((ann.mosaicSize ?? 11) * scale))
        const cols = Math.max(1, Math.round(rw / blk))
        const rows = Math.max(1, Math.round(rh / blk))
        const srcX = clamp(Math.min(ann.x1, ann.x2) * sxRatio, 0, sourceCanvas.width - 1)
        const srcY = clamp(Math.min(ann.y1, ann.y2) * syRatio, 0, sourceCanvas.height - 1)
        const srcW = clamp(Math.abs(ann.x2 - ann.x1) * sxRatio, 1, sourceCanvas.width - srcX)
        const srcH = clamp(Math.abs(ann.y2 - ann.y1) * syRatio, 1, sourceCanvas.height - srcY)
        if (!mosaicScratchCanvas) mosaicScratchCanvas = document.createElement('canvas')
        if (mosaicScratchCanvas.width !== cols || mosaicScratchCanvas.height !== rows) {
          mosaicScratchCanvas.width = cols
          mosaicScratchCanvas.height = rows
        }
        const mCtx = mosaicScratchCanvas.getContext('2d')
        if (mCtx) {
          mCtx.imageSmoothingEnabled = true
          mCtx.clearRect(0, 0, cols, rows)
          mCtx.drawImage(sourceCanvas, srcX, srcY, srcW, srcH, 0, 0, cols, rows)
          ctx.save()
          ctx.imageSmoothingEnabled = false
          ctx.drawImage(mosaicScratchCanvas, 0, 0, cols, rows, rx, ry, rw, rh)
          ctx.restore()
        }
      }
    }
  }

  ctx.restore()
}

function copyTextSafe(text: string): void {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    void navigator.clipboard.writeText(text).catch(() => undefined)
  }
}

function formatDurationClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

export default function CaptureOverlay() {
  const [session, setSession] = useState<CaptureSession | null>(null)
  const t = useMemo(
    () => createCaptureTranslator(session?.messages, session?.locale),
    [session?.messages, session?.locale],
  )
  const tRef = useRef(t)
  tRef.current = t
  const [selection, setSelection] = useState<Selection | null>(null)
  const [dragging, setDragging] = useState(false)
  /* 仅在移动/缩放选区框时为 true，用来暂时隐藏工具栏；画笔等标注拖拽时为 false，工具栏不闪 */
  const [adjustingSelection, setAdjustingSelection] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')

  const [ocrStatus, setOcrStatus] = useState<'idle' | 'running' | 'done' | 'error'>('idle')
  const [ocrText, setOcrText] = useState('')
  const [ocrLines, setOcrLines] = useState<OcrHitLine[]>([])
  const [ocrShowBoxes, setOcrShowBoxes] = useState(true)
  const [ocrSweepKey, setOcrSweepKey] = useState(0)
  const [ocrError, setOcrError] = useState('')
  const [copiedOcrIdx, setCopiedOcrIdx] = useState<number | null>(null)
  const ocrRequestIdRef = useRef<number>(0)
  const [ocrTranslateStatus, setOcrTranslateStatus] = useState<'idle' | 'running' | 'done' | 'error'>('idle')
  const [ocrTranslations, setOcrTranslations] = useState<string[]>([])
  const [ocrTranslateTarget, setOcrTranslateTarget] = useState<InlineTranslateTarget>('zh')
  const [ocrShowTranslation, setOcrShowTranslation] = useState(false)
  const [ocrTranslateError, setOcrTranslateError] = useState('')
  const ocrTranslateAbortRef = useRef<AbortController | null>(null)

  const [activeTool, setActiveTool] = useState<Tool>('select')
  const [captureMode, setCaptureMode] = useState<CaptureMode>('region')
  const [hideMainWindow, setHideMainWindow] = useState<boolean>(false)
  const [togglingHideMain, setTogglingHideMain] = useState<boolean>(false)
  const [scrollDrive, setScrollDrive] = useState<ScrollDrive>('manual')
  const [scrollPhase, setScrollPhase] = useState<ScrollPhase>('ready')
  const [scrollFrames, setScrollFrames] = useState<number>(0)
  const [scrollSize, setScrollSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 })
  const [scrollPreviewUrl, setScrollPreviewUrl] = useState<string>('')
  const [videoPhase, setVideoPhase] = useState<VideoPhase>('ready')
  const [recordFormat, setRecordFormat] = useState<RecordFormat>('video')
  const [recordQuality, setRecordQuality] = useState<RecordQuality>('720p')
  const [videoFps, setVideoFps] = useState<30 | 60>(30)
  const [gifFps, setGifFps] = useState<10 | 15>(15)
  const [recordDelaySec, setRecordDelaySec] = useState<0 | 3 | 5>(0)
  const [countdownLeft, setCountdownLeft] = useState<number>(0)
  const [recordElapsedMs, setRecordElapsedMs] = useState<number>(0)
  const [color, setColor] = useState<string>('#FF5E5B')
  const [strokeWidth, setStrokeWidth] = useState<number>(4)
  const [fillStyle, setFillStyle] = useState<FillStyle>('outline')
  const [mosaicMode, setMosaicMode] = useState<MosaicMode>('pixel')
  const [mosaicSize, setMosaicSize] = useState<number>(11)
  const [stepCounter, setStepCounter] = useState<number>(1)

  const [cornerRadius, setCornerRadius] = useState<number>(0)
  const [shadowSize, setShadowSize] = useState<number>(0)
  const [exportBackdrop] = useState<BackdropId>('transparent')

  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<number | null>(null)
  const [undoStack, setUndoStack] = useState<Annotation[][]>([])
  const [redoStack, setRedoStack] = useState<Annotation[][]>([])
  const [textEditor, setTextEditor] = useState<TextEditor | null>(null)
  const [textDraft, setTextDraft] = useState('')
  const [saving, setSaving] = useState(false)

  const [toast, setToast] = useState<string>('')
  /* 用 bottom 锚定工具栏底边：二层上下文抽屉在主指令轨上方展开时，只向上生长，主指令轨原地不动且永不顶出屏幕底边 */
  const [dockPos, setDockPos] = useState<{ left: number; bottom: number }>({ left: 16, bottom: 16 })
  const [dockDragging, setDockDragging] = useState(false)

  const dragModeRef = useRef<DragMode | null>(null)
  const draggingRef = useRef<boolean>(false)
  const hoverWindowRef = useRef<CaptureWindowRect | null>(null)
  const hoveredAnnotationIdRef = useRef<number | null>(null)
  const draftRef = useRef<Annotation | null>(null)
  const movingAnnotationRef = useRef<Annotation | null>(null)
  const pointerRafRef = useRef<number | null>(null)
  const pendingPointerRef = useRef<{ x: number; y: number; shiftKey: boolean } | null>(null)
  const dockDragRef = useRef<{
    startX: number
    startY: number
    startLeft: number
    startBottom: number
    dockW: number
    dockH: number
  } | null>(null)
  const dockDragRafRef = useRef<number | null>(null)
  const dockDragPendingRef = useRef<{ left: number; bottom: number; dx: number; dy: number } | null>(null)
  const dockCustomPosRef = useRef(false)
  const selectionRef = useRef<Selection | null>(null)
  const dimMaskPathRef = useRef<SVGPathElement | null>(null)
  const selectionFrameRef = useRef<HTMLDivElement | null>(null)
  const sizeBadgeRef = useRef<HTMLDivElement | null>(null)
  const sizeBadgeDimRef = useRef<HTMLSpanElement | null>(null)
  const sizeBadgeTitleRef = useRef<HTMLSpanElement | null>(null)
  const lastSizeBadgeDimRef = useRef<string>('')
  const lastSizeBadgeTitleRef = useRef<string>('')
  const magnifierWrapRef = useRef<HTMLDivElement | null>(null)
  const magPosTextRef = useRef<HTMLSpanElement | null>(null)
  const magHexTextRef = useRef<HTMLSpanElement | null>(null)
  const magSwatchDotRef = useRef<HTMLSpanElement | null>(null)
  const lastMagHexRef = useRef<string>('#3B6CF5')
  const lastMagPosRef = useRef<string>('')
  const lastMagVisibleRef = useRef<boolean>(false)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const sourcePixelsRef = useRef<SourcePixels | null>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const overlayCtxRef = useRef<CanvasRenderingContext2D | null>(null)
  const overlayHasContentRef = useRef<boolean>(false)
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const committedDirtyRef = useRef<boolean>(true)
  const committedExcludeIdRef = useRef<number | null>(null)
  const magCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const magCtxRef = useRef<CanvasRenderingContext2D | null>(null)

  /* 热路径读取最新状态用的镜像 ref，避免 rAF 回调闭包过期或频繁重建 */
  const sessionRef = useRef<CaptureSession | null>(session)
  sessionRef.current = session
  const confirmedRef = useRef<boolean>(confirmed)
  confirmedRef.current = confirmed
  const activeToolRef = useRef<Tool>(activeTool)
  activeToolRef.current = activeTool
  const annotationsRef = useRef<Annotation[]>(annotations)
  annotationsRef.current = annotations
  const selectedAnnotationIdRef = useRef<number | null>(selectedAnnotationId)
  selectedAnnotationIdRef.current = selectedAnnotationId
  const cornerRadiusRef = useRef<number>(cornerRadius)
  cornerRadiusRef.current = cornerRadius
  const captureModeRef = useRef<CaptureMode>(captureMode)
  captureModeRef.current = captureMode
  const scrollPhaseRef = useRef<ScrollPhase>(scrollPhase)
  scrollPhaseRef.current = scrollPhase
  const videoPhaseRef = useRef<VideoPhase>(videoPhase)
  videoPhaseRef.current = videoPhase
  const dockWrapRef = useRef<HTMLDivElement | null>(null)
  const toolTrackRef = useRef<HTMLDivElement | null>(null)
  const toolPillRef = useRef<HTMLDivElement | null>(null)
  const pillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const textInputRef = useRef<HTMLInputElement | null>(null)
  const textEditorOpenedAtRef = useRef<number>(0)
  const readyNotifiedRef = useRef<string | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const nextAnnotationId = useRef(1)

  /* 长截图实时拼接状态（全放 ref 避免轮询循环闭包过期） */
  const scrollDriveRef = useRef<ScrollDrive>('manual')
  const scrollRunningRef = useRef<boolean>(false)
  const scrollCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const scrollPrevFrameRef = useRef<FramePixels | null>(null)
  const scrollLastCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const scrollStickyBottomRef = useRef<number>(0)
  const scrollStaleCountRef = useRef<number>(0)
  const scrollThumbRef = useRef<HTMLImageElement | null>(null)

  /* 视频 / GIF 录屏实例与计时器 */
  const recorderRef = useRef<ScreenRegionRecorder | null>(null)
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    scrollDriveRef.current = scrollDrive
  }, [scrollDrive])

  const showToast = useCallback((message: string) => {
    setToast(message)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(''), 2000)
  }, [])

  const syncCaptureStyle = useCallback(() => {
    void getCaptureBridge().getSettings().then((settings) => {
      if (!settings) return
      setCornerRadius(clamp(Math.round(Number(settings.cornerRadius) || 0), 0, 32))
      const nextShadow = typeof settings.shadowSize === 'number'
        ? settings.shadowSize
        : (settings.shadow ? 24 : 0)
      setShadowSize(clamp(Math.round(nextShadow), 0, 48))
    }).catch(() => undefined)
  }, [])

  const updateFrameStyle = useCallback((patch: { cornerRadius?: number; shadowSize?: number }) => {
    const nextRadius = patch.cornerRadius !== undefined ? clamp(Math.round(patch.cornerRadius), 0, 32) : cornerRadius
    const nextShadow = patch.shadowSize !== undefined ? clamp(Math.round(patch.shadowSize), 0, 48) : shadowSize
    setCornerRadius(nextRadius)
    setShadowSize(nextShadow)
    void getCaptureBridge().setSettings({
      cornerRadius: nextRadius,
      shadow: nextShadow > 0,
      shadowSize: nextShadow,
    }).catch(() => undefined)
  }, [cornerRadius, shadowSize])

  const clearOcrRevealTimers = useCallback(() => {
    ocrRequestIdRef.current = 0
    ocrTranslateAbortRef.current?.abort()
    ocrTranslateAbortRef.current = null
  }, [])

  const stopScrollEngine = useCallback(() => {
    scrollRunningRef.current = false
    getCaptureBridge().setMouseThrough(false)
    getCaptureBridge().setExcludeFromShot(false)
  }, [])

  const stopVideoEngine = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      clearInterval(countdownTimerRef.current)
      countdownTimerRef.current = null
    }
    if (recordTimerRef.current !== null) {
      clearInterval(recordTimerRef.current)
      recordTimerRef.current = null
    }
    if (recorderRef.current) {
      recorderRef.current.dispose()
      recorderRef.current = null
    }
    getCaptureBridge().setMouseThrough(false)
    getCaptureBridge().setExcludeFromShot(false)
  }, [])

  const resetAllState = useCallback(() => {
    stopScrollEngine()
    stopVideoEngine()
    clearOcrRevealTimers()
    setSession(null)
    setSelection(null)
    hoverWindowRef.current = null
    hoveredAnnotationIdRef.current = null
    draftRef.current = null
    movingAnnotationRef.current = null
    draggingRef.current = false
    selectionRef.current = null
    dragModeRef.current = null
    sourceCanvasRef.current = null
    sourcePixelsRef.current = null
    committedCanvasRef.current = null
    committedDirtyRef.current = true
    committedExcludeIdRef.current = null
    overlayHasContentRef.current = false
    overlayCtxRef.current = null
    magCtxRef.current = null
    scrollCanvasRef.current = null
    scrollPrevFrameRef.current = null
    scrollLastCanvasRef.current = null
    scrollStickyBottomRef.current = 0
    scrollStaleCountRef.current = 0
    setDragging(false)
    setAdjustingSelection(false)
    setConfirmed(false)
    setError('')
    setOcrStatus('idle')
    setOcrText('')
    setOcrLines([])
    setOcrError('')
    ocrTranslateAbortRef.current?.abort()
    ocrTranslateAbortRef.current = null
    setOcrTranslateStatus('idle')
    setOcrTranslations([])
    setOcrShowTranslation(false)
    setOcrTranslateError('')
    setActiveTool('select')
    setCaptureMode('region')
    setTogglingHideMain(false)
    setScrollPhase('ready')
    setScrollFrames(0)
    setScrollSize({ width: 0, height: 0 })
    setScrollPreviewUrl('')
    setVideoPhase('ready')
    setCountdownLeft(0)
    setRecordElapsedMs(0)
    setAnnotations([])
    setSelectedAnnotationId(null)
    setUndoStack([])
    setRedoStack([])
    setTextEditor(null)
    setTextDraft('')
    setStepCounter(1)
    setSaving(false)
    if (pointerRafRef.current !== null) {
      cancelAnimationFrame(pointerRafRef.current)
      pointerRafRef.current = null
    }
    pendingPointerRef.current = null
    if (dockDragRafRef.current !== null) {
      cancelAnimationFrame(dockDragRafRef.current)
      dockDragRafRef.current = null
    }
    dockDragPendingRef.current = null
    if (magnifierWrapRef.current) magnifierWrapRef.current.style.display = 'none'
    lastMagVisibleRef.current = false
    lastMagPosRef.current = ''
    lastSizeBadgeDimRef.current = ''
    lastSizeBadgeTitleRef.current = ''
    if (dimMaskPathRef.current) dimMaskPathRef.current.setAttribute('d', '')
    if (selectionFrameRef.current) selectionFrameRef.current.style.display = 'none'
    if (sizeBadgeRef.current) sizeBadgeRef.current.style.display = 'none'
    setToast('')
    setDockDragging(false)
    dockDragRef.current = null
    dockCustomPosRef.current = false
    readyNotifiedRef.current = null
  }, [clearOcrRevealTimers, stopScrollEngine, stopVideoEngine])

  const close = useCallback(() => {
    stopScrollEngine()
    stopVideoEngine()
    if (session) getCaptureBridge().cancelSession(session.sessionId)
    else window.close()
  }, [session, stopScrollEngine, stopVideoEngine])

  useEffect(() => {
    syncCaptureStyle()
    const off = getCaptureBridge().onSession((payload) => {
      if (payload === null) {
        resetAllState()
        return
      }
      if (!payload?.sessionId || !payload.shotUrl) {
        setError(tRef.current('error.invalidSession'))
        return
      }
      // 每次唤起截图时实时同步主应用皮肤（毛玻璃 / 马卡龙），避免常驻窗口沿用旧主题
      if (payload.theme) {
        applyCaptureTheme(payload.theme)
      }
      if (typeof payload.hideMainWindow === 'boolean') {
        setHideMainWindow(payload.hideMainWindow)
      }
      syncCaptureStyle()
      setSession((current) => {
        if (current?.sessionId === payload.sessionId) {
          // 同一会话内实时切换「隐藏主窗」重抓底图时，保留已框选区域与标注，仅原地更新底图与窗口列表
          if (
            current.shotUrl === payload.shotUrl
            && current.hideMainWindow === payload.hideMainWindow
          ) {
            return current
          }
          return payload
        }
        readyNotifiedRef.current = null
        setError('')
        return payload
      })
    })
    getCaptureBridge().requestSession()
    return off
  }, [resetAllState, syncCaptureStyle])

  useEffect(() => {
    if (!textEditor) return
    const raf = requestAnimationFrame(() => {
      textInputRef.current?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [textEditor])

  /*
   * 等底图完成 GPU 解码、缓存离屏采样画布并经过两帧合成提交后再通知主进程显屏，
   * 确保窗口首帧即为完整底图，无闪烁。
   */
  const notifyReadyWhenPainted = useCallback((sessionId: string) => {
    if (readyNotifiedRef.current === sessionId) return
    readyNotifiedRef.current = sessionId
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        getCaptureBridge().notifyReady(sessionId)
      })
    })
  }, [])

  const onImageLoad = () => {
    if (!session) return
    const img = imageRef.current
    const sessionId = session.sessionId
    const needNotifyReady = readyNotifiedRef.current !== sessionId
    const prepareSourceAndNotify = () => {
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const vw = Math.max(1, window.innerWidth)
        const vh = Math.max(1, window.innerHeight)
        // 1) GPU 离屏底图：供放大镜与模糊/像素马赛克做纯 GPU-to-GPU 拷贝，杜绝跨 CPU/GPU 表面同步卡顿
        const gpuCanvas = document.createElement('canvas')
        gpuCanvas.width = vw
        gpuCanvas.height = vh
        const gpuCtx = gpuCanvas.getContext('2d')
        if (gpuCtx) {
          gpuCtx.drawImage(img, 0, 0, vw, vh)
          sourceCanvasRef.current = gpuCanvas
        }
        // 2) 一次性提取静态 RGBA 像素数组：鼠标滑过取色变为 O(1) 内存读取，零 getImageData 调用
        const readCanvas = document.createElement('canvas')
        readCanvas.width = vw
        readCanvas.height = vh
        const readCtx = readCanvas.getContext('2d', { willReadFrequently: true })
        if (readCtx) {
          try {
            readCtx.drawImage(img, 0, 0, vw, vh)
            const imgData = readCtx.getImageData(0, 0, vw, vh)
            sourcePixelsRef.current = { width: vw, height: vh, data: imgData.data }
          } catch {
            sourcePixelsRef.current = null
          }
        }
        committedDirtyRef.current = true
        syncSelectionOverlayDom()
        paintAnnotationCanvas()
      }
      if (needNotifyReady) notifyReadyWhenPainted(sessionId)
    }
    if (img && typeof img.decode === 'function') {
      void img.decode().then(prepareSourceAndNotify, prepareSourceAndNotify)
    } else {
      prepareSourceAndNotify()
    }
  }

  const onImageError = () => {
    setError(tRef.current('error.imageDecodeFailed'))
    if (session) notifyReadyWhenPainted(session.sessionId)
  }

  /* 像素放大镜实时采样（全命令式更新 + rAF 合帧 + O(1) 内存取色 + GPU-to-GPU 拷贝） */
  const hideMagnifier = useCallback(() => {
    if (lastMagVisibleRef.current && magnifierWrapRef.current) {
      magnifierWrapRef.current.style.display = 'none'
      lastMagVisibleRef.current = false
    } else if (magnifierWrapRef.current) {
      magnifierWrapRef.current.style.display = 'none'
    }
  }, [])

  const updateMagnifierAt = useCallback((clientX: number, clientY: number) => {
    const src = sourceCanvasRef.current
    const wrap = magnifierWrapRef.current
    if (!src || !wrap) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const px = clamp(Math.floor(clientX), 0, src.width - 1)
    const py = clamp(Math.floor(clientY), 0, src.height - 1)

    let hex = lastMagHexRef.current
    const pixels = sourcePixelsRef.current
    if (pixels && px < pixels.width && py < pixels.height) {
      const idx = (py * pixels.width + px) * 4
      const r = pixels.data[idx]
      const g = pixels.data[idx + 1]
      const b = pixels.data[idx + 2]
      hex = `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1).toUpperCase()}`
    }

    const left = clientX + 18 + 152 > vw ? clientX - 164 : clientX + 18
    const top = clientY + 18 + 132 > vh ? clientY - 138 : clientY + 18
    if (!lastMagVisibleRef.current) {
      wrap.style.display = 'block'
      lastMagVisibleRef.current = true
    }
    wrap.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`

    const posText = `X:${px} Y:${py}`
    if (posText !== lastMagPosRef.current) {
      lastMagPosRef.current = posText
      if (magPosTextRef.current) magPosTextRef.current.textContent = posText
    }
    if (hex !== lastMagHexRef.current) {
      lastMagHexRef.current = hex
      if (magHexTextRef.current) magHexTextRef.current.textContent = hex
      if (magSwatchDotRef.current) magSwatchDotRef.current.style.background = hex
    }

    let mCtx = magCtxRef.current
    if (!mCtx && magCanvasRef.current) {
      mCtx = magCanvasRef.current.getContext('2d', { alpha: false })
      magCtxRef.current = mCtx
    }
    if (mCtx) {
      mCtx.imageSmoothingEnabled = false
      if (px < 12 || py < 7 || px + 12 > src.width || py + 7 > src.height) {
        mCtx.fillStyle = '#141518'
        mCtx.fillRect(0, 0, 146, 86)
      }
      mCtx.drawImage(src, px - 12, py - 7, 24, 14, 0, 0, 146, 86)
    }
  }, [])

  /*
   * 命令式同步外围暗化 SVG 遮罩、选区高亮框与尺寸角标：
   * 暗化遮罩与 5K 标注画布解耦，悬停吸附窗口、拖拽/缩放选区均走矢量 SVG + DOM transform，
   * 零 React 重渲染、零全屏 Retina Canvas 像素重绘。
   */
  const syncSelectionOverlayDom = useCallback(() => {
    const currentSession = sessionRef.current
    const dimPath = dimMaskPathRef.current
    const frameEl = selectionFrameRef.current
    const badgeEl = sizeBadgeRef.current
    if (!currentSession) {
      if (dimPath) dimPath.setAttribute('d', '')
      if (frameEl) frameEl.style.display = 'none'
      if (badgeEl) badgeEl.style.display = 'none'
      return
    }

    const vw = window.innerWidth
    const vh = window.innerHeight
    const sel = selectionRef.current
    const isConfirmed = confirmedRef.current
    const isDragging = draggingRef.current
    const hasArea = Boolean(sel && (sel.w > 2 || sel.h > 2))
    const hover = !isConfirmed && (!isDragging || !hasArea) ? hoverWindowRef.current : null
    const rect: Selection | null = hasArea && sel
      ? sel
      : hover
        ? { x: hover.x, y: hover.y, w: hover.width, h: hover.height }
        : null

    const mode = captureModeRef.current
    const sPhase = scrollPhaseRef.current
    const vPhase = videoPhaseRef.current
    const isScrollCap = mode === 'scroll' && sPhase === 'capturing'
    const isVidLive = mode === 'video' && (vPhase === 'countdown' || vPhase === 'recording' || vPhase === 'paused')
    const isLivePass = isScrollCap || isVidLive
    const isBusy = (mode === 'scroll' && sPhase !== 'ready') || (mode === 'video' && vPhase !== 'ready')
    const radius = hasArea ? cornerRadiusRef.current : 10

    if (dimPath) {
      if (!rect || isLivePass) {
        dimPath.setAttribute('d', '')
      } else {
        dimPath.setAttribute('d', buildDimMaskPath(vw, vh, rect, radius))
      }
    }

    if (frameEl) {
      if (!rect || (mode === 'scroll' && sPhase === 'preview')) {
        frameEl.style.display = 'none'
      } else {
        frameEl.style.display = ''
        const fx = isLivePass ? rect.x - 2 : rect.x
        const fy = isLivePass ? rect.y - 2 : rect.y
        const fw = isLivePass ? rect.w + 4 : rect.w
        const fh = isLivePass ? rect.h + 4 : rect.h
        frameEl.style.transform = `translate3d(${fx}px, ${fy}px, 0)`
        frameEl.style.width = `${fw}px`
        frameEl.style.height = `${fh}px`
        frameEl.style.borderRadius = `${isLivePass ? 4 : radius}px`
        const isSnap = !hasArea && Boolean(hover)
        frameEl.style.borderWidth = isVidLive || isScrollCap || isSnap ? '2px' : '1.5px'
        if (isConfirmed && !isLivePass) {
          const tool = activeToolRef.current
          frameEl.style.cursor = hoveredAnnotationIdRef.current !== null
            ? 'move'
            : tool === 'select'
              ? 'move'
              : tool === 'text'
                ? 'text'
                : 'crosshair'
        } else {
          frameEl.style.cursor = ''
        }
      }
    }

    if (badgeEl) {
      if (!rect || isBusy) {
        badgeEl.style.display = 'none'
      } else {
        badgeEl.style.display = 'flex'
        const top = rect.y >= 34 ? rect.y - 30 : rect.y + 8
        const left = clamp(rect.x, 8, Math.max(8, vw - 260))
        badgeEl.style.transform = `translate3d(${left}px, ${top}px, 0)`
        const img = imageRef.current
        const scaleX = img && img.naturalWidth > 0 && vw > 0 ? img.naturalWidth / vw : 1
        const scaleY = img && img.naturalHeight > 0 && vh > 0 ? img.naturalHeight / vh : 1
        const pixelW = Math.max(1, Math.round(rect.w * scaleX))
        const pixelH = Math.max(1, Math.round(rect.h * scaleY))
        const dimText = `${pixelW} × ${pixelH}`
        if (dimText !== lastSizeBadgeDimRef.current) {
          lastSizeBadgeDimRef.current = dimText
          if (sizeBadgeDimRef.current) sizeBadgeDimRef.current.textContent = dimText
        }
        const titleText = !hasArea && hover?.title
          ? tRef.current('selection.windowClickHint', { title: hover.title })
          : ''
        if (titleText !== lastSizeBadgeTitleRef.current) {
          lastSizeBadgeTitleRef.current = titleText
          if (sizeBadgeTitleRef.current) {
            sizeBadgeTitleRef.current.textContent = titleText
            sizeBadgeTitleRef.current.style.display = titleText ? '' : 'none'
          }
        }
      }
    }
  }, [])

  /*
   * 两层缓存标注画布绘制：
   * - 无标注时直接短路返回，拖拽选区与滑鼠零 Canvas 开销；
   * - 已提交的非聚光灯标注（含马赛克/模糊/箭头/文字）缓存在离屏 committedCanvasRef，
   *   实时绘制 draft、拖拽标注或悬停高亮时仅做一次 GPU drawImage + 单个动态元素绘制。
   */
  const paintAnnotationCanvas = useCallback(() => {
    const canvas = overlayCanvasRef.current
    if (!canvas || !sessionRef.current) return
    const activeSel = selectionRef.current
    const anns = annotationsRef.current
    const activeDraft = draftRef.current
    const movingAnn = movingAnnotationRef.current
    const hasArea = Boolean(activeSel && (activeSel.w > 2 || activeSel.h > 2))
    const hasAnything = hasArea && (anns.length > 0 || activeDraft !== null || movingAnn !== null)

    if (!hasAnything) {
      if (overlayHasContentRef.current) {
        let ctx = overlayCtxRef.current
        if (!ctx) {
          ctx = canvas.getContext('2d')
          overlayCtxRef.current = ctx
        }
        if (ctx) {
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.clearRect(0, 0, canvas.width, canvas.height)
        }
        overlayHasContentRef.current = false
      }
      return
    }

    if (!activeSel) return

    const dpr = window.devicePixelRatio || 1
    const vw = window.innerWidth
    const vh = window.innerHeight
    const targetW = Math.round(vw * dpr)
    const targetH = Math.round(vh * dpr)
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
      overlayCtxRef.current = canvas.getContext('2d')
      committedDirtyRef.current = true
    }
    let ctx = overlayCtxRef.current
    if (!ctx) {
      ctx = canvas.getContext('2d')
      overlayCtxRef.current = ctx
    }
    if (!ctx) return

    const src = sourceCanvasRef.current
    const excludeId = movingAnn ? movingAnn.id : null

    // 检查并按需重建已提交非聚光灯标注的离屏缓存
    let committedCanvas = committedCanvasRef.current
    const needsRebuild =
      committedDirtyRef.current
      || committedExcludeIdRef.current !== excludeId
      || !committedCanvas
      || committedCanvas.width !== targetW
      || committedCanvas.height !== targetH

    if (needsRebuild) {
      if (!committedCanvas) {
        committedCanvas = document.createElement('canvas')
        committedCanvasRef.current = committedCanvas
      }
      if (committedCanvas.width !== targetW || committedCanvas.height !== targetH) {
        committedCanvas.width = targetW
        committedCanvas.height = targetH
      }
      const cCtx = committedCanvas.getContext('2d')
      if (cCtx) {
        cCtx.setTransform(1, 0, 0, 1, 0, 0)
        cCtx.clearRect(0, 0, targetW, targetH)
        cCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
        for (let i = 0; i < anns.length; i += 1) {
          const item = anns[i]
          if (item.kind === 'spotlight' || item.id === excludeId) continue
          drawSingleAnnotation(cCtx, item, src, 0, 0, 1, 1)
        }
      }
      committedDirtyRef.current = false
      committedExcludeIdRef.current = excludeId
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, targetW, targetH)

    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    traceRoundedRect(ctx, activeSel.x, activeSel.y, activeSel.w, activeSel.h, cornerRadiusRef.current)
    ctx.clip()

    // 1) 聚光灯底层（合并 evenodd 路径，绘制极轻）
    const spotlights: Annotation[] = []
    for (let i = 0; i < anns.length; i += 1) {
      const item = anns[i]
      if (item.kind === 'spotlight' && item.id !== excludeId) spotlights.push(item)
    }
    if (activeDraft?.kind === 'spotlight') spotlights.push(activeDraft)
    if (movingAnn?.kind === 'spotlight') spotlights.push(movingAnn)
    if (spotlights.length > 0) {
      drawSpotlights(ctx, spotlights, activeSel, 0, 0, 1, 1)
    }

    // 2) 一次性 GPU 合成已提交的非聚光灯标注缓存
    if (committedCanvasRef.current) {
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(committedCanvasRef.current, 0, 0)
      ctx.restore()
    }

    // 3) 绘制当前正在画的草稿或正在拖动的单个标注
    if (activeDraft && activeDraft.kind !== 'spotlight') {
      drawSingleAnnotation(ctx, activeDraft, src, 0, 0, 1, 1)
    }
    if (movingAnn && movingAnn.kind !== 'spotlight') {
      drawSingleAnnotation(ctx, movingAnn, src, 0, 0, 1, 1)
    }

    // 4) 选中或悬停标注的虚线提示框
    if (!activeDraft) {
      const highlightTarget = movingAnn
        ?? (() => {
          const highlightId = selectedAnnotationIdRef.current ?? hoveredAnnotationIdRef.current
          if (highlightId === null) return null
          return anns.find((item) => item.id === highlightId) ?? null
        })()
      if (highlightTarget) {
        const b = getAnnotationBounds(highlightTarget, ctx)
        const activeTheme = document.documentElement.getAttribute('data-app-theme')
        const accentColor =
          activeTheme === 'macaron'
            ? '#141518'
            : activeTheme === 'tiangong-night'
              ? '#38f2b8'
              : activeTheme === 'tiangong-jade'
                ? '#059669'
                : '#3b6cf5'
        ctx.save()
        ctx.strokeStyle = accentColor
        ctx.lineWidth = 1.25
        ctx.setLineDash([4, 3])
        traceRoundedRect(ctx, b.x - 3, b.y - 3, b.w + 6, b.h + 6, 4)
        ctx.stroke()
        ctx.restore()
      }
    }

    ctx.restore()
    overlayHasContentRef.current = true
  }, [])

  useEffect(() => {
    committedDirtyRef.current = true
  }, [annotations])

  useLayoutEffect(() => {
    syncSelectionOverlayDom()
  }, [activeTool, adjustingSelection, captureMode, confirmed, cornerRadius, scrollPhase, selection, session, syncSelectionOverlayDom, videoPhase])

  useEffect(() => {
    paintAnnotationCanvas()
  }, [annotations, cornerRadius, paintAnnotationCanvas, selectedAnnotationId, selection, session])

  useEffect(() => {
    return () => {
      if (pointerRafRef.current !== null) cancelAnimationFrame(pointerRafRef.current)
      if (dockDragRafRef.current !== null) cancelAnimationFrame(dockDragRafRef.current)
    }
  }, [])

  /*
   * 智能贴边定位三岛指令坞（以底边 bottom 锚定）：
   * - 二层上下文抽屉展开/收起时只向上生长，主指令轨不往下掉，全屏截图贴底时也不会被遮挡；
   * - 用户手动拖拽后保持自定义 bottom/left，仅在视口边界内做安全钳制。
   */
  useLayoutEffect(() => {
    if (!confirmed || !selection || adjustingSelection) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const rect = dockWrapRef.current?.getBoundingClientRect()
    const dockW = rect?.width || 780
    const dockH = rect?.height || 88

    if (dockCustomPosRef.current) {
      setDockPos((prev) => ({
        left: clamp(prev.left, 8, Math.max(8, vw - dockW - 8)),
        bottom: clamp(prev.bottom, 8, Math.max(8, vh - dockH - 56)),
      }))
      return
    }

    const gap = 12
    const left = clamp(selection.x + selection.w - dockW, 8, Math.max(8, vw - dockW - 8))
    const deckBottomBelow = selection.y + selection.h + gap + dockH
    let bottom: number

    if (deckBottomBelow <= vh - 10) {
      // 选区下方能完整放下工具栏
      bottom = vh - deckBottomBelow
    } else if (selection.y - gap - dockH >= 56) {
      // 下方不够但上方够：贴在选区上方
      bottom = vh - (selection.y - gap)
    } else if ((captureMode === 'scroll' || captureMode === 'video') && selection.x + selection.w + gap + dockW <= vw - 8) {
      // 长截图/录屏贴边优先放在选区右侧外部，不挡住操作内容
      const rightLeft = selection.x + selection.w + gap
      const rightBottom = clamp(vh - (selection.y + selection.h), 12, Math.max(12, vh - dockH - 12))
      setDockPos({ left: Math.round(rightLeft), bottom: Math.round(rightBottom) })
      return
    } else if ((captureMode === 'scroll' || captureMode === 'video') && selection.x - gap - dockW >= 8) {
      // 右侧不够则放左侧外部
      const sideLeft = selection.x - gap - dockW
      const sideBottom = clamp(vh - (selection.y + selection.h), 12, Math.max(12, vh - dockH - 12))
      setDockPos({ left: Math.round(sideLeft), bottom: Math.round(sideBottom) })
      return
    } else {
      // 近全屏选区：贴在屏幕底边内侧（长截图与录屏均已开启系统级抓帧隐身，不会被录进画面）
      bottom = clamp(vh - (selection.y + selection.h - 12), 12, Math.max(12, vh - dockH - 56))
    }

    const maxBottom = Math.max(10, vh - dockH - 56)
    setDockPos({ left: Math.round(left), bottom: Math.round(clamp(bottom, 10, maxBottom)) })
  }, [adjustingSelection, captureMode, confirmed, scrollPhase, selection, videoPhase])

  /* 液态滑动胶囊跟踪当前激活的工具按钮 */
  useLayoutEffect(() => {
    const track = toolTrackRef.current
    const pill = toolPillRef.current
    if (!track || !pill || !confirmed || adjustingSelection) return
    const activeBtn = track.querySelector<HTMLButtonElement>('.cap-tbtn.is-active')
    if (!activeBtn) {
      pill.style.opacity = '0'
      return
    }
    const x = activeBtn.offsetLeft
    pill.style.opacity = '1'
    pill.style.width = `${activeBtn.offsetWidth}px`
    pill.style.transform = `translateX(${x}px) scaleX(1.14) scaleY(0.9)`
    if (pillTimerRef.current) clearTimeout(pillTimerRef.current)
    pillTimerRef.current = setTimeout(() => {
      if (toolPillRef.current) {
        toolPillRef.current.style.transform = `translateX(${x}px) scaleX(1) scaleY(1)`
      }
    }, 110)
  }, [activeTool, adjustingSelection, confirmed, ocrStatus])

  const onDockPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    // 点在按钮、滑块或输入框上不触发拖拽，点在拖拽把手或工具栏空白处均可拖动
    if (target.closest('button, input, label')) return
    event.stopPropagation()
    const rect = dockWrapRef.current?.getBoundingClientRect()
    if (!rect) return
    dockDragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      startLeft: dockPos.left,
      startBottom: dockPos.bottom,
      dockW: rect.width || 780,
      dockH: rect.height || 48,
    }
    dockDragPendingRef.current = { left: dockPos.left, bottom: dockPos.bottom, dx: 0, dy: 0 }
    dockCustomPosRef.current = true
    setDockDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onDockPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dockDragRef.current
    if (!drag) return
    event.stopPropagation()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const rawDx = event.clientX - drag.startX
    const rawDy = event.clientY - drag.startY
    const nextLeft = Math.round(clamp(drag.startLeft + rawDx, 8, Math.max(8, vw - drag.dockW - 8)))
    const nextBottom = Math.round(clamp(drag.startBottom - rawDy, 8, Math.max(8, vh - drag.dockH - 8)))
    const dx = nextLeft - drag.startLeft
    const dy = drag.startBottom - nextBottom
    dockDragPendingRef.current = { left: nextLeft, bottom: nextBottom, dx, dy }
    if (dockDragRafRef.current === null) {
      dockDragRafRef.current = requestAnimationFrame(() => {
        dockDragRafRef.current = null
        const pending = dockDragPendingRef.current
        if (pending && dockWrapRef.current) {
          dockWrapRef.current.style.transform = `translate3d(${pending.dx}px, ${pending.dy}px, 0)`
        }
      })
    }
  }

  const onDockPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dockDragRef.current) return
    event.stopPropagation()
    if (dockDragRafRef.current !== null) {
      cancelAnimationFrame(dockDragRafRef.current)
      dockDragRafRef.current = null
    }
    const finalPos = dockDragPendingRef.current
    dockDragRef.current = null
    dockDragPendingRef.current = null
    if (dockWrapRef.current) {
      dockWrapRef.current.style.transform = ''
    }
    if (finalPos) {
      setDockPos({ left: finalPos.left, bottom: finalPos.bottom })
    }
    setDockDragging(false)
  }

  const toggleHideMainWindow = useCallback(async () => {
    if (togglingHideMain) return
    const next = !hideMainWindow
    setHideMainWindow(next)
    setTogglingHideMain(true)
    try {
      const confirmedNext = await getCaptureBridge().setHideMainWindow(next)
      if (typeof confirmedNext === 'boolean') {
        setHideMainWindow(confirmedNext)
      }
      showToast(next ? tRef.current('mode.hideMainWindowOnToast') : tRef.current('mode.hideMainWindowOffToast'))
    } catch {
      setHideMainWindow(!next)
      showToast(tRef.current('mode.hideMainWindowFailedToast'))
    } finally {
      setTogglingHideMain(false)
    }
  }, [hideMainWindow, showToast, togglingHideMain])

  const selectCaptureMode = (mode: CaptureMode) => {
    if (scrollRunningRef.current) stopScrollEngine()
    if (recorderRef.current || countdownTimerRef.current !== null) stopVideoEngine()
    setScrollPhase('ready')
    setScrollPreviewUrl('')
    setVideoPhase('ready')
    setCountdownLeft(0)
    setRecordElapsedMs(0)
    setCaptureMode(mode)
    if (mode === 'scroll') {
      setOcrStatus('idle')
      setActiveTool('select')
      showToast(tRef.current('mode.scrollToast'))
    } else if (mode === 'video') {
      setOcrStatus('idle')
      setActiveTool('select')
      showToast(tRef.current('mode.videoToast'))
    }
  }

  /*
   * 结束视频 / GIF 录制：
   * - GIF 直接交出原始帧并立即关闭全屏录制遮罩，把耗时编码放到独立的预览小窗口内执行，不阻塞桌面；
   * - 视频停止 MediaRecorder 后立即关闭录制遮罩并打开独立预览窗口。
   */
  const finishVideoRecording = useCallback(async () => {
    const recorder = recorderRef.current
    const activeSession = session
    if (!recorder || !activeSession) return
    recorderRef.current = null
    if (recordTimerRef.current !== null) {
      clearInterval(recordTimerRef.current)
      recordTimerRef.current = null
    }
    getCaptureBridge().setMouseThrough(false)
    getCaptureBridge().setExcludeFromShot(false)

    try {
      if (recordFormat === 'gif') {
        const raw = recorder.stopRawGif()
        await getCaptureBridge().openRecordingPreviewGifJob({
          sessionId: activeSession.sessionId,
          width: raw.width,
          height: raw.height,
          durationMs: raw.durationMs,
          frames: raw.frames,
          displayBounds: activeSession.bounds,
        })
        return
      }
      const result = await recorder.stop()
      const data = await result.blob.arrayBuffer()
      URL.revokeObjectURL(result.url)
      await getCaptureBridge().openRecordingPreview({
        sessionId: activeSession.sessionId,
        data,
        format: result.format,
        width: result.width,
        height: result.height,
        durationMs: result.durationMs,
        displayBounds: activeSession.bounds,
      })
    } catch (cause) {
      setVideoPhase('ready')
      showToast(cause instanceof Error ? cause.message : tRef.current('record.generateFailed'))
    }
  }, [recordFormat, session, showToast])

  /* 实际拉起视频 / GIF 录屏流（可由立即录制或倒计时归零后调用） */
  const launchVideoRecording = useCallback(async () => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current) || recorderRef.current) return

    try {
      const sourceId = await getCaptureBridge().getDesktopSource(session.displayId)
      if (!sourceId) {
        stopVideoEngine()
        setVideoPhase('ready')
        showToast(tRef.current('record.noSourceToast'))
        return
      }
      // 开启系统级抓帧隐身与鼠标穿透，确保控制胶囊与选区边框不会被录进视频，同时底层窗口可正常操作
      getCaptureBridge().setExcludeFromShot(true)
      getCaptureBridge().setMouseThrough(true)

      const recorder = new ScreenRegionRecorder()
      recorderRef.current = recorder
      setCountdownLeft(0)
      setRecordElapsedMs(0)
      setVideoPhase('recording')

      await recorder.start({
        t: tRef.current,
        sourceId,
        displayBounds: session.bounds,
        selection: current,
        format: recordFormat,
        quality: recordQuality,
        fps: recordFormat === 'gif' ? gifFps : videoFps,
        onAutoStop: () => {
          void finishVideoRecording()
        },
      })

      recordTimerRef.current = setInterval(() => {
        if (recorderRef.current) {
          setRecordElapsedMs(recorderRef.current.getElapsedMs())
        }
      }, 200)
    } catch (cause) {
      stopVideoEngine()
      setVideoPhase('ready')
      showToast(cause instanceof Error ? cause.message : tRef.current('record.startFailed'))
    }
  }, [finishVideoRecording, gifFps, recordFormat, recordQuality, session, showToast, stopVideoEngine, videoFps])

  /* 启动视频 / GIF 选区录制：若配置了延迟秒数，先露出桌面并倒计时后再自动开录 */
  const startVideoRecording = useCallback(async () => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current) || recorderRef.current || countdownTimerRef.current !== null) {
      return
    }
    if (recordDelaySec <= 0) {
      await launchVideoRecording()
      return
    }

    // 倒计时期间即开放底层桌面鼠标穿透，方便用户提前切好窗口或摆好鼠标位置
    getCaptureBridge().setExcludeFromShot(true)
    getCaptureBridge().setMouseThrough(true)
    let remaining = recordDelaySec
    setCountdownLeft(remaining)
    setVideoPhase('countdown')

    countdownTimerRef.current = setInterval(() => {
      remaining -= 1
      if (remaining <= 0) {
        if (countdownTimerRef.current !== null) {
          clearInterval(countdownTimerRef.current)
          countdownTimerRef.current = null
        }
        setCountdownLeft(0)
        void launchVideoRecording()
      } else {
        setCountdownLeft(remaining)
      }
    }, 1000)
  }, [launchVideoRecording, recordDelaySec, session])

  const cancelVideoCountdown = useCallback(() => {
    stopVideoEngine()
    setCountdownLeft(0)
    setVideoPhase('ready')
  }, [stopVideoEngine])

  const toggleVideoPause = useCallback(() => {
    const recorder = recorderRef.current
    if (!recorder) return
    if (videoPhase === 'recording') {
      recorder.pause()
      setRecordElapsedMs(recorder.getElapsedMs())
      setVideoPhase('paused')
    } else if (videoPhase === 'paused') {
      recorder.resume()
      setVideoPhase('recording')
    }
  }, [videoPhase])

  /* 将长截图单帧 PNG 解码为 canvas 与像素数组 */
  const decodeFrameDataUrl = useCallback(async (dataUrl: string): Promise<{ canvas: HTMLCanvasElement; pixels: FramePixels }> => {
    const img = new Image()
    img.src = dataUrl
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error(tRef.current('scroll.frameDecodeFailed')))
    })
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error(tRef.current('scroll.frameCanvasFailed'))
    ctx.drawImage(img, 0, 0)
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    return {
      canvas,
      pixels: { width: canvas.width, height: canvas.height, data: imageData.data },
    }
  }, [])

  /* 结束长截图采集，把最后保留的固定底栏接回并生成预览 */
  const finishScrollCapture = useCallback((reason?: string) => {
    stopScrollEngine()
    const stitched = scrollCanvasRef.current
    const lastCanvas = scrollLastCanvasRef.current
    const stickyBottom = scrollStickyBottomRef.current
    if (!stitched || stitched.width === 0 || stitched.height === 0) {
      setScrollPhase('ready')
      return
    }
    if (lastCanvas && stickyBottom > 0 && stickyBottom < lastCanvas.height) {
      const finalCanvas = document.createElement('canvas')
      finalCanvas.width = stitched.width
      finalCanvas.height = stitched.height + stickyBottom
      const ctx = finalCanvas.getContext('2d')
      if (ctx) {
        ctx.drawImage(stitched, 0, 0)
        ctx.drawImage(
          lastCanvas,
          0,
          lastCanvas.height - stickyBottom,
          lastCanvas.width,
          stickyBottom,
          0,
          stitched.height,
          lastCanvas.width,
          stickyBottom,
        )
        scrollCanvasRef.current = finalCanvas
      }
    }
    const finalOut = scrollCanvasRef.current
    if (finalOut) {
      setScrollSize({ width: finalOut.width, height: finalOut.height })
      setScrollPreviewUrl(finalOut.toDataURL('image/png'))
    }
    setScrollPhase('preview')
    if (reason) showToast(reason)
  }, [showToast, stopScrollEngine])

  /* 启动长截图采集循环：支持手动滚动与原生滚轮自动滚动随时切换 */
  const startScrollCapture = useCallback(async () => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current) || scrollRunningRef.current) return

    scrollRunningRef.current = true
    scrollCanvasRef.current = null
    scrollPrevFrameRef.current = null
    scrollLastCanvasRef.current = null
    scrollStickyBottomRef.current = 0
    scrollStaleCountRef.current = 0
    setScrollFrames(0)
    setScrollSize({ width: 0, height: 0 })
    setScrollPreviewUrl('')
    setScrollPhase('capturing')

    // 1. 开启系统级抓帧隐身，确保长截图控制胶囊与选区边框绝不会被录进长图
    // 2. 让选区内部穿透鼠标，方便直接滚轮滚动底层窗口
    getCaptureBridge().setExcludeFromShot(true)
    getCaptureBridge().setMouseThrough(true)

    const globalRect = {
      x: Math.round(session.bounds.x + current.x),
      y: Math.round(session.bounds.y + current.y),
      width: Math.round(current.w),
      height: Math.round(current.h),
    }
    const centerX = globalRect.x + Math.round(globalRect.width / 2)
    const centerY = globalRect.y + Math.round(globalRect.height / 2)
    const MAX_STITCH_HEIGHT = 16000

    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
    let frames = 0

    // 等一帧确保底层画面露出后再抓首帧
    await sleep(80)

    while (scrollRunningRef.current) {
      try {
        const raw = await getCaptureBridge().grabRect(globalRect)
        if (!scrollRunningRef.current) break
        if (!raw?.dataUrl) {
          await sleep(180)
          continue
        }
        const { canvas: frameCanvas, pixels: framePixels } = await decodeFrameDataUrl(raw.dataUrl)
        if (!scrollRunningRef.current) break

        if (!scrollCanvasRef.current || !scrollPrevFrameRef.current) {
          scrollCanvasRef.current = frameCanvas
          scrollPrevFrameRef.current = framePixels
          scrollLastCanvasRef.current = frameCanvas
          frames = 1
          setScrollFrames(frames)
          setScrollSize({ width: frameCanvas.width, height: frameCanvas.height })
          if (scrollThumbRef.current) scrollThumbRef.current.src = raw.dataUrl
        } else {
          const match = findVerticalOverlap(scrollPrevFrameRef.current, framePixels)
          if (match.moved && match.dy > 0) {
            const prevStitched = scrollCanvasRef.current
            // 若检测到固定底栏，首次拼接时先裁掉首帧底部固定栏，结束时再统一接回一次
            const trimPrevBottom = frames === 1 && match.stickyBottom > 0 ? match.stickyBottom : 0
            const baseH = Math.max(1, prevStitched.height - trimPrevBottom)
            const bandBottom = frameCanvas.height - match.stickyBottom
            const appendH = Math.min(match.dy, Math.max(0, bandBottom))

            if (appendH > 0) {
              const nextH = Math.min(MAX_STITCH_HEIGHT, baseH + appendH)
              const grown = document.createElement('canvas')
              grown.width = prevStitched.width
              grown.height = nextH
              const gCtx = grown.getContext('2d')
              if (gCtx) {
                gCtx.drawImage(prevStitched, 0, 0, prevStitched.width, baseH, 0, 0, prevStitched.width, baseH)
                const drawH = nextH - baseH
                if (drawH > 0) {
                  gCtx.drawImage(
                    frameCanvas,
                    0,
                    bandBottom - appendH,
                    frameCanvas.width,
                    drawH,
                    0,
                    baseH,
                    frameCanvas.width,
                    drawH,
                  )
                }
                scrollCanvasRef.current = grown
                scrollPrevFrameRef.current = framePixels
                scrollLastCanvasRef.current = frameCanvas
                if (match.stickyBottom > 0) scrollStickyBottomRef.current = match.stickyBottom
                scrollStaleCountRef.current = 0
                frames += 1
                setScrollFrames(frames)
                setScrollSize({ width: grown.width, height: grown.height })
                if (scrollThumbRef.current) scrollThumbRef.current.src = grown.toDataURL('image/jpeg', 0.6)
                if (nextH >= MAX_STITCH_HEIGHT) {
                  finishScrollCapture(tRef.current('scroll.maxHeightDone'))
                  break
                }
              }
            }
          } else {
            scrollStaleCountRef.current += 1
            if (scrollDriveRef.current === 'auto' && scrollStaleCountRef.current >= 4) {
              finishScrollCapture(tRef.current('scroll.reachedBottomDone'))
              break
            }
          }
        }

        if (scrollDriveRef.current === 'auto') {
          const sent = await getCaptureBridge().sendScrollWheel({
            x: centerX,
            y: centerY,
            deltaY: -Math.max(160, Math.min(360, Math.round(globalRect.height * 0.42))),
          })
          if (sent === false) {
            setScrollDrive('manual')
            showToast(tRef.current('scroll.autoUnsupportedToast'))
          }
          await sleep(220)
        } else {
          await sleep(170)
        }
      } catch {
        await sleep(220)
      }
    }
  }, [decodeFrameDataUrl, finishScrollCapture, session, showToast])

  const exportScrollCanvasBlob = async (): Promise<Blob> => {
    const canvas = scrollCanvasRef.current
    if (!canvas) throw new Error(tRef.current('scroll.notReady'))
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((val) => (val ? resolve(val) : reject(new Error(tRef.current('scroll.encodeFailed')))), 'image/png')
    })
  }

  const commitScrollResult = async (destination?: 'translate' | 'screenshot') => {
    if (!session) return
    try {
      const blob = await exportScrollCanvasBlob()
      await getCaptureBridge().commitCapture(session.sessionId, await blob.arrayBuffer(), destination)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tRef.current('scroll.copyFailed'))
    }
  }

  const saveScrollResult = async () => {
    if (!session || saving) return
    setSaving(true)
    try {
      const blob = await exportScrollCanvasBlob()
      const result = await getCaptureBridge().savePng(await blob.arrayBuffer())
      if (result) close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tRef.current('scroll.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const pinScrollResult = async () => {
    if (!session || !scrollCanvasRef.current) return
    try {
      const blob = await exportScrollCanvasBlob()
      const dpr = window.devicePixelRatio || 1
      await getCaptureBridge().pinCapture({
        sessionId: session.sessionId,
        png: await blob.arrayBuffer(),
        x: session.bounds.x + Math.round((window.innerWidth - 360) / 2),
        y: session.bounds.y + 60,
        width: Math.min(420, Math.round(scrollCanvasRef.current.width / dpr)),
        height: Math.min(720, Math.round(scrollCanvasRef.current.height / dpr)),
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tRef.current('scroll.pinFailed'))
    }
  }

  const pushAnnotations = useCallback((next: Annotation[]) => {
    setUndoStack((current) => [...current, annotations])
    setAnnotations(next)
    setRedoStack([])
  }, [annotations])

  const commitText = () => {
    const text = textDraft.trim()
    if (!textEditor) return
    if (!text) {
      if (textEditor.editingId !== undefined) {
        pushAnnotations(annotations.filter((item) => item.id !== textEditor.editingId))
      }
      setTextEditor(null)
      setTextDraft('')
      return
    }
    if (textEditor.editingId !== undefined) {
      pushAnnotations(
        annotations.map((item) =>
          item.id === textEditor.editingId
            ? { ...item, text, color, strokeWidth, x1: textEditor.x, y1: textEditor.y, x2: textEditor.x, y2: textEditor.y }
            : item,
        ),
      )
      setSelectedAnnotationId(textEditor.editingId)
      setTextEditor(null)
      setTextDraft('')
      return
    }
    const annotation: Annotation = {
      id: nextAnnotationId.current++,
      kind: 'text',
      color,
      strokeWidth,
      x1: textEditor.x,
      y1: textEditor.y,
      x2: textEditor.x,
      y2: textEditor.y,
      text,
    }
    pushAnnotations([...annotations, annotation])
    setSelectedAnnotationId(annotation.id)
    setTextEditor(null)
    setTextDraft('')
  }

  const startResize = (handle: ResizeHandle) => (event: React.MouseEvent) => {
    if (event.button !== 0 || !selectionRef.current) return
    event.stopPropagation()
    dockCustomPosRef.current = false
    dragModeRef.current = {
      kind: 'resize',
      handle,
      origin: { x: event.clientX, y: event.clientY },
      initial: { ...selectionRef.current },
    }
    draggingRef.current = true
    setAdjustingSelection(true)
    setDragging(true)
  }

  const flushPointerFrame = useCallback(() => {
    pointerRafRef.current = null
    const pending = pendingPointerRef.current
    if (!pending) return
    const point = { x: pending.x, y: pending.y }
    const mode = dragModeRef.current
    const isConfirmed = confirmedRef.current
    const isDragging = draggingRef.current

    if (!isConfirmed) {
      updateMagnifierAt(point.x, point.y)
      if (!isDragging) {
        const windows = sessionRef.current?.windows
        if (windows?.length) {
          const hit = windows.find(
            (w) => point.x >= w.x && point.x <= w.x + w.width && point.y >= w.y && point.y <= w.y + w.height,
          ) ?? null
          if (hit !== hoverWindowRef.current) {
            hoverWindowRef.current = hit
            syncSelectionOverlayDom()
          }
        }
      }
    } else if (activeToolRef.current === 'eyedropper') {
      updateMagnifierAt(point.x, point.y)
    } else if (!isDragging) {
      const sel = selectionRef.current
      const anns = annotationsRef.current
      let hitId: number | null = null
      if (anns.length > 0 && sel && pointInSelection(point, sel)) {
        const ctx = overlayCtxRef.current ?? overlayCanvasRef.current?.getContext('2d') ?? null
        for (let i = anns.length - 1; i >= 0; i -= 1) {
          if (hitTestAnnotation(point, anns[i], ctx)) {
            hitId = anns[i].id
            break
          }
        }
      }
      if (hitId !== hoveredAnnotationIdRef.current) {
        hoveredAnnotationIdRef.current = hitId
        if (selectionFrameRef.current) {
          const tool = activeToolRef.current
          selectionFrameRef.current.style.cursor = hitId !== null
            ? 'move'
            : tool === 'select'
              ? 'move'
              : tool === 'text'
                ? 'text'
                : 'crosshair'
        }
        paintAnnotationCanvas()
      }
    }

    if (!isDragging || !mode) return

    if (mode.kind === 'move-annotation') {
      const sel = selectionRef.current
      if (!sel) return
      const dx = point.x - mode.origin.x
      const dy = point.y - mode.origin.y
      if (!mode.moved && Math.hypot(dx, dy) > 2) mode.moved = true
      const ctx = overlayCtxRef.current ?? overlayCanvasRef.current?.getContext('2d') ?? null
      movingAnnotationRef.current = translateAnnotation(mode.initial, dx, dy, sel, ctx)
      paintAnnotationCanvas()
      return
    }

    if (mode.kind === 'create') {
      selectionRef.current = normalizeSelection(mode.origin, point)
      syncSelectionOverlayDom()
      return
    }

    if (mode.kind === 'move') {
      selectionRef.current = moveSelection(
        mode.initial,
        point.x - mode.origin.x,
        point.y - mode.origin.y,
        window.innerWidth,
        window.innerHeight,
      )
      syncSelectionOverlayDom()
      paintAnnotationCanvas()
      return
    }

    if (mode.kind === 'resize') {
      selectionRef.current = resizeSelection(
        mode.initial,
        mode.handle,
        point.x - mode.origin.x,
        point.y - mode.origin.y,
        window.innerWidth,
        window.innerHeight,
      )
      syncSelectionOverlayDom()
      paintAnnotationCanvas()
      return
    }

    const activeDraft = draftRef.current
    const sel = selectionRef.current
    if (!activeDraft || !sel) return
    const clamped = clampPointToSelection(point, sel)
    if (activeDraft.points) {
      const lastPt = activeDraft.points[activeDraft.points.length - 1]
      if (!lastPt || Math.hypot(clamped.x - lastPt.x, clamped.y - lastPt.y) >= 1.5) {
        activeDraft.points.push(clamped)
        activeDraft.x2 = clamped.x
        activeDraft.y2 = clamped.y
        paintAnnotationCanvas()
      }
    } else if (activeDraft.kind === 'ellipse' && pending.shiftKey) {
      const cx = mode.origin.x
      const cy = mode.origin.y
      const maxR = Math.max(0, Math.min(cx - sel.x, sel.x + sel.w - cx, cy - sel.y, sel.y + sel.h - cy))
      const r = Math.min(Math.hypot(clamped.x - cx, clamped.y - cy), maxR)
      activeDraft.x1 = cx - r
      activeDraft.y1 = cy - r
      activeDraft.x2 = cx + r
      activeDraft.y2 = cy + r
      paintAnnotationCanvas()
    } else {
      activeDraft.x1 = mode.origin.x
      activeDraft.y1 = mode.origin.y
      activeDraft.x2 = clamped.x
      activeDraft.y2 = clamped.y
      paintAnnotationCanvas()
    }
  }, [paintAnnotationCanvas, syncSelectionOverlayDom, updateMagnifierAt])

  const onMouseDown = (event: React.MouseEvent) => {
    if (event.button !== 0) return
    const point = { x: event.clientX, y: event.clientY }

    if (!confirmed) {
      dragModeRef.current = { kind: 'create', origin: point }
      draggingRef.current = true
      selectionRef.current = { x: point.x, y: point.y, w: 0, h: 0 }
      return
    }

    const currentSelection = selectionRef.current
    if (!currentSelection) return

    // 除取色器外，只要点在已有标注上，就可以直接选中并拖动移动位置（QQ 截图手感）
    if (activeTool !== 'eyedropper' && pointInSelection(point, currentSelection)) {
      const ctx = overlayCtxRef.current ?? overlayCanvasRef.current?.getContext('2d') ?? null
      let hitAnn: Annotation | null = null
      for (let i = annotations.length - 1; i >= 0; i -= 1) {
        if (hitTestAnnotation(point, annotations[i], ctx)) {
          hitAnn = annotations[i]
          break
        }
      }
      if (hitAnn) {
        if (textEditor) commitText()
        const cloned: Annotation = {
          ...hitAnn,
          points: hitAnn.points ? hitAnn.points.map((pt) => ({ ...pt })) : undefined,
        }
        setSelectedAnnotationId(hitAnn.id)
        dragModeRef.current = {
          kind: 'move-annotation',
          id: hitAnn.id,
          origin: point,
          initial: cloned,
          moved: false,
        }
        movingAnnotationRef.current = {
          ...cloned,
          points: cloned.points ? cloned.points.map((pt) => ({ ...pt })) : undefined,
        }
        committedExcludeIdRef.current = hitAnn.id
        committedDirtyRef.current = true
        draggingRef.current = true
        setDragging(true)
        return
      }
    }

    setSelectedAnnotationId(null)

    if (activeTool === 'select') {
      if (pointInSelection(point, currentSelection)) {
        dockCustomPosRef.current = false
        dragModeRef.current = {
          kind: 'move',
          origin: point,
          initial: { ...currentSelection },
        }
        draggingRef.current = true
        setAdjustingSelection(true)
        setDragging(true)
      }
      return
    }

    // 可编辑区域严格限制在框选范围内
    if (!pointInSelection(point, currentSelection)) return

    if (activeTool === 'eyedropper') {
      copyTextSafe(lastMagHexRef.current)
      showToast(tRef.current('magnifier.copiedToast', { hex: lastMagHexRef.current }))
      return
    }

    if (activeTool === 'step') {
      const annotation: Annotation = {
        id: nextAnnotationId.current++,
        kind: 'step',
        color,
        strokeWidth,
        x1: point.x,
        y1: point.y,
        x2: point.x,
        y2: point.y,
        num: stepCounter,
      }
      setStepCounter((n) => n + 1)
      pushAnnotations([...annotations, annotation])
      return
    }

    if (activeTool === 'text') {
      // 阻止 mousedown 默认失焦行为，防止刚聚焦的行内输入框在松手瞬间被 blur 关掉
      event.preventDefault()
      if (textEditor) commitText()
      textEditorOpenedAtRef.current = performance.now()
      setTextEditor({
        x: clamp(point.x, currentSelection.x + 10, Math.max(currentSelection.x + 10, currentSelection.x + currentSelection.w - 80)),
        y: clamp(point.y, currentSelection.y + 24, Math.max(currentSelection.y + 24, currentSelection.y + currentSelection.h - 10)),
      })
      setTextDraft('')
      return
    }

    dragModeRef.current = { kind: 'annotate', origin: point }
    draftRef.current = {
      id: nextAnnotationId.current++,
      kind: activeTool,
      color,
      strokeWidth,
      fillStyle,
      mosaicMode,
      mosaicSize,
      x1: point.x,
      y1: point.y,
      x2: point.x,
      y2: point.y,
      points: activeTool === 'pen' || activeTool === 'highlighter' ? [point] : undefined,
    }
    draggingRef.current = true
    setDragging(true)
  }

  const onMouseMove = (event: React.MouseEvent) => {
    pendingPointerRef.current = { x: event.clientX, y: event.clientY, shiftKey: event.shiftKey }
    if (pointerRafRef.current === null) {
      pointerRafRef.current = requestAnimationFrame(flushPointerFrame)
    }
  }

  const onMouseUp = (event: React.MouseEvent) => {
    const mode = dragModeRef.current
    if (!draggingRef.current || !mode) return
    if (pointerRafRef.current !== null) {
      cancelAnimationFrame(pointerRafRef.current)
      pointerRafRef.current = null
    }
    pendingPointerRef.current = null
    draggingRef.current = false
    dragModeRef.current = null
    const endPoint = { x: event.clientX, y: event.clientY }

    if (mode.kind === 'create') {
      const dragDist = Math.hypot(endPoint.x - mode.origin.x, endPoint.y - mode.origin.y)
      const hover = hoverWindowRef.current
      if (dragDist < 8 && hover) {
        const snapped: Selection = {
          x: hover.x,
          y: hover.y,
          w: hover.width,
          h: hover.height,
        }
        selectionRef.current = snapped
        hoverWindowRef.current = null
        setSelection(snapped)
        setConfirmed(true)
        hideMagnifier()
        return
      }
      const finalSel = normalizeSelection(mode.origin, endPoint)
      if (isValidSelection(finalSel)) {
        selectionRef.current = finalSel
        hoverWindowRef.current = null
        setSelection(finalSel)
        setConfirmed(true)
        hideMagnifier()
      } else {
        selectionRef.current = null
        setSelection(null)
        syncSelectionOverlayDom()
      }
      return
    }

    setDragging(false)
    setAdjustingSelection(false)

    if (mode.kind === 'move') {
      const finalSel = moveSelection(
        mode.initial,
        endPoint.x - mode.origin.x,
        endPoint.y - mode.origin.y,
        window.innerWidth,
        window.innerHeight,
      )
      selectionRef.current = finalSel
      setSelection(finalSel)
      return
    }

    if (mode.kind === 'resize') {
      const finalSel = resizeSelection(
        mode.initial,
        mode.handle,
        endPoint.x - mode.origin.x,
        endPoint.y - mode.origin.y,
        window.innerWidth,
        window.innerHeight,
      )
      selectionRef.current = finalSel
      setSelection(finalSel)
      return
    }

    if (mode.kind === 'move-annotation') {
      const sel = selectionRef.current
      const dx = endPoint.x - mode.origin.x
      const dy = endPoint.y - mode.origin.y
      if (!mode.moved && Math.hypot(dx, dy) > 2) mode.moved = true
      const ctx = overlayCtxRef.current ?? overlayCanvasRef.current?.getContext('2d') ?? null
      const finalAnn = sel ? translateAnnotation(mode.initial, dx, dy, sel, ctx) : movingAnnotationRef.current
      movingAnnotationRef.current = null
      committedExcludeIdRef.current = null
      committedDirtyRef.current = true
      if (mode.moved && finalAnn) {
        // 把移动前的快照压入撤销栈，保证移动操作可撤销/重做
        const beforeMove = annotationsRef.current
        setUndoStack((current) => [...current, beforeMove])
        setAnnotations(beforeMove.map((item) => (item.id === mode.id ? finalAnn : item)))
        setRedoStack([])
      } else {
        paintAnnotationCanvas()
      }
      return
    }

    const activeDraft = draftRef.current
    draftRef.current = null
    if (activeDraft && selectionRef.current) {
      const sel = selectionRef.current
      const clamped = clampPointToSelection(endPoint, sel)
      if (activeDraft.points) {
        const lastPt = activeDraft.points[activeDraft.points.length - 1]
        if (!lastPt || Math.hypot(clamped.x - lastPt.x, clamped.y - lastPt.y) >= 0.5) {
          activeDraft.points.push(clamped)
        }
        activeDraft.x2 = clamped.x
        activeDraft.y2 = clamped.y
      } else if (activeDraft.kind === 'ellipse' && event.shiftKey) {
        const cx = mode.origin.x
        const cy = mode.origin.y
        const maxR = Math.max(0, Math.min(cx - sel.x, sel.x + sel.w - cx, cy - sel.y, sel.y + sel.h - cy))
        const r = Math.min(Math.hypot(clamped.x - cx, clamped.y - cy), maxR)
        activeDraft.x1 = cx - r
        activeDraft.y1 = cy - r
        activeDraft.x2 = cx + r
        activeDraft.y2 = cy + r
      } else {
        activeDraft.x1 = mode.origin.x
        activeDraft.y1 = mode.origin.y
        activeDraft.x2 = clamped.x
        activeDraft.y2 = clamped.y
      }
      const valid = activeDraft.points
        ? activeDraft.points.length > 2
        : Math.hypot(activeDraft.x2 - activeDraft.x1, activeDraft.y2 - activeDraft.y1) > 4
      if (valid) {
        pushAnnotations([...annotationsRef.current, activeDraft])
      } else {
        paintAnnotationCanvas()
      }
    }
  }

  const buildExportResult = async (
    current: Selection,
  ): Promise<{ blob: Blob; cssWidth: number; cssHeight: number; padCssX: number; padCssTop: number }> => {
    const image = imageRef.current
    if (!image || !image.complete || image.naturalWidth === 0) throw new Error(tRef.current('error.baseImageNotReady'))
    const displayed = image.getBoundingClientRect()
    const physical = physicalSelection(current, image.naturalWidth, image.naturalHeight, displayed.width, displayed.height)
    const scaleX = physical.w / current.w
    const scaleY = physical.h / current.h
    const scale = Math.min(scaleX, scaleY)

    const contentCanvas = document.createElement('canvas')
    contentCanvas.width = physical.w
    contentCanvas.height = physical.h
    const contentCtx = contentCanvas.getContext('2d')
    if (!contentCtx) throw new Error(tRef.current('error.canvasUnavailable'))
    contentCtx.drawImage(image, physical.x, physical.y, physical.w, physical.h, 0, 0, physical.w, physical.h)

    const src = sourceCanvasRef.current
    drawSpotlights(
      contentCtx,
      annotations.filter((item) => item.kind === 'spotlight'),
      current,
      current.x,
      current.y,
      scaleX,
      scaleY,
    )
    annotations
      .filter((item) => item.kind !== 'spotlight')
      .forEach((item) => drawSingleAnnotation(contentCtx, item, src, current.x, current.y, scaleX, scaleY))

    const preset = BACKDROP_PRESETS[exportBackdrop]
    const hasBackdrop = Boolean(preset?.stops)
    const physicalRadius = Math.round(cornerRadius * scale)
    const blur = Math.round(shadowSize * 1.3 * scale)
    const offsetY = Math.round(shadowSize * 0.36 * scale)

    let padX = 0
    let padTop = 0
    let padBottom = 0
    if (hasBackdrop) {
      const base = Math.max(Math.round(32 * scale), Math.round(shadowSize * 1.15 * scale))
      padX = base
      padTop = base
      padBottom = base
    } else if (shadowSize > 0) {
      padX = Math.ceil(blur * 1.25)
      padTop = Math.ceil(blur * 1.0)
      padBottom = Math.ceil(blur * 1.4 + offsetY)
    }

    let outputCanvas = contentCanvas
    if (hasBackdrop || cornerRadius > 0 || shadowSize > 0) {
      outputCanvas = document.createElement('canvas')
      outputCanvas.width = physical.w + padX * 2
      outputCanvas.height = physical.h + padTop + padBottom
      const outCtx = outputCanvas.getContext('2d')
      if (!outCtx) throw new Error(tRef.current('error.outputCanvasUnavailable'))

      if (hasBackdrop && preset.stops) {
        const g = outCtx.createLinearGradient(0, 0, outputCanvas.width, outputCanvas.height)
        g.addColorStop(0, preset.stops[0])
        g.addColorStop(1, preset.stops[1])
        outCtx.fillStyle = g
        outCtx.fillRect(0, 0, outputCanvas.width, outputCanvas.height)
      }

      if (shadowSize > 0) {
        outCtx.save()
        outCtx.shadowColor = `rgba(10, 16, 30, ${Math.min(0.45, 0.14 + shadowSize * 0.008)})`
        outCtx.shadowBlur = blur
        outCtx.shadowOffsetX = 0
        outCtx.shadowOffsetY = offsetY
        outCtx.fillStyle = '#ffffff'
        traceRoundedRect(outCtx, padX, padTop, physical.w, physical.h, physicalRadius)
        outCtx.fill()
        outCtx.restore()
      }

      outCtx.save()
      traceRoundedRect(outCtx, padX, padTop, physical.w, physical.h, physicalRadius)
      outCtx.clip()
      outCtx.drawImage(contentCanvas, padX, padTop)
      outCtx.restore()
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      outputCanvas.toBlob((value) => (value ? resolve(value) : reject(new Error(tRef.current('error.encodeFailed')))), 'image/png')
    })

    return {
      blob,
      cssWidth: Math.round(outputCanvas.width / scaleX),
      cssHeight: Math.round(outputCanvas.height / scaleY),
      padCssX: Math.round(padX / scaleX),
      padCssTop: Math.round(padTop / scaleY),
    }
  }

  const finish = async (destination?: 'translate' | 'screenshot') => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current)) return
    setDragging(false)
    dragModeRef.current = null
    try {
      const { blob } = await buildExportResult(current)
      await getCaptureBridge().commitCapture(session.sessionId, await blob.arrayBuffer(), destination)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tRef.current('error.cropFailed'))
    }
  }

  const save = async () => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current) || saving) return
    setSaving(true)
    try {
      const { blob } = await buildExportResult(current)
      const result = await getCaptureBridge().savePng(await blob.arrayBuffer())
      if (result) close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tRef.current('error.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const pinToDesktop = async () => {
    const current = selectionRef.current
    if (!session || !current || !isValidSelection(current)) return
    try {
      const { blob, cssWidth, cssHeight, padCssX, padCssTop } = await buildExportResult(current)
      await getCaptureBridge().pinCapture({
        sessionId: session.sessionId,
        png: await blob.arrayBuffer(),
        x: session.bounds.x + current.x - padCssX,
        y: session.bounds.y + current.y - padCssTop,
        width: cssWidth,
        height: cssHeight,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tRef.current('error.pinFailed'))
    }
  }

  /* 订阅流式 OCR 分块推送：引擎每识别完一条带就立刻把新行贴回原图对应位置并点亮 */
  useEffect(() => {
    const off = getCaptureBridge().onOcrChunk((chunk) => {
      if (!chunk || chunk.requestId !== ocrRequestIdRef.current) return
      const imgW = chunk.imageWidth || 1
      const imgH = chunk.imageHeight || 1
      const incoming: OcrHitLine[] = chunk.lines
        .filter((item): item is { text: string; box: { x: number; y: number; width: number; height: number } } =>
          Boolean(item.text.trim() && item.box && item.box.width > 0 && item.box.height > 0),
        )
        .map((item) => ({
          text: item.text,
          leftPct: clamp((item.box.x / imgW) * 100, 0, 100),
          topPct: clamp((item.box.y / imgH) * 100, 0, 100),
          widthPct: clamp((item.box.width / imgW) * 100, 1, 100),
          heightPct: clamp((item.box.height / imgH) * 100, 1, 100),
        }))
      if (!incoming.length) return
      setOcrLines((prev) => [...prev, ...incoming])
      setOcrText((prev) => (prev ? `${prev}\n${incoming.map((l) => l.text).join('\n')}` : incoming.map((l) => l.text).join('\n')))
    })
    return () => off?.()
  }, [])

  /* 截图内真正流式原位 OCR 识字：从上到下分带识别，识别出一块立刻在原图上显示一块 */
  const runInlineOcr = useCallback(async () => {
    const current = selectionRef.current
    const image = imageRef.current
    if (!current || !isValidSelection(current) || !image || image.naturalWidth === 0) return
    const reqId = Date.now()
    ocrRequestIdRef.current = reqId
    ocrTranslateAbortRef.current?.abort()
    ocrTranslateAbortRef.current = null
    setOcrStatus('running')
    setOcrText('')
    setOcrLines([])
    setOcrError('')
    setOcrTranslateStatus('idle')
    setOcrTranslations([])
    setOcrShowTranslation(false)
    setOcrTranslateError('')
    setOcrSweepKey((k) => k + 1)
    try {
      const displayed = image.getBoundingClientRect()
      const physical = physicalSelection(current, image.naturalWidth, image.naturalHeight, displayed.width, displayed.height)
      const canvas = document.createElement('canvas')
      canvas.width = physical.w
      canvas.height = physical.h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error(tRef.current('ocr.canvasFailed'))
      ctx.drawImage(image, physical.x, physical.y, physical.w, physical.h, 0, 0, physical.w, physical.h)
      const dataUrl = canvas.toDataURL('image/png')
      const outcome = await getCaptureBridge().recognizeOcr(dataUrl, reqId)
      if (ocrRequestIdRef.current !== reqId) return
      if (!outcome) {
        setOcrStatus('error')
        setOcrError(tRef.current('ocr.unsupported'))
        showToast(tRef.current('ocr.unsupported'))
        return
      }
      if (outcome.status === 'ok') {
        const text = outcome.text.trim()
        const imgW = outcome.imageWidth && outcome.imageWidth > 0 ? outcome.imageWidth : physical.w
        const imgH = outcome.imageHeight && outcome.imageHeight > 0 ? outcome.imageHeight : physical.h
        const finalLines: OcrHitLine[] = (outcome.lines ?? [])
          .filter((item): item is { text: string; box: { x: number; y: number; width: number; height: number } } =>
            Boolean(item.text.trim() && item.box && item.box.width > 0 && item.box.height > 0),
          )
          .map((item) => ({
            text: item.text,
            leftPct: clamp((item.box.x / imgW) * 100, 0, 100),
            topPct: clamp((item.box.y / imgH) * 100, 0, 100),
            widthPct: clamp((item.box.width / imgW) * 100, 1, 100),
            heightPct: clamp((item.box.height / imgH) * 100, 1, 100),
          }))
        setOcrText(text)
        setOcrLines(finalLines)
        setOcrStatus('done')
        if (finalLines.length > 0) {
          setOcrTranslateTarget(inferDefaultTargetLang(finalLines.map((line) => line.text)))
        }
        if (!text) showToast(tRef.current('ocr.noTextFound'))
      } else if (outcome.status === 'unsupported') {
        setOcrStatus('error')
        setOcrError(tRef.current('ocr.engineNotReady'))
        showToast(tRef.current('ocr.engineNotReady'))
      } else {
        setOcrStatus('error')
        setOcrError(outcome.reason || tRef.current('ocr.failed'))
        showToast(outcome.reason || tRef.current('ocr.failed'))
      }
    } catch (cause) {
      if (ocrRequestIdRef.current !== reqId) return
      const msg = cause instanceof Error ? cause.message : tRef.current('ocr.failed')
      setOcrStatus('error')
      setOcrError(msg)
      showToast(msg)
    }
  }, [showToast])

  /* 基于当前 OCR 识别行直接进行原位翻译，译文按行覆盖在截图对应文本块上 */
  const runInlineTranslate = useCallback(async (targetOverride?: InlineTranslateTarget) => {
    if (ocrLines.length === 0) return
    const target = targetOverride ?? ocrTranslateTarget
    ocrTranslateAbortRef.current?.abort()
    const controller = new AbortController()
    ocrTranslateAbortRef.current = controller
    setOcrTranslateStatus('running')
    setOcrTranslateError('')
    try {
      const outcome = await getCaptureBridge().translateOcrLines(
        ocrLines.map((line) => line.text),
        target,
      )
      if (controller.signal.aborted) return
      if (outcome.ok) {
        setOcrTranslations(outcome.results)
        setOcrTranslateStatus('done')
        setOcrShowTranslation(true)
      } else {
        const msg = outcome.error || tRef.current('ocr.translateFailed')
        setOcrTranslateStatus('error')
        setOcrTranslateError(msg)
        showToast(msg)
      }
    } catch (cause) {
      if (controller.signal.aborted) return
      const msg = cause instanceof Error ? cause.message : tRef.current('ocr.translateFailed')
      setOcrTranslateStatus('error')
      setOcrTranslateError(msg)
      showToast(msg)
    } finally {
      if (ocrTranslateAbortRef.current === controller) {
        ocrTranslateAbortRef.current = null
      }
    }
  }, [ocrLines, ocrTranslateTarget, showToast])

  const cycleTranslateTarget = useCallback(() => {
    const idx = INLINE_TRANSLATE_TARGETS.findIndex((item) => item.code === ocrTranslateTarget)
    const next = INLINE_TRANSLATE_TARGETS[(idx + 1) % INLINE_TRANSLATE_TARGETS.length].code
    setOcrTranslateTarget(next)
    if (ocrTranslateStatus === 'done' || ocrTranslateStatus === 'running') {
      void runInlineTranslate(next)
    }
  }, [ocrTranslateStatus, ocrTranslateTarget, runInlineTranslate])

  const resetSelection = () => {
    setConfirmed(false)
    setSelection(null)
    hoverWindowRef.current = null
    hoveredAnnotationIdRef.current = null
    draftRef.current = null
    movingAnnotationRef.current = null
    draggingRef.current = false
    selectionRef.current = null
    dragModeRef.current = null
    committedExcludeIdRef.current = null
    committedDirtyRef.current = true
    setAnnotations([])
    setSelectedAnnotationId(null)
    setUndoStack([])
    setRedoStack([])
    setTextEditor(null)
    setTextDraft('')
    setStepCounter(1)
    setActiveTool('select')
    if (scrollRunningRef.current) stopScrollEngine()
    setScrollPhase('ready')
    setScrollFrames(0)
    setScrollPreviewUrl('')
    setOcrStatus('idle')
    setOcrText('')
    setOcrLines([])
    setOcrError('')
    ocrTranslateAbortRef.current?.abort()
    ocrTranslateAbortRef.current = null
    setOcrTranslateStatus('idle')
    setOcrTranslations([])
    setOcrShowTranslation(false)
    setOcrTranslateError('')
    dockCustomPosRef.current = false
    dockDragRef.current = null
    dockDragPendingRef.current = null
    if (dockDragRafRef.current !== null) {
      cancelAnimationFrame(dockDragRafRef.current)
      dockDragRafRef.current = null
    }
    if (dockWrapRef.current) dockWrapRef.current.style.transform = ''
    setDockDragging(false)
  }

  const undo = useCallback(() => {
    if (!undoStack.length) return
    const next = undoStack[undoStack.length - 1]
    setUndoStack(undoStack.slice(0, -1))
    setRedoStack([...redoStack, annotations])
    setAnnotations(next)
  }, [annotations, redoStack, undoStack])

  const redo = useCallback(() => {
    if (!redoStack.length) return
    const next = redoStack[redoStack.length - 1]
    setRedoStack(redoStack.slice(0, -1))
    setUndoStack([...undoStack, annotations])
    setAnnotations(next)
  }, [annotations, redoStack, undoStack])

  const selectTool = useCallback((tool: Tool) => {
    setActiveTool((current) => (current === tool ? 'select' : tool))
    if (tool !== 'eyedropper') {
      hideMagnifier()
    }
  }, [hideMagnifier])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
        return
      }
      if (textEditor) {
        if (event.key === 'Enter') {
          event.preventDefault()
          commitText()
        }
        return
      }

      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'y') {
        event.preventDefault()
        redo()
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 'c' && confirmed) {
        // 原位 OCR 状态下如果用户划选了文字，Cmd+C 复制划选的文字而不是关闭截图
        const selectedText = window.getSelection()?.toString()
        if (ocrStatus === 'done' && selectedText) {
          event.preventDefault()
          copyTextSafe(selectedText)
          showToast(tRef.current('ocr.copiedSelectionToast'))
          return
        }
        event.preventDefault()
        void finish('screenshot')
        return
      }
      if ((event.metaKey || event.ctrlKey) && key === 's' && confirmed) {
        event.preventDefault()
        void save()
        return
      }
      if (key === 'c' && (!confirmed || activeTool === 'eyedropper')) {
        copyTextSafe(lastMagHexRef.current)
        showToast(tRef.current('eyedropper.copiedToast', { hex: lastMagHexRef.current }))
        return
      }
      if ((event.key === 'Backspace' || event.key === 'Delete') && confirmed && selectedAnnotationId !== null) {
        event.preventDefault()
        pushAnnotations(annotations.filter((item) => item.id !== selectedAnnotationId))
        setSelectedAnnotationId(null)
        hoveredAnnotationIdRef.current = null
        return
      }
      if (event.key === 'Enter' && confirmed) {
        event.preventDefault()
        if (captureMode === 'video') {
          if (videoPhase === 'ready') void startVideoRecording()
          else if (videoPhase === 'recording' || videoPhase === 'paused') void finishVideoRecording()
          return
        }
        if (captureMode === 'scroll') {
          if (scrollPhase === 'ready') void startScrollCapture()
          else if (scrollPhase === 'capturing') finishScrollCapture(tRef.current('scroll.manualDone'))
          return
        }
        void finish()
        return
      }
      if (event.key === 'F3' && confirmed) {
        event.preventDefault()
        void pinToDesktop()
        return
      }
      if (confirmed && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const shortcutMap: Record<string, Tool> = {
          r: 'rect',
          e: 'ellipse',
          a: 'arrow',
          p: 'pen',
          h: 'highlighter',
          t: 'text',
          n: 'step',
          m: 'mosaic',
          s: 'spotlight',
          i: 'eyedropper',
        }
        if (shortcutMap[key]) {
          selectTool(shortcutMap[key])
          return
        }
        if (key === 'o') {
          void runInlineOcr()
          return
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeTool, annotations, captureMode, close, confirmed, finishScrollCapture, finishVideoRecording, ocrStatus, pushAnnotations, redo, runInlineOcr, scrollPhase, selectTool, selectedAnnotationId, showToast, startScrollCapture, startVideoRecording, textEditor, undo, videoPhase])

  const onDoubleClick = (event: React.MouseEvent) => {
    if (!confirmed || !selectionRef.current) return
    const point = { x: event.clientX, y: event.clientY }
    if (!pointInSelection(point, selectionRef.current)) return
    // 双击已有文字标注时直接原地重新编辑内容
    const ctx = overlayCanvasRef.current?.getContext('2d')
    for (let i = annotations.length - 1; i >= 0; i -= 1) {
      const ann = annotations[i]
      if (ann.kind === 'text' && hitTestAnnotation(point, ann, ctx)) {
        textEditorOpenedAtRef.current = performance.now()
        setTextEditor({ x: ann.x1, y: ann.y1, editingId: ann.id })
        setTextDraft(ann.text ?? '')
        setColor(ann.color)
        setStrokeWidth(ann.strokeWidth)
        return
      }
    }
    if (activeTool !== 'text' && captureMode === 'region') {
      void finish()
    }
  }

  const onContextMenu = (event: React.MouseEvent) => {
    event.preventDefault()
    if (textEditor) {
      setTextEditor(null)
      setTextDraft('')
    } else if (confirmed) {
      resetSelection()
    } else {
      close()
    }
  }

  if (error) {
    return (
      <main className="cap-root fixed inset-0 flex items-center justify-center bg-ink/85 text-sheet" role="alertdialog" aria-label={t('error.captureFailedTitle')}>
        <div className="text-center text-sm">
          <p className="mb-3">{error}</p>
          <button
            type="button"
            onClick={close}
            className="inline-flex h-8 items-center rounded-lg border border-white/20 bg-white/15 px-3 text-xs font-medium text-white transition-colors hover:bg-white/25"
          >
            {t('common.closeWithEsc')}
          </button>
        </div>
      </main>
    )
  }

  if (!session) return null

  const hasSelectionArea = Boolean(selection && (selection.w > 2 || selection.h > 2))
  const canAdjustSelection = confirmed && activeTool === 'select'
  const displayRect: Selection | null = hasSelectionArea && selection ? selection : null

  const resizeHandles: Array<{ id: ResizeHandle; style: CSSProperties }> = selection
    ? [
        { id: 'nw', style: { left: selection.x - 5, top: selection.y - 5 } },
        { id: 'n', style: { left: selection.x + selection.w / 2 - 5, top: selection.y - 5 } },
        { id: 'ne', style: { left: selection.x + selection.w - 5, top: selection.y - 5 } },
        { id: 'e', style: { left: selection.x + selection.w - 5, top: selection.y + selection.h / 2 - 5 } },
        { id: 'se', style: { left: selection.x + selection.w - 5, top: selection.y + selection.h - 5 } },
        { id: 's', style: { left: selection.x + selection.w / 2 - 5, top: selection.y + selection.h - 5 } },
        { id: 'sw', style: { left: selection.x - 5, top: selection.y + selection.h - 5 } },
        { id: 'w', style: { left: selection.x - 5, top: selection.y + selection.h / 2 - 5 } },
      ]
    : []

  const strokeSizeIdx = Math.max(0, STROKE_WIDTHS.indexOf(strokeWidth as (typeof STROKE_WIDTHS)[number]))
  const currentTagText = ocrStatus !== 'idle' ? 'OCR' : t(TOOL_DRAWER_LABEL_KEYS[activeTool])
  const rootCursor = !confirmed ? 'cursor-crosshair' : activeTool === 'eyedropper' ? 'cursor-crosshair' : 'cursor-default'
  const insideCursor = canAdjustSelection
    ? 'cursor-move'
    : activeTool === 'text'
      ? 'cursor-text'
      : 'cursor-crosshair'

  const isScrollCapturing = captureMode === 'scroll' && scrollPhase === 'capturing'
  const isVideoLive = captureMode === 'video' && (videoPhase === 'countdown' || videoPhase === 'recording' || videoPhase === 'paused')
  const isLivePassthrough = isScrollCapturing || isVideoLive
  const isModeBusy =
    (captureMode === 'scroll' && scrollPhase !== 'ready')
    || (captureMode === 'video' && videoPhase !== 'ready')
  const recordQualityLabel =
    recordQuality === '480p'
      ? t('record.quality480p')
      : recordQuality === '720p'
        ? t('record.quality720p')
        : t('record.qualityOriginal')
  const recordFpsLabel =
    recordFormat === 'gif'
      ? `GIF · ${gifFps}fps`
      : `${t('record.video')} · ${videoFps}fps`

  return (
    <main
      className={`cap-root fixed inset-0 select-none ${rootCursor}`}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      aria-label={t('selection.aria')}
    >
      <img
        ref={imageRef}
        src={session.shotUrl}
        crossOrigin="anonymous"
        onLoad={onImageLoad}
        onError={onImageError}
        alt=""
        draggable={false}
        className={`pointer-events-none absolute inset-0 h-full w-full object-fill ${isLivePassthrough ? 'opacity-0' : ''}`}
      />

      {/* 轻量矢量暗化遮罩：与 5K 标注画布解耦，悬停吸附与拖拽选区均零像素重绘 */}
      <svg
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 h-full w-full ${isLivePassthrough ? 'opacity-0' : ''}`}
      >
        <path ref={dimMaskPathRef} fill="rgba(9, 13, 24, 0.48)" fillRule="evenodd" />
      </svg>

      {/* 标注画布：仅负责选区内的标注绘制，无标注时零重绘开销 */}
      <canvas
        ref={overlayCanvasRef}
        className={`pointer-events-none absolute inset-0 h-full w-full ${isLivePassthrough ? 'opacity-0' : ''}`}
      />

      {/* 选区高亮边框（常驻挂载并由 rAF 命令式更新坐标，避免窗口吸附/拖拽时 React 反复挂载） */}
      <div
        ref={selectionFrameRef}
        className={`absolute left-0 top-0 z-20 will-change-transform ${
          isVideoLive
            ? `pointer-events-none cap-rec-frame ${videoPhase === 'paused' || videoPhase === 'countdown' ? 'is-paused' : ''}`
            : isScrollCapturing
              ? 'pointer-events-none border-[var(--cap-accent)]'
              : !confirmed
                ? 'cap-snap-frame pointer-events-none border-[var(--cap-accent)]'
                : `border-[var(--cap-accent)] ${insideCursor}`
        }`}
        style={{
          display: 'none',
          borderStyle: 'solid',
          boxShadow: isVideoLive
            ? undefined
            : confirmed && shadowSize > 0 && captureMode === 'region'
              ? `0 ${Math.round(shadowSize * 0.42)}px ${Math.round(shadowSize * 1.45)}px rgba(8, 12, 24, ${Math.min(0.62, 0.16 + shadowSize * 0.01)}), 0 0 0 1px rgba(255, 255, 255, 0.55)`
              : '0 0 0 1px rgba(255, 255, 255, 0.55)',
        }}
      />

      {/* 录制选区右上角内部聚合胶囊（清晰度 + 格式 · FPS）：高对比底色，系统抓帧隐身不入画 */}
      {isVideoLive && displayRect && (
        <div
          className="cap-rec-corner-badge"
          style={{
            left: displayRect.x + displayRect.w - 8,
            top: displayRect.y + 8,
            transform: 'translateX(-100%)',
          }}
        >
          <span>{recordQualityLabel}</span>
          <span className="cap-rec-corner-sep" aria-hidden="true" />
          <span>{recordFpsLabel}</span>
        </div>
      )}

      {/* 录屏延迟倒计时居中浮标（鼠标穿透，不影响用户提前准备底层窗口） */}
      {captureMode === 'video' && videoPhase === 'countdown' && displayRect && countdownLeft > 0 && (
        <div
          className="pointer-events-none fixed z-40 flex items-center justify-center"
          style={{
            left: displayRect.x,
            top: displayRect.y,
            width: displayRect.w,
            height: displayRect.h,
          }}
          aria-live="assertive"
        >
          <div key={countdownLeft} className="cap-rec-countdown">
            {countdownLeft}
          </div>
        </div>
      )}

      {/* 8 向圆点缩放手柄（移动/缩放选区期间、长截图或录屏进行中隐藏） */}
      {confirmed && !adjustingSelection && !isModeBusy && resizeHandles.map(({ id, style }) => (
        <div
          key={id}
          onMouseDown={startResize(id)}
          className={`cap-handle ${HANDLE_CURSORS[id]}`}
          style={style}
        />
      ))}

      {/* 选区左上角尺寸、窗口吸附名与圆角/阴影角标（常驻挂载并由 rAF 命令式更新，零 React 重渲染） */}
      <div
        ref={sizeBadgeRef}
        className="cap-badge left-0 top-0 z-30 will-change-transform"
        style={{ display: 'none' }}
      >
        <span ref={sizeBadgeDimRef} />
        {confirmed && captureMode === 'region' && (
          <span className="cap-badge-style">
            {t('selection.styleBadge', { radius: cornerRadius, shadow: shadowSize })}
          </span>
        )}
        <span
          ref={sizeBadgeTitleRef}
          className="max-w-[220px] truncate font-sans font-normal opacity-80"
          style={{ display: 'none' }}
        />
      </div>

      {/* 光学点阵 OCR 扫描舞台（识别出一行/一块立刻在原图对应位置点亮并可复制） */}
      {confirmed && selection && ocrStatus !== 'idle' && (
        <div
          className={`cap-ocr-stage absolute z-30 ${ocrStatus === 'running' ? 'is-scanning is-running' : ''} ${ocrShowBoxes ? 'is-show-boxes' : ''}`}
          style={{
            left: selection.x,
            top: selection.y,
            width: selection.w,
            height: selection.h,
            borderRadius: cornerRadius,
            pointerEvents: ocrLines.length > 0 ? 'auto' : 'none',
            ['--cap-scan-h' as string]: `${selection.h}px`,
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseMove={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {/* 外周极光环、外发光与四角定位标（平滑淡入淡出） */}
          <div className="cap-ocr-glow" style={{ borderRadius: cornerRadius + 4 }} />
          <div className="cap-ocr-ring" style={{ borderRadius: cornerRadius + 2 }} />
          <div className="cap-ocr-brackets">
            <span className="cap-ocr-cb tl" />
            <span className="cap-ocr-cb tr" />
            <span className="cap-ocr-cb bl" />
            <span className="cap-ocr-cb br" />
          </div>

          {/* 选区内光学点阵与激光线 */}
          <div
            className="pointer-events-none absolute inset-0 overflow-hidden"
            style={{ borderRadius: cornerRadius }}
          >
            <div key={ocrSweepKey} className="cap-ocr-fx-grid">
              <div className="cap-ocr-matrix" />
              <div className="cap-ocr-laser" />
            </div>
          </div>

          {/* 原位文本识别块：每收到后端一个 chunk 即刻出现并可点击复制；译文模式下原位覆盖显示译文 */}
          {ocrLines.length > 0 && (
            <div
              className={`absolute inset-0 ${ocrShowTranslation ? 'overflow-visible' : 'overflow-hidden'}`}
              style={{ borderRadius: cornerRadius }}
            >
              {ocrLines.map((line, idx) => {
                const translated = ocrShowTranslation ? (ocrTranslations[idx] ?? '').trim() : ''
                const displayText = translated || line.text
                const fontScale = translated ? 0.72 : 0.78
                return (
                  <div
                    key={`${idx}-${line.leftPct}-${line.topPct}`}
                    className={`cap-ocr-hit is-lit ${translated ? 'is-translated' : ''} ${copiedOcrIdx === idx ? 'is-copied' : ''}`}
                    title={
                      translated
                        ? t('ocr.lineTranslatedTooltip', { text: line.text, translated })
                        : t('ocr.lineClickToCopy', { text: line.text })
                    }
                    style={{
                      left: `${line.leftPct}%`,
                      top: `${line.topPct}%`,
                      width: `${line.widthPct}%`,
                      height: `${line.heightPct}%`,
                      fontSize: `${Math.max(10, Math.round((line.heightPct / 100) * selection.h * fontScale))}px`,
                    }}
                    onClick={() => {
                      const selected = window.getSelection()?.toString()
                      if (selected) return
                      copyTextSafe(displayText)
                      setCopiedOcrIdx(idx)
                      setTimeout(() => setCopiedOcrIdx((cur) => (cur === idx ? null : cur)), 650)
                      const prefix = translated ? t('ocr.copiedTranslationPrefix') : t('ocr.copiedLinePrefix')
                      showToast(`${prefix}${displayText.slice(0, 28)}${displayText.length > 28 ? '...' : ''}`)
                    }}
                  >
                    {displayText}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* 行内文字标注输入框 */}
      {textEditor && (
        <div
          className="fixed z-60"
          style={{ left: textEditor.x, top: textEditor.y - 20 }}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <input
            ref={textInputRef}
            type="text"
            className="cap-inline-input"
            style={{ color: color === '#ffffff' ? '#141824' : color }}
            value={textDraft}
            onChange={(event) => setTextDraft(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                commitText()
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                close()
              }
            }}
            onBlur={() => {
              if (performance.now() - textEditorOpenedAtRef.current < 150) {
                requestAnimationFrame(() => textInputRef.current?.focus())
                return
              }
              commitText()
            }}
            placeholder={t('tool.textPlaceholder')}
            aria-label={t('tool.textAria')}
          />
        </div>
      )}

      {/* 像素放大镜（全命令式 transform 驱动，不触发 React 重渲染） */}
      <div
        ref={magnifierWrapRef}
        className="cap-magnifier left-0 top-0 will-change-transform"
        style={{ display: 'none' }}
      >
        <div className="relative h-[86px] w-full overflow-hidden bg-ink">
          <canvas ref={magCanvasRef} width={146} height={86} className="block h-full w-full" />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="size-3 border border-sheet/95 shadow-sm" />
          </div>
        </div>
        <div className="flex flex-col gap-0.5 px-2.5 py-1.5 font-mono text-[10.5px] leading-tight">
          <div className="flex items-center justify-between">
            <span ref={magPosTextRef} className="opacity-75">X:0 Y:0</span>
            <span ref={magSwatchDotRef} className="inline-block size-3 rounded-full border border-sheet/40" style={{ background: '#3B6CF5' }} />
          </div>
          <div className="flex items-center justify-between">
            <span ref={magHexTextRef} className="font-semibold">#3B6CF5</span>
            <span className="font-sans text-[9.5px] opacity-60">{t('magnifier.copyHint')}</span>
          </div>
        </div>
      </div>

      {/* 顶部模式切换工具栏：截图 / 长截图 / 录屏（采集与预览时隐藏避免挡内容） */}
      {!isModeBusy && (
      <div
        className="cap-top-hud"
        role="toolbar"
        aria-label={t('mode.switcherAria')}
        onMouseDown={(event) => event.stopPropagation()}
        onMouseMove={(event) => event.stopPropagation()}
        onMouseUp={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="cap-mode-well" role="tablist" aria-label={t('mode.switcherAria')}>
          <button
            type="button"
            role="tab"
            aria-selected={captureMode === 'region'}
            className={`cap-mode-btn ${captureMode === 'region' ? 'is-active' : ''}`}
            onClick={() => selectCaptureMode('region')}
          >
            <Camera className="size-[13px]" aria-hidden="true" />
            <span>{t('mode.region')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={captureMode === 'scroll'}
            className={`cap-mode-btn ${captureMode === 'scroll' ? 'is-active' : ''}`}
            onClick={() => selectCaptureMode('scroll')}
          >
            <ScrollText className="size-[13px]" aria-hidden="true" />
            <span>{t('mode.scroll')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={captureMode === 'video'}
            className={`cap-mode-btn ${captureMode === 'video' ? 'is-active' : ''}`}
            onClick={() => selectCaptureMode('video')}
          >
            <Video className="size-[13px]" aria-hidden="true" />
            <span>{t('mode.video')}</span>
          </button>
        </div>

        {session.canHideMainWindow && (
          <>
            <div className="cap-vsep" />

            <button
              type="button"
              role="switch"
              aria-checked={hideMainWindow}
              disabled={togglingHideMain}
              className={`cap-hide-toggle ${hideMainWindow ? 'is-on' : ''}`}
              onClick={() => void toggleHideMainWindow()}
              title={hideMainWindow ? t('mode.hideMainWindowOnTitle') : t('mode.hideMainWindowOffTitle')}
            >
              {hideMainWindow ? (
                <EyeOff className="cap-hide-toggle-icon size-[13px]" aria-hidden="true" />
              ) : (
                <Eye className="cap-hide-toggle-icon size-[13px]" aria-hidden="true" />
              )}
              <span>{t('mode.hideMainWindow')}</span>
              <span className="cap-mini-switch" aria-hidden="true">
                <span className="cap-mini-switch-thumb" />
              </span>
            </button>
          </>
        )}

        {confirmed && (
          <>
            <div className="cap-vsep" />
            <button
              type="button"
              className="cap-mode-btn"
              onClick={resetSelection}
              title={t('mode.reselectTitle')}
            >
              <RotateCcw className="size-[13px]" aria-hidden="true" />
              <span>{t('mode.reselect')}</span>
            </button>
          </>
        )}
      </div>
      )}

      {/* 视频 / GIF 录屏控制胶囊（准备态 / 录制中 / 暂停 / GIF 编码中） */}
      {captureMode === 'video' && confirmed && !adjustingSelection && (
        <div
          ref={dockWrapRef}
          className={`fixed z-50 max-w-[calc(100vw-16px)] ${dockDragging ? 'cap-dock-dragging will-change-transform' : ''}`}
          style={{ left: dockPos.left, bottom: dockPos.bottom }}
          onMouseEnter={() => {
            if (videoPhase === 'countdown' || videoPhase === 'recording' || videoPhase === 'paused') {
              getCaptureBridge().setMouseThrough(false)
            }
          }}
          onMouseLeave={() => {
            if (videoPhase === 'countdown' || videoPhase === 'recording' || videoPhase === 'paused') {
              getCaptureBridge().setMouseThrough(true)
            }
          }}
          onPointerDown={onDockPointerDown}
          onPointerMove={onDockPointerMove}
          onPointerUp={onDockPointerUp}
          onPointerCancel={onDockPointerUp}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseMove={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="cap-capsule-bar">
            <div className="cap-bar-main gap-2 px-3 py-2">
              <div
                className={`cap-drag-grip ${dockDragging ? 'is-dragging' : ''}`}
                title={t('common.dragToolbar')}
                aria-label={t('common.dragToolbar')}
              >
                <GripVertical className="size-[14px]" aria-hidden="true" />
              </div>

              {videoPhase === 'ready' && (
                <>
                  <div className="cap-mode-well" role="group" aria-label={t('record.formatAria')}>
                    <button
                      type="button"
                      className={`cap-mode-btn ${recordFormat === 'video' ? 'is-active' : ''}`}
                      onClick={() => setRecordFormat('video')}
                    >
                      <Video className="size-[12.5px]" aria-hidden="true" />
                      <span>{t('record.video')}</span>
                    </button>
                    <button
                      type="button"
                      className={`cap-mode-btn ${recordFormat === 'gif' ? 'is-active' : ''}`}
                      onClick={() => setRecordFormat('gif')}
                    >
                      <Film className="size-[12.5px]" aria-hidden="true" />
                      <span>GIF</span>
                    </button>
                  </div>

                  <span className="cap-vsep" />

                  <div className="cap-mode-well" role="group" aria-label={t('record.fpsAria')}>
                    {recordFormat === 'video' ? (
                      <>
                        <button
                          type="button"
                          className={`cap-mode-btn ${videoFps === 30 ? 'is-active' : ''}`}
                          onClick={() => setVideoFps(30)}
                        >
                          30fps
                        </button>
                        <button
                          type="button"
                          className={`cap-mode-btn ${videoFps === 60 ? 'is-active' : ''}`}
                          onClick={() => setVideoFps(60)}
                        >
                          60fps
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={`cap-mode-btn ${gifFps === 10 ? 'is-active' : ''}`}
                          onClick={() => setGifFps(10)}
                        >
                          10fps
                        </button>
                        <button
                          type="button"
                          className={`cap-mode-btn ${gifFps === 15 ? 'is-active' : ''}`}
                          onClick={() => setGifFps(15)}
                        >
                          15fps
                        </button>
                      </>
                    )}
                  </div>

                  <span className="cap-vsep" />

                  <div className="cap-right-cluster">
                    <div className="cap-action-well">
                      <button
                        type="button"
                        className="cap-tbtn is-danger"
                        onClick={close}
                        data-tip={t('tool.cancelTip')}
                        aria-label={t('common.cancel')}
                      >
                        <X className="size-[14.5px]" aria-hidden="true" />
                      </button>
                    </div>
                    <button
                      type="button"
                      className="cap-cta-capsule"
                      onClick={() => void startVideoRecording()}
                    >
                      <Video className="size-[13.5px]" aria-hidden="true" />
                      <span>
                        {recordDelaySec > 0
                          ? recordFormat === 'gif'
                            ? t('record.startAfterDelayGif', { sec: recordDelaySec })
                            : t('record.startAfterDelayVideo', { sec: recordDelaySec })
                          : recordFormat === 'gif'
                            ? t('record.startGif')
                            : t('record.startVideo')}
                      </span>
                    </button>
                  </div>
                </>
              )}

              {videoPhase === 'countdown' && (
                <>
                  <div className="cap-rec-status-pill">
                    <span className="cap-rec-dot is-paused" />
                    <span>{t('record.startingSoon')}</span>
                    <span className="font-mono text-[12.5px] font-semibold tabular-nums text-[var(--cap-accent)]">
                      {countdownLeft}s
                    </span>
                  </div>

                  <span className="cap-vsep" />

                  <div className="cap-right-cluster">
                    <button
                      type="button"
                      className="cap-pill-cancel"
                      onClick={cancelVideoCountdown}
                    >
                      <X className="size-[13px]" aria-hidden="true" />
                      <span>{t('record.cancelCountdown')}</span>
                    </button>
                  </div>
                </>
              )}

              {(videoPhase === 'recording' || videoPhase === 'paused') && (
                <>
                  <div className="cap-rec-status-pill">
                    <span className={`cap-rec-dot ${videoPhase === 'paused' ? 'is-paused' : ''}`} />
                    <span className="font-mono text-[12.5px] font-semibold tabular-nums">
                      {formatDurationClock(recordElapsedMs)}
                    </span>
                    {videoPhase === 'paused' && (
                      <span className="text-[11px] text-[var(--cap-ink-sec)]">{t('record.paused')}</span>
                    )}
                  </div>

                  <span className="cap-vsep" />

                  <div className="cap-right-cluster">
                    <div className="cap-action-well">
                      <button
                        type="button"
                        className="cap-tbtn"
                        onClick={toggleVideoPause}
                        data-tip={videoPhase === 'paused' ? t('record.resume') : t('record.pause')}
                        aria-label={videoPhase === 'paused' ? t('record.resume') : t('record.pause')}
                      >
                        {videoPhase === 'paused' ? (
                          <Play className="size-[13.5px]" aria-hidden="true" />
                        ) : (
                          <Pause className="size-[13.5px]" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        className="cap-tbtn is-danger"
                        onClick={close}
                        data-tip={t('record.cancelTip')}
                        aria-label={t('record.cancelAria')}
                      >
                        <X className="size-[14.5px]" aria-hidden="true" />
                      </button>
                    </div>
                    <button
                      type="button"
                      className="cap-cta-capsule is-recording"
                      onClick={() => void finishVideoRecording()}
                    >
                      <Square className="size-[12px] fill-current" aria-hidden="true" />
                      <span>{t('record.stop')}</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* 录屏准备态下层属性条：清晰度（标准 480p / 高清 720p / 原图）+ 延迟开始 */}
            {videoPhase === 'ready' && (
              <div className="cap-bar-sub">
                <div className="cap-sub-left">
                  <span className="text-[11px] font-medium text-[var(--cap-ink-sec)]">{t('record.qualityLabel')}</span>
                  <div className="cap-tool-track" role="group" aria-label={t('record.qualityAria')}>
                    {(
                      [
                        { id: '480p', label: t('record.quality480p') },
                        { id: '720p', label: t('record.quality720p') },
                        { id: 'original', label: t('record.qualityOriginal') },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`cap-sub-chip ${recordQuality === opt.id ? 'is-active' : ''}`}
                        onClick={() => setRecordQuality(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--cap-ink-sec)]">
                    <Timer className="size-[12px]" aria-hidden="true" />
                    <span>{t('record.delayLabel')}</span>
                  </span>
                  <div className="cap-tool-track" role="group" aria-label={t('record.delayAria')}>
                    {([0, 3, 5] as const).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        className={`cap-sub-chip ${recordDelaySec === sec ? 'is-active' : ''}`}
                        onClick={() => setRecordDelaySec(sec)}
                        title={sec === 0 ? t('record.delayNowTitle') : t('record.delaySecTitle', { sec })}
                      >
                        {sec === 0 ? t('record.delayNow') : `${sec}s`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 长截图控制胶囊：准备态与采集中（支持手动滚动 / 自动滚动一键切换，悬停自动接管鼠标） */}
      {captureMode === 'scroll' && confirmed && !adjustingSelection && scrollPhase !== 'preview' && (
        <div
          ref={dockWrapRef}
          className={`fixed z-50 max-w-[calc(100vw-16px)] ${dockDragging ? 'cap-dock-dragging will-change-transform' : ''}`}
          style={{ left: dockPos.left, bottom: dockPos.bottom }}
          onMouseEnter={() => {
            if (scrollPhase === 'capturing') getCaptureBridge().setMouseThrough(false)
          }}
          onMouseLeave={() => {
            if (scrollPhase === 'capturing') getCaptureBridge().setMouseThrough(true)
          }}
          onPointerDown={onDockPointerDown}
          onPointerMove={onDockPointerMove}
          onPointerUp={onDockPointerUp}
          onPointerCancel={onDockPointerUp}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseMove={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="cap-capsule-bar">
            <div className="cap-bar-main gap-2 px-3 py-2">
              <div
                className={`cap-drag-grip ${dockDragging ? 'is-dragging' : ''}`}
                title={t('common.dragToolbar')}
                aria-label={t('common.dragToolbar')}
              >
                <GripVertical className="size-[14px]" aria-hidden="true" />
              </div>

              {scrollPhase === 'capturing' ? (
                <div className="flex items-center gap-2 text-xs font-medium">
                  <span className="cap-scroll-dot" />
                  <span>{scrollDrive === 'auto' ? t('scroll.autoHint') : t('scroll.manualHint')}</span>
                  <span className="font-mono text-[11px] text-[var(--cap-ink-sec)]">
                    {t('scroll.framesStat', {
                      frames: scrollFrames,
                      width: scrollSize.width,
                      height: scrollSize.height,
                    })}
                  </span>
                </div>
              ) : (
                <span className="text-xs font-semibold">{t('mode.scroll')}</span>
              )}

              <span className="cap-vsep" />

              {/* 手动滚动 / 自动滚动 开关 */}
              <div className="cap-mode-well" role="group" aria-label={t('scroll.modeAria')}>
                <button
                  type="button"
                  className={`cap-mode-btn ${scrollDrive === 'manual' ? 'is-active' : ''}`}
                  onClick={() => setScrollDrive('manual')}
                >
                  {t('scroll.manual')}
                </button>
                <button
                  type="button"
                  className={`cap-mode-btn ${scrollDrive === 'auto' ? 'is-active' : ''}`}
                  onClick={() => setScrollDrive('auto')}
                >
                  {t('scroll.auto')}
                </button>
              </div>

              <span className="cap-vsep" />

              <div className="cap-right-cluster">
                <div className="cap-action-well">
                  <button
                    type="button"
                    className="cap-tbtn is-danger"
                    onClick={close}
                    data-tip={t('tool.cancelTip')}
                    aria-label={t('common.cancel')}
                  >
                    <X className="size-[14.5px]" aria-hidden="true" />
                  </button>
                </div>
                {scrollPhase === 'ready' ? (
                  <button
                    type="button"
                    className="cap-cta-capsule"
                    onClick={() => void startScrollCapture()}
                  >
                    <ScrollText className="size-[13.5px]" aria-hidden="true" />
                    <span>{t('scroll.start')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="cap-cta-capsule"
                    onClick={() => finishScrollCapture(t('scroll.manualDone'))}
                  >
                    <Check className="size-[14px]" strokeWidth={2.4} aria-hidden="true" />
                    <span>{t('common.done')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 长截图实时拼接迷你缩略条 */}
      {captureMode === 'scroll' && scrollPhase === 'capturing' && selection && (
        <div
          className="cap-scroll-preview-card pointer-events-none fixed z-40 overflow-hidden p-1.5"
          style={{
            left: selection.x + selection.w + 14 + 120 <= window.innerWidth
              ? selection.x + selection.w + 14
              : Math.max(12, selection.x - 134),
            top: clamp(selection.y, 16, Math.max(16, window.innerHeight - 320)),
            width: 116,
            maxHeight: 300,
          }}
        >
          <img
            ref={scrollThumbRef}
            alt=""
            className="block max-h-[280px] w-full rounded-xl object-contain"
          />
        </div>
      )}

      {/* 长截图完成预览卡片 */}
      {captureMode === 'scroll' && scrollPhase === 'preview' && scrollPreviewUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-6 backdrop-blur-sm"
          onMouseDown={(event) => event.stopPropagation()}
          onMouseMove={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="cap-scroll-preview-card flex w-full max-w-lg flex-col gap-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="cap-tool-tag">{t('mode.scroll')}</span>
                <span className="font-mono text-xs text-[var(--cap-ink-sec)]">
                  {t('scroll.previewStat', {
                    frames: scrollFrames,
                    width: scrollSize.width,
                    height: scrollSize.height,
                  })}
                </span>
              </div>
              <button
                type="button"
                className="cap-tbtn is-danger"
                onClick={close}
                aria-label={t('common.close')}
              >
                <X className="size-[15px]" aria-hidden="true" />
              </button>
            </div>
            <div className="max-h-[62vh] overflow-y-auto rounded-2xl border border-[var(--cap-hairline)] bg-[var(--cap-well-bg)] p-2">
              <img src={scrollPreviewUrl} alt={t('scroll.previewAlt')} className="mx-auto block h-auto max-w-full rounded-xl" />
            </div>
            <div className="flex items-center justify-end gap-2">
              <div className="cap-action-well">
                <button
                  type="button"
                  className="cap-tbtn"
                  onClick={() => void pinScrollResult()}
                  data-tip={t('common.pin')}
                  aria-label={t('common.pin')}
                >
                  <Pin className="size-[14.5px]" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="cap-tbtn"
                  onClick={() => void saveScrollResult()}
                  disabled={saving}
                  data-tip={t('common.savePng')}
                  aria-label={t('common.savePng')}
                >
                  <Download className="size-[14.5px]" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="cap-tbtn is-danger"
                  onClick={close}
                  data-tip={t('common.cancel')}
                  aria-label={t('common.cancel')}
                >
                  <X className="size-[14.5px]" aria-hidden="true" />
                </button>
              </div>
              <button
                type="button"
                className="cap-cta-capsule"
                onClick={() => void commitScrollResult('screenshot')}
              >
                <Check className="size-[14px]" strokeWidth={2.4} aria-hidden="true" />
                <span>{t('scroll.copyDone')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 轻提示 Toast */}
      {toast && (
        <div className="cap-toast" style={{ top: 58 }} role="status" aria-live="polite">
          <span className="size-2 shrink-0 rounded-full bg-[var(--cap-accent)]" />
          <span>{toast}</span>
        </div>
      )}

      {/* 同心胶囊一体式工具栏（仅常规截图模式显示；移动/缩放选区时先隐藏，松手后在新的选区位置出现，支持拖拽移动） */}
      {captureMode === 'region' && confirmed && !adjustingSelection && (
        <div
          ref={dockWrapRef}
          className={`fixed z-40 max-w-[calc(100vw-16px)] ${dragging ? 'pointer-events-none' : ''} ${dockDragging ? 'cap-dock-dragging will-change-transform' : ''}`}
          style={{ left: dockPos.left, bottom: dockPos.bottom }}
          onPointerDown={onDockPointerDown}
          onPointerMove={onDockPointerMove}
          onPointerUp={onDockPointerUp}
          onPointerCancel={onDockPointerUp}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseMove={(event) => event.stopPropagation()}
          onMouseUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="cap-capsule-bar">
            {/* 上层主工具轨：拖拽把手 + 滑动胶囊工具槽 + 撤销重做 + 右侧输出胶囊 */}
            <div className="cap-bar-main">
              <div
                className={`cap-drag-grip ${dockDragging ? 'is-dragging' : ''}`}
                title={t('common.dragToolbar')}
                aria-label={t('common.dragToolbar')}
              >
                <GripVertical className="size-[14px]" aria-hidden="true" />
              </div>

              <div ref={toolTrackRef} className="cap-tool-track" role="group" aria-label={t('tool.groupAria')}>
                <div ref={toolPillRef} className="cap-sliding-pill" style={{ opacity: 0 }} />
                {TOOL_META.map(({ id, labelKey, key, icon: Icon }) => {
                  const label = t(labelKey)
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`cap-tbtn ${activeTool === id && ocrStatus === 'idle' ? 'is-active' : ''}`}
                      onClick={() => selectTool(id)}
                      data-tip={`${label} (${key})`}
                      aria-label={label}
                      aria-pressed={activeTool === id && ocrStatus === 'idle'}
                    >
                      <Icon className="size-[15.5px]" aria-hidden="true" />
                    </button>
                  )
                })}
                <span className="cap-vsep" />
                {session.ocrEnabled && (
                  <button
                    type="button"
                    className={`cap-tbtn ${ocrStatus !== 'idle' ? 'is-active' : ''}`}
                    onClick={() => {
                      if (ocrStatus === 'done' || ocrStatus === 'error') setOcrStatus('idle')
                      else void runInlineOcr()
                    }}
                    data-tip={t('tool.ocrTip')}
                    aria-label={t('tool.ocr')}
                    aria-pressed={ocrStatus !== 'idle'}
                  >
                    <ScanText className="size-[15.5px]" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className={`cap-tbtn ${activeTool === 'eyedropper' && ocrStatus === 'idle' ? 'is-active' : ''}`}
                  onClick={() => selectTool('eyedropper')}
                  data-tip={t('tool.eyedropperTip')}
                  aria-label={t('tool.eyedropper')}
                  aria-pressed={activeTool === 'eyedropper' && ocrStatus === 'idle'}
                >
                  <Pipette className="size-[15.5px]" aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                className="cap-tbtn"
                onClick={undo}
                disabled={!undoStack.length}
                data-tip={t('tool.undoTip')}
                aria-label={t('common.undo')}
              >
                <Undo2 className="size-[15px]" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="cap-tbtn"
                onClick={redo}
                disabled={!redoStack.length}
                data-tip={t('tool.redoTip')}
                aria-label={t('common.redo')}
              >
                <Redo2 className="size-[15px]" aria-hidden="true" />
              </button>

              <span className="cap-vsep" />

              <div className="cap-right-cluster" role="group" aria-label={t('tool.outputGroupAria')}>
                <div className="cap-action-well">
                  <button
                    type="button"
                    className="cap-tbtn"
                    onClick={() => void pinToDesktop()}
                    data-tip={t('tool.pinTip')}
                    aria-label={t('common.pin')}
                  >
                    <Pin className="size-[14.5px]" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="cap-tbtn"
                    onClick={() => void save()}
                    disabled={saving}
                    data-tip={t('tool.savePngTip')}
                    aria-label={t('common.savePng')}
                  >
                    <Download className="size-[14.5px]" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="cap-tbtn is-danger"
                    onClick={close}
                    data-tip={t('tool.cancelTip')}
                    aria-label={t('common.cancel')}
                  >
                    <X className="size-[14.5px]" aria-hidden="true" />
                  </button>
                </div>
                <button
                  type="button"
                  className="cap-cta-capsule"
                  onClick={() => void finish()}
                  title={t('tool.doneTip')}
                >
                  <Check className="size-[14px]" strokeWidth={2.4} aria-hidden="true" />
                  <span>{t('common.done')}</span>
                </button>
              </div>
            </div>

            {/* 下层无缝定高属性条：工具胶囊 + 8 色板 + 3 档线宽滑动槽 + 内联圆角/阴影滑块 */}
            <div className="cap-bar-sub">
              <div className="cap-sub-left">
                <span className="cap-tool-tag">
                  <span className="cap-tag-dot" style={{ background: color }} />
                  <span>{currentTagText}</span>
                </span>

                {ocrStatus !== 'idle' ? (
                  <div className="flex items-center gap-2 text-[11.5px] text-[var(--cap-ink-sec)]">
                    <span
                      className={`cap-ocr-status-dot ${
                        ocrStatus === 'running' || ocrTranslateStatus === 'running' ? 'is-busy' : ''
                      }`}
                    />
                    <span>
                      {ocrStatus === 'running'
                        ? (ocrLines.length > 0
                          ? t('ocr.runningWithCount', { count: ocrLines.length })
                          : t('ocr.running'))
                        : ocrTranslateStatus === 'running'
                          ? t('ocr.translating', { lang: t(TARGET_LANG_LABEL_KEYS[ocrTranslateTarget]) })
                          : ocrStatus === 'done'
                            ? (ocrShowTranslation && ocrTranslations.length > 0
                              ? t('ocr.translatedCount', { count: ocrTranslations.filter(Boolean).length })
                              : ocrTranslateStatus === 'error'
                                ? (ocrTranslateError || t('ocr.translateFailed'))
                                : t('ocr.recognizedCount', { count: ocrLines.length }))
                            : (ocrError || t('ocr.failed'))}
                    </span>
                    {ocrStatus === 'done' && (
                      <>
                        {session.inlineTranslateEnabled && ocrLines.length > 0 && (
                          <>
                            <button
                              type="button"
                              className="cap-sub-chip"
                              title={t('ocr.switchTargetTitle')}
                              onClick={cycleTranslateTarget}
                            >
                              {t('ocr.targetPrefix', { lang: t(TARGET_LANG_LABEL_KEYS[ocrTranslateTarget]) })}
                            </button>
                            {ocrTranslateStatus === 'done' && ocrTranslations.length > 0 ? (
                              <button
                                type="button"
                                className={`cap-sub-chip ${ocrShowTranslation ? 'is-active' : ''}`}
                                onClick={() => setOcrShowTranslation((v) => !v)}
                              >
                                {ocrShowTranslation ? t('ocr.inlineTranslation') : t('ocr.showTranslation')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                className={`cap-sub-chip ${ocrTranslateStatus === 'running' ? 'is-active' : ''}`}
                                disabled={ocrTranslateStatus === 'running'}
                                onClick={() => void runInlineTranslate()}
                              >
                                {ocrTranslateStatus === 'running' ? t('ocr.translatingBtn') : t('ocr.translateBtn')}
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          className="cap-sub-chip"
                          onClick={() => void runInlineOcr()}
                        >
                          {t('ocr.reRecognize')}
                        </button>
                        {!ocrShowTranslation && (
                          <button
                            type="button"
                            className={`cap-sub-chip ${ocrShowBoxes ? 'is-active' : ''}`}
                            onClick={() => setOcrShowBoxes((v) => !v)}
                          >
                            {t('ocr.highlightBoxes')}
                          </button>
                        )}
                        {ocrText && (
                          <button
                            type="button"
                            className="cap-sub-chip is-active"
                            onClick={() => {
                              const useTranslated = ocrShowTranslation && ocrTranslations.length > 0
                              const content = useTranslated
                                ? ocrTranslations.filter((t) => t.trim()).join('\n')
                                : ocrText
                              copyTextSafe(content)
                              showToast(
                                useTranslated
                                  ? t('ocr.copiedAllTranslationsToast', {
                                      count: ocrTranslations.filter((item) => item.trim()).length,
                                    })
                                  : t('ocr.copiedAllTextToast', { count: ocrLines.length }),
                              )
                            }}
                          >
                            {ocrShowTranslation && ocrTranslations.length > 0
                              ? t('ocr.copyAllTranslations')
                              : t('ocr.copyAllText')}
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      className="cap-sub-chip"
                      onClick={() => {
                        clearOcrRevealTimers()
                        setOcrStatus('idle')
                        setOcrTranslateStatus('idle')
                        setOcrTranslations([])
                        setOcrShowTranslation(false)
                        setOcrTranslateError('')
                      }}
                    >
                      {t('common.close')}
                    </button>
                  </div>
                ) : activeTool === 'mosaic' ? (
                  <div className="flex items-center gap-2">
                    <div className="cap-tool-track">
                      <button
                        type="button"
                        className={`cap-sub-chip ${mosaicMode === 'pixel' ? 'is-active' : ''}`}
                        onClick={() => setMosaicMode('pixel')}
                      >
                        {t('style.pixelMosaic')}
                      </button>
                      <button
                        type="button"
                        className={`cap-sub-chip ${mosaicMode === 'blur' ? 'is-active' : ''}`}
                        onClick={() => setMosaicMode('blur')}
                      >
                        {t('style.gaussianBlur')}
                      </button>
                    </div>
                    <label className="cap-fx-item text-[11.5px] text-[var(--cap-ink-sec)]">
                      <span>{t('style.granularity')}</span>
                      <input
                        type="range"
                        min={6}
                        max={22}
                        value={mosaicSize}
                        onChange={(event) => setMosaicSize(Number(event.target.value))}
                        className="cap-slim-range"
                      />
                      <span className="cap-fx-val">{mosaicSize}</span>
                    </label>
                  </div>
                ) : (
                  <>
                    <div className="cap-swatch-row">
                      {SWATCH_COLORS.map((swatch) => (
                        <button
                          key={swatch.hex}
                          type="button"
                          className={`cap-swatch ${color === swatch.hex ? 'is-active' : ''}`}
                          style={{ background: swatch.hex }}
                          data-tip={swatch.name}
                          aria-label={swatch.name}
                          onClick={() => setColor(swatch.hex)}
                        />
                      ))}
                    </div>

                    <span className="cap-vsep" style={{ height: 14 }} />

                    <div className="cap-size-track" role="group" aria-label={t('style.strokeWidthAria')}>
                      <div
                        className="cap-size-slider"
                        style={{ transform: `translateX(${strokeSizeIdx * 25}px)` }}
                      />
                      {STROKE_WIDTHS.map((w, idx) => (
                        <button
                          key={w}
                          type="button"
                          className={`cap-size-btn ${strokeWidth === w ? 'is-active' : ''}`}
                          onClick={() => setStrokeWidth(w)}
                          aria-label={t('style.strokeWidthItem', { index: idx + 1 })}
                        >
                          <span
                            className="cap-size-dot"
                            style={{ width: 4 + idx * 3, height: 4 + idx * 3 }}
                          />
                        </button>
                      ))}
                    </div>

                    {(activeTool === 'rect' || activeTool === 'ellipse') && (
                      <div className="cap-tool-track">
                        <button
                          type="button"
                          className={`cap-sub-chip ${fillStyle === 'outline' ? 'is-active' : ''}`}
                          onClick={() => setFillStyle('outline')}
                        >
                          {t('style.stroke')}
                        </button>
                        <button
                          type="button"
                          className={`cap-sub-chip ${fillStyle === 'filled' ? 'is-active' : ''}`}
                          onClick={() => setFillStyle('filled')}
                        >
                          {t('style.fill')}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="cap-fx-inline">
                <label className="cap-fx-item">
                  <span>{t('style.cornerRadius')}</span>
                  <input
                    className="cap-slim-range"
                    type="range"
                    min={0}
                    max={32}
                    value={cornerRadius}
                    onChange={(event) => updateFrameStyle({ cornerRadius: Number(event.target.value) })}
                  />
                  <span className="cap-fx-val">{cornerRadius}px</span>
                </label>
                <label className="cap-fx-item">
                  <span>{t('style.shadow')}</span>
                  <input
                    className="cap-slim-range"
                    type="range"
                    min={0}
                    max={48}
                    value={shadowSize}
                    onChange={(event) => updateFrameStyle({ shadowSize: Number(event.target.value) })}
                  />
                  <span className="cap-fx-val">{shadowSize}</span>
                </label>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
