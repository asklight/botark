import { describe, expect, it, vi } from 'vitest'
import { canFastPathCleanRoomReplyText, cleanRoomReplyText } from './model'

/**
 * Deterministic work counter for the linear-scan guards below (replaces
 * wall-clock budgets, which flake under parallel Vitest workers).
 */
function measureCleanWork(input: string) {
  const charCodeAtSpy = vi.spyOn(String.prototype, 'charCodeAt')
  const sliceSpy = vi.spyOn(String.prototype, 'slice')
  const indexOfSpy = vi.spyOn(String.prototype, 'indexOf')
  try {
    const cleaned = cleanRoomReplyText(input)
    return {
      cleaned,
      charCodeAtCalls: charCodeAtSpy.mock.calls.length,
      sliceCalls: sliceSpy.mock.calls.length,
      backtickSearches: indexOfSpy.mock.calls.filter(
        (call) => typeof call[0] === 'string' && call[0].includes('`')
      ).length
    }
  } finally {
    charCodeAtSpy.mockRestore()
    sliceSpy.mockRestore()
    indexOfSpy.mockRestore()
  }
}

describe('cleanRoomReplyText', () => {
  it('strips event-ref and Elicitation tags from prose', () => {
    expect(cleanRoomReplyText('Done.<event-ref task_id="t1" event_id="e1" />\n<Elicitation label="x" />Next'))
      .toBe('Done.\nNext')
  })

  it('rewrites an ElicitationsGroup into its message and labels', () => {
    expect(cleanRoomReplyText(
      'Done.<event-ref task_id="t1" event_id="e1" />\n' +
      '<ElicitationsGroup message="Choose one"><Elicitation label="Alpha"/><Elicitation label="Beta"/></ElicitationsGroup>'
    )).toBe('Done.\n\nChoose one\n- Alpha\n- Beta')
  })

  it('drops group tags but keeps body text when the group has no message attribute', () => {
    expect(cleanRoomReplyText('<ElicitationsGroup><Elicitation label="A"/>Body text</ElicitationsGroup>'))
      .toBe('Body text')
  })

  it('collapses runs of blank lines in prose', () => {
    expect(cleanRoomReplyText('a\n\n\n\nb')).toBe('a\n\nb')
  })

  it('keeps an unclosed protocol tag literal instead of eating the text', () => {
    expect(cleanRoomReplyText('start <event-ref task_id="x"')).toBe('start <event-ref task_id="x"')
  })

  it('does not strip tags or collapse blank lines inside fenced code blocks', () => {
    const input = [
      'Before',
      '<event-ref id="1" />',
      '```xml',
      '<event-ref id="2" />',
      '',
      '',
      'keep blank lines',
      '```',
      'After <event-ref id="3" />'
    ].join('\n')
    expect(cleanRoomReplyText(input)).toBe([
      'Before',
      '',
      '```xml',
      '<event-ref id="2" />',
      '',
      '',
      'keep blank lines',
      '```',
      'After'
    ].join('\n'))
  })

  it('keeps tag-like text inside an unclosed fence verbatim to the end', () => {
    const input = 'Intro\n~~~\n<event-ref id="1" />\n\n\nstill code'
    expect(cleanRoomReplyText(input)).toBe(input)
  })

  it('does not strip tags inside inline code spans', () => {
    expect(cleanRoomReplyText('Use `<event-ref />` literally.<event-ref id="9" />'))
      .toBe('Use `<event-ref />` literally.')
  })

  it('cleans a large unclosed ElicitationsGroup tag in one scan (no ReDoS)', () => {
    const input = '<ElicitationsGroup ' + 'message="x" '.repeat(20_000)
    const small = measureCleanWork('<ElicitationsGroup ' + 'message="x" '.repeat(2_000))
    const large = measureCleanWork(input)
    // The previous regex implementation needed ~15 s for this input; the scanner
    // touches each character O(1) times, independent of the unclosed tag's length.
    expect(large.cleaned).toBe(input.trim())
    expect(large.charCodeAtCalls).toBe(small.charCodeAtCalls)
    expect(large.sliceCalls).toBe(small.sliceCalls)
  })

  it('cleans repeated unclosed event-ref tags in linear work (no ReDoS)', () => {
    const input = '<event-ref '.repeat(20_000)
    const small = measureCleanWork('<event-ref '.repeat(5_000))
    const large = measureCleanWork(input)
    // The previous regex implementation needed ~9 s for this input.
    expect(large.cleaned).toBe(input.trim())
    expect(large.charCodeAtCalls).toBeLessThanOrEqual(2 * 20_000)
    // 4x the input must cost ~4x the work, never ~16x (quadratic rescanning).
    expect(large.charCodeAtCalls).toBeLessThanOrEqual(5 * small.charCodeAtCalls)
    expect(large.sliceCalls).toBeLessThanOrEqual(5 * small.sliceCalls)
  })

  it('does not rescan for a closing group tag whose > is missing (no ReDoS)', () => {
    // Every opening group re-ran an unbounded indexOf('>') search when the
    // only closing tag lacked its '>': 248 KB of this took ~3.3 s.
    const input = '<ElicitationsGroup message="m">'.repeat(8_000) + '</elicitationsgroup'
    const { cleaned, charCodeAtCalls } = measureCleanWork(input)
    // One failed closing-tag scan sets `groupCloseMissing`, so the remaining
    // 7,999 groups never search again (a rescan per group is ~2,000x this bound).
    expect(charCodeAtCalls).toBeLessThanOrEqual(4 * input.length)
    // The opening tags are dropped; the unclosed closing tag stays literal.
    expect(cleaned).toBe('</elicitationsgroup')
  })

  it('does not let a missing closing > swallow prose across newlines', () => {
    // The unbounded indexOf('>') used to jump to the '>' in "a > b" and
    // delete "Afterwards: a >" from the output.
    const input = '<ElicitationsGroup message="Pick"><Elicitation label="A"/></ElicitationsGroup' +
      '\n\nAfterwards: a > b and c < d'
    expect(cleanRoomReplyText(input)).toBe('</ElicitationsGroup\n\nAfterwards: a > b and c < d')
  })

  it('cleans unmatched backtick runs of every length in one indexed pass (no rescan)', () => {
    // "`".repeat(r) + "x" for r = 1..K with no blank line: each distinct
    // run length used to rescan the whole remainder (O(N^1.5); ~2.2 s at
    // 1.28 MB). No run ever matches, so the text passes through unchanged.
    let input = ''
    for (let r = 1; r <= 1_000; r++) input += '`'.repeat(r) + 'x'
    const { cleaned, charCodeAtCalls, backtickSearches } = measureCleanWork(input)
    // Paragraph runs are indexed once by length; closing runs are never searched via indexOf.
    expect(backtickSearches).toBe(0)
    expect(charCodeAtCalls).toBeLessThanOrEqual(2 * input.length)
    expect(cleaned).toBe(input)
  })

  it('collapses CRLF blank lines', () => {
    expect(cleanRoomReplyText('a\r\n\r\n\r\nb')).toBe('a\n\nb')
    expect(cleanRoomReplyText('a\r\nb')).toBe('a\nb')
  })

  it('preserves clean markdown with non-protocol tags, inline code, and fences verbatim', () => {
    const input = [
      '## Summary',
      '',
      'Compare a < b && c > d with <br>, <event-refs>, and <elicitations>.',
      'Inline `<event-ref id="1" />` and ~~deprecated~~ notes stay intact.',
      '',
      '```xml',
      '<event-ref id="2" />',
      '',
      'keep single blank line',
      '```',
      '',
      '~~~same-line~~~'
    ].join('\n')
    expect(cleanRoomReplyText(input)).toBe(input)
  })

  it('trims outer whitespace on clean prose without altering interior blank lines', () => {
    expect(cleanRoomReplyText('  \n\nFirst paragraph\n\nSecond paragraph\n  ')).toBe('First paragraph\n\nSecond paragraph')
    expect(cleanRoomReplyText('a\n \nb')).toBe('a\n \nb')
  })

  it('gates the fast path on protocol tag candidates, CR, and 3+ newline runs', () => {
    expect(canFastPathCleanRoomReplyText('')).toBe(true)
    expect(canFastPathCleanRoomReplyText('## Plain\n\nMarkdown with `code`, <br>, <event-refs>, and a < b')).toBe(true)
    expect(canFastPathCleanRoomReplyText('```xml\n<div />\n\nkeep single blank line\n```')).toBe(true)
    expect(canFastPathCleanRoomReplyText('a\n \nb')).toBe(true)

    expect(canFastPathCleanRoomReplyText('Done.<event-ref task_id="t1" event_id="e1" />')).toBe(false)
    expect(canFastPathCleanRoomReplyText('<Elicitation label="A"/>')).toBe(false)
    expect(canFastPathCleanRoomReplyText('<elicitationsgroup message="Next"></ELICITATIONSGROUP>')).toBe(false)
    expect(canFastPathCleanRoomReplyText('start <event-ref task_id="x"')).toBe(false)
    // Lexical pre-check: candidates or blank-line runs inside code defer to the scanner.
    expect(canFastPathCleanRoomReplyText('```xml\n<event-ref id="2" />\n```')).toBe(false)
    expect(canFastPathCleanRoomReplyText('```\na\n\n\nb\n```')).toBe(false)
    expect(canFastPathCleanRoomReplyText('a\rb')).toBe(false)
    expect(canFastPathCleanRoomReplyText('a\r\nb')).toBe(false)
    expect(canFastPathCleanRoomReplyText('a\n\n\nb')).toBe(false)
  })

  it('agrees with the full code-aware scanner on clean markdown fast-path inputs', () => {
    const samples = [
      [
        '## Summary',
        '',
        'Compare a < b && c > d with <br>, <event-refs>, and `inline <tag />` code.',
        '',
        '```xml',
        '<div />',
        '',
        'keep single blank line',
        '```'
      ].join('\n'),
      'Unclosed fence\n```ts\nconst ok = 1 < 2\n\nstill code',
      'Unclosed inline `span\n\nsecond paragraph with ~~strike~~',
      '  \n\nLeading blank lines\n \nwhitespace-only interior line\n\n  '
    ]
    for (const sample of samples) {
      expect(canFastPathCleanRoomReplyText(sample)).toBe(true)
      expect(cleanRoomReplyText(sample)).toBe(sample.trim())
      // A leading protocol tag forces the full scanner; stripping it must yield
      // the exact same bytes as the no-tag fast path.
      const scanned = `<event-ref task_id="t1" event_id="e1" />\n${sample}`
      expect(canFastPathCleanRoomReplyText(scanned)).toBe(false)
      expect(cleanRoomReplyText(scanned)).toBe(sample.trim())
    }
  })

  it('collapses CRLF even when split across stripped protocol tags', () => {
    expect(cleanRoomReplyText('a\r<event-ref id="1" />\nb')).toBe('a\nb')
    expect(cleanRoomReplyText('a\r\n\r<event-ref id="1" />\n\r\nb')).toBe('a\n\nb')
  })

  it('handles leading tildes and CRLF runs in plain prose without eating fence markers', () => {
    expect(cleanRoomReplyText('~alpha\r\n~~beta<event-ref id="1" />\n\n\n~gamma')).toBe('~alpha\n~~beta\n\n~gamma')
    expect(cleanRoomReplyText('~\r<event-ref id="1" />\n~')).toBe('~\n~')
  })
})
