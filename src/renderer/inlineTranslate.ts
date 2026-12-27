export type InlineTranslateTarget = 'zh' | 'en' | 'ja' | 'ko'

export const INLINE_TRANSLATE_TARGETS: ReadonlyArray<{ code: InlineTranslateTarget; label: string }> = [
  { code: 'zh', label: '中' },
  { code: 'en', label: '英' },
  { code: 'ja', label: '日' },
  { code: 'ko', label: '韩' },
]

/** 根据 OCR 识别文本的语种占比，自动推断默认目标语言：中文为主则译成英文，否则译成中文 */
export function inferDefaultTargetLang(lines: string[]): InlineTranslateTarget {
  const sample = lines.join(' ')
  const cjkCount = (sample.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latinCount = (sample.match(/[A-Za-z]/g) ?? []).length
  const kanaCount = (sample.match(/[\u3040-\u30ff]/g) ?? []).length
  const hangulCount = (sample.match(/[\uac00-\ud7af]/g) ?? []).length

  if (kanaCount > 2 || hangulCount > 2) return 'zh'
  if (cjkCount >= 2 && cjkCount * 3 >= latinCount) return 'en'
  return 'zh'
}
