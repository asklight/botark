import { afterEach, describe, expect, it } from 'vitest'
import { CA } from '@shared/i18n.ca'
import { ES } from '@shared/i18n.es'
import { JA } from '@shared/i18n.ja'
import { KO } from '@shared/i18n.ko'
import { WORKSPACE_APPROVAL_STRINGS, WORKSPACE_APPROVAL_ZH } from '@shared/workspaceApprovalCopy'
import { desktopPair } from '@/lib/desktopCopy'
import { usePrefsStore, type Locale } from '@/store/prefsStore'

const HAN_RE = /\p{Script=Han}/u
const KANA_RE = /[\u3040-\u30ff]/
const HANGUL_RE = /[\uac00-\ud7af]/
const FORMAL_KO_RE = /습니다|합니다|십시오|하시오/
const SIMPLIFIED_ONLY_IN_ZH = /[读写设规则记许请这为个时间开关门类该书对发现过还将从与话销]/

const originalLocale = usePrefsStore.getState().locale

afterEach(() => {
  usePrefsStore.setState({ locale: originalLocale })
})

function slots(text: string): string[] {
  return (text.match(/\{\d+\}/g) ?? []).sort()
}

describe('workspace approval rule copy', () => {
  it('translates every string into all six locales (en, zh, ja, es, ko, ca)', () => {
    expect(WORKSPACE_APPROVAL_STRINGS.length).toBeGreaterThan(30)
    for (const key of WORKSPACE_APPROVAL_STRINGS) {
      expect(key.trim().length, key).toBeGreaterThan(0)
      for (const [locale, value] of [
        ['zh', WORKSPACE_APPROVAL_ZH[key]],
        ['ja', JA[key]],
        ['es', ES[key]],
        ['ko', KO[key]],
        ['ca', CA[key]]
      ] as const) {
        expect(typeof value, `${locale}:${key}`).toBe('string')
        expect(value!.trim().length, `${locale}:${key}`).toBeGreaterThan(0)
        expect(slots(value!), `${locale}:${key} slots`).toEqual(slots(key))
      }
      expect(WORKSPACE_APPROVAL_ZH[key], `zh:${key}`).toMatch(HAN_RE)
    }
  })

  it('checks Korean and Japanese translations at the syllable level', () => {
    let jaWithKana = 0
    for (const key of WORKSPACE_APPROVAL_STRINGS) {
      const ko = KO[key]!
      expect(ko, `ko:${key}`).toMatch(HANGUL_RE)
      expect(HAN_RE.test(ko), `ko hanja in ${key}`).toBe(false)
      expect(KANA_RE.test(ko), `ko kana in ${key}`).toBe(false)
      expect(FORMAL_KO_RE.test(ko), `ko formal ending in ${key}`).toBe(false)

      const ja = JA[key]!
      expect(ja, `ja untranslated: ${key}`).not.toBe(key)
      expect(ja, `ja:${key}`).toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/)
      expect(SIMPLIFIED_ONLY_IN_ZH.test(ja), `ja simplified char in ${key} -> ${ja}`).toBe(false)
      if (KANA_RE.test(ja)) jaWithKana++

      expect(HAN_RE.test(ES[key]!), `es han in ${key}`).toBe(false)
      expect(HAN_RE.test(CA[key]!), `ca han in ${key}`).toBe(false)
    }
    // Short kanji-only labels (e.g. 有効期間) are idiomatic; the rest must use kana.
    expect(jaWithKana).toBeGreaterThanOrEqual(WORKSPACE_APPROVAL_STRINGS.length - 3)
  })

  it('renders the relabeled remember option and rule entry in each display locale', () => {
    const expected: Record<Locale, string> = {
      en: 'Always allow reading this file',
      zh: WORKSPACE_APPROVAL_ZH['Always allow reading this file']!,
      ja: JA['Always allow reading this file']!,
      es: ES['Always allow reading this file']!,
      ko: KO['Always allow reading this file']!,
      ca: CA['Always allow reading this file']!
    }
    for (const [locale, text] of Object.entries(expected) as Array<[Locale, string]>) {
      usePrefsStore.setState({ locale })
      expect(desktopPair(WORKSPACE_APPROVAL_ZH['Always allow reading this file']!, 'Always allow reading this file')).toBe(text)
      const ruleEntry = desktopPair(WORKSPACE_APPROVAL_ZH['Set rule for this directory…']!, 'Set rule for this directory…')
      expect(ruleEntry.trim().length).toBeGreaterThan(0)
      if (locale !== 'en') expect(ruleEntry).not.toBe('Set rule for this directory…')
    }
  })
})
