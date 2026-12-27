import fs from 'node:fs'
import path from 'node:path'
import type { CaptureWindowRect } from '../shared/types'

export interface NativeCaptureAddon {
  makeNonActivating?: (handle: Buffer) => void
  disableWindowAnimation?: (handle: Buffer) => void
  prepareNonActivatingPanel?: (handle: Buffer) => void
  showNonActivatingPanel?: (handle: Buffer) => void
  listVisibleWindows?: () => CaptureWindowRect[]
  sendScrollWheel?: (x: number, y: number, deltaY: number) => void
}

let cachedAddon: NativeCaptureAddon | null | undefined

/**
 * 尝试加载 macOS N-API 原生模块（nonactivating.node）。
 * 支持按顺序在自定义路径、Electron resourcesPath、以及包内 native/build/Release 查找；
 * 加载失败时返回 null，由调用方自动降级到纯 Electron 路径。
 */
export function loadNativeCaptureAddon(customPath?: string): NativeCaptureAddon | null {
  if (process.platform !== 'darwin') return null
  if (cachedAddon !== undefined && !customPath) return cachedAddon

  const candidates: string[] = []
  if (customPath) candidates.push(customPath)
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'native', 'nonactivating.node'))
  }
  const localCandidates = [
    path.resolve(__dirname, '../../native/build/Release/nonactivating.node'),
    path.resolve(__dirname, '../../../native/build/Release/nonactivating.node'),
  ]
  for (const p of localCandidates) {
    // 兼容打包进 app.asar 后 electron-builder asarUnpack 解包到 app.asar.unpacked 的路径
    if (p.includes('app.asar') && !p.includes('app.asar.unpacked')) {
      candidates.push(p.replace('app.asar', 'app.asar.unpacked'))
    }
    candidates.push(p)
  }

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require(candidate) as NativeCaptureAddon
      if (mod && typeof mod === 'object') {
        cachedAddon = mod
        return mod
      }
    } catch {
      /* 继续尝试下一个候选路径 */
    }
  }

  cachedAddon = null
  return null
}
