import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') {
  console.error('build:native:universal is only supported on macOS')
  process.exit(1)
}

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const nativeDir = path.join(rootDir, 'native')
const outNode = path.join(nativeDir, 'build', 'Release', 'nonactivating.node')
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eck-universal-'))

const env = { ...process.env }
if (!env.SDKROOT) {
  try {
    env.SDKROOT = execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], {
      encoding: 'utf8',
    }).trim()
  } catch {
    /* ignore */
  }
}

try {
  const arm64Copy = path.join(tmpDir, 'nonactivating-arm64.node')
  const x64Copy = path.join(tmpDir, 'nonactivating-x64.node')

  execFileSync('npx', ['-y', 'node-gyp', 'rebuild', '--arch=arm64'], {
    cwd: nativeDir,
    env,
    stdio: 'inherit',
  })
  fs.copyFileSync(outNode, arm64Copy)

  execFileSync('npx', ['-y', 'node-gyp', 'rebuild', '--arch=x64'], {
    cwd: nativeDir,
    env,
    stdio: 'inherit',
  })
  fs.copyFileSync(outNode, x64Copy)

  execFileSync('lipo', ['-create', arm64Copy, x64Copy, '-output', outNode], {
    stdio: 'inherit',
  })
  execFileSync('lipo', ['-info', outNode], { stdio: 'inherit' })
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
