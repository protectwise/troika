import bidiFactory from 'bidi-js'
import { createTypesetter } from '../src/Typesetter.js'
import { getCaretAtPoint, getSelectionRects } from '../src/selectionUtils.js'

const FONT_SIZE = 100
const UNITS_PER_EM = 1000
const ADVANCE_WIDTH = 500

// A metric-only ParsedFont: no font file, glyph paths, atlas, GPU, or network is needed.
const font = {
  src: 'metric-only',
  unitsPerEm: UNITS_PER_EM,
  ascender: 800,
  descender: -200,
  lineGap: 0,
  capHeight: 700,
  xHeight: 500,
  forEachGlyph(text, fontSize, letterSpacing, callback) {
    let penX = 0
    for (let charIndex = 0; charIndex < text.length; charIndex++) {
      const glyph = {
        index: text.charCodeAt(charIndex),
        advanceWidth: ADVANCE_WIDTH,
        xMin: 0,
        yMin: 0,
        xMax: 0,
        yMax: 0,
        path: ''
      }
      callback(glyph, penX, 0, charIndex)
      penX += ADVANCE_WIDTH / UNITS_PER_EM * fontSize + letterSpacing * fontSize
    }
    return penX
  }
}
const typesetter = createTypesetter(() => {
  throw new Error('Unexpected font resolution')
}, bidiFactory())

function typeset(text, letterSpacing = 0, sizeRanges = null) {
  let result
  typesetter.typeset({
    text,
    fontSize: FONT_SIZE,
    letterSpacing,
    sizeRanges,
    includeCaretPositions: true,
    preResolvedFonts: {chars: Array.from(text).fill(0), fonts: [font]}
  }, value => { result = value })
  if (!result) throw new Error('Expected synchronous typesetting')
  return result
}

describe.each([0, 0.2, 0.5, -0.1])('letterSpacing=%p', letterSpacing => {
  const text = 'A B'
  const advance = ADVANCE_WIDTH / UNITS_PER_EM * FONT_SIZE + letterSpacing * FONT_SIZE

  test('includes spacing in every character end edge and selection rectangle', () => {
    const info = typeset(text, letterSpacing)
    for (let i = 0; i < text.length; i++) {
      const start = i * advance
      const end = start + advance
      expect(info.caretPositions[i * 4]).toBe(start)
      expect(info.caretPositions[i * 4 + 1]).toBe(end)
      expect(getSelectionRects(info, i, i + 1)[0]).toMatchObject({left: start, right: end})
    }
  })

  test('places the final caret after the full final advance', () => {
    const info = typeset(text, letterSpacing)
    expect(getCaretAtPoint(info, text.length * advance, 0)).toMatchObject({
      x: text.length * advance,
      charIndex: text.length
    })
  })
})

test('uses each character\'s effective font size for letterSpacing', () => {
  const info = typeset('AB', 0.2, {0: 100, 1: 200})
  expect(info.caretPositions[4]).toBe(70) // First full advance: 50 + 0.2 * 100
  expect(info.caretPositions[5]).toBe(210) // Second end edge: 70 + 100 + 0.2 * 200
  expect(getSelectionRects(info, 1, 2)[0]).toMatchObject({left: 70, right: 210})
  expect(getCaretAtPoint(info, 210, 0)).toMatchObject({x: 210, charIndex: 2})
})

test('keeps empty text and zero-width selections empty', () => {
  const info = typeset('')
  expect(info.caretPositions).toHaveLength(0)
  expect(getSelectionRects(info, 0, 0)).toEqual([])
})
