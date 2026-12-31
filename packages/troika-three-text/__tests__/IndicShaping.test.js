/*global __dirname*/

import { readFileSync } from 'fs'
import { join } from 'path'
import bidiFactory from 'bidi-js'
import fontParser from '../src/FontParser.js'
import { createTypesetter } from '../src/Typesetter.js'
import expected from './fixtures/indic-shaping.json'

const bidi = bidiFactory()

async function loadFont(name) {
  const bytes = new Uint8Array(readFileSync(join(__dirname, 'fixtures', name)))
  const font = await fontParser.onMainThread(bytes.buffer)
  font.src = name
  return font
}

function getGlyphs(font, text, letterSpacing = 0) {
  const glyphs = []
  const width = font.forEachGlyph(text, font.unitsPerEm, letterSpacing, (glyph, x, y, charIndex) => {
    glyphs.push({id: glyph.index, x, y, charIndex})
  })
  return {glyphs, width}
}

function typeset(font, text, options) {
  const resolveFonts = (text, callback) => callback({chars: new Uint8Array(text.length), fonts: [font]})
  let result
  createTypesetter(resolveFonts, bidi).typeset(
    {text, fontSize: 10, sdfGlyphSize: 64, includeCaretPositions: true, ...options},
    info => { result = info }
  )
  return result
}

function getLineOfEachChar({caretPositions}, text) {
  const bottoms = Array.from(text, (_, i) => caretPositions[i * 4 + 2])
  const lines = Array.from(new Set(bottoms))
  return bottoms.map(bottom => lines.indexOf(bottom))
}

function expectSameAsHarfBuzz(font, [text, glyphs, advance]) {
  const actual = getGlyphs(font, text)
  expect(actual.glyphs.map(({id}) => id)).toEqual(glyphs.map(([id]) => id))
  actual.glyphs.forEach(({x, y}, i) => {
    expect(x).toBeCloseTo(glyphs[i][1], 3)
    expect(y).toBeCloseTo(glyphs[i][2], 3)
  })
  expect(actual.width).toBeCloseTo(advance, 3)
}

let kannada, synthetic
beforeAll(async () => {
  kannada = await loadFont('kannada-subset.ttf')
  synthetic = await loadFont('indic-synthetic.ttf')
})

describe('shaping', () => {
  Object.keys(expected.synthetic).forEach(script => {
    test.each(expected.synthetic[script])(`${script}: %s`, (...entry) => {
      expectSameAsHarfBuzz(synthetic, entry)
    })
  })

  test.each(expected.kannada)('Kannada font: %s', (...entry) => {
    expectSameAsHarfBuzz(kannada, entry)
  })

  test.each(expected.marks)('marks with anchors: %s', (...entry) => {
    expectSameAsHarfBuzz(synthetic, entry)
  })

  test('gives the same result when words are part of a longer text', () => {
    const {glyphs} = getGlyphs(kannada, 'abc ಸ್ತ್ರೀ abc ಕನ್ನಡ')
    const [stri, kannadaWord] = ['ಸ್ತ್ರೀ', 'ಕನ್ನಡ'].map(word => expected.kannada.find(([text]) => text === word))
    const ids = glyphs.map(({id}) => id)
    const latin = getGlyphs(kannada, 'abc ').glyphs.map(({id}) => id)
    expect(ids).toEqual([
      ...latin, ...stri[1].map(([id]) => id), latin[3], ...latin, ...kannadaWord[1].map(([id]) => id)
    ])
    expect(glyphs[4].charIndex).toBe(4)
    expect(glyphs[glyphs.length - 1].charIndex).toBeLessThan('abc ಸ್ತ್ರೀ abc ಕನ್ನಡ'.length)
  })

  test('maps all glyphs of a syllable to its first character', () => {
    // ka, then n + na, then da
    const indices = getGlyphs(kannada, 'ಕನ್ನಡ').glyphs.map(({charIndex}) => charIndex)
    expect(Array.from(new Set(indices))).toEqual([0, 1, 4])
  })

  test('adds letterSpacing between syllables only', () => {
    const {width} = getGlyphs(kannada, 'ಕನ್ನಡ')
    expect(getGlyphs(kannada, 'ಕನ್ನಡ', 0.1).width).toBeCloseTo(width + 3 * 0.1 * kannada.unitsPerEm, 3)
  })

  test.each(['\u200d', '\u200c\u200d', '\u0ccd', '\u0cbe', '\u0c95\u200d', '\u0c95\u0ccd'])('handles incomplete text %j', text => {
    const {glyphs, width} = getGlyphs(kannada, text)
    expect(Number.isFinite(width)).toBe(true)
    glyphs.forEach(({x, y}) => expect(Number.isFinite(x + y)).toBe(true))
  })
})

describe('layout', () => {
  const text = 'ಕನ್ನಡ ಸ್ತ್ರೀ ರಾಷ್ಟ್ರ'
  const syllables = ['ಕ', 'ನ್ನ', 'ಡ', ' ', 'ಸ್ತ್ರೀ', ' ', 'ರಾ', 'ಷ್ಟ್ರ']

  test('never breaks a line inside a syllable', () => {
    [1, 8, 12, 20].forEach(maxWidth => {
      const lines = getLineOfEachChar(typeset(kannada, text, {maxWidth, overflowWrap: 'break-word'}), text)
      expect(new Set(lines).size).toBeGreaterThan(1)
      let index = 0
      syllables.forEach(syllable => {
        const own = lines.slice(index, index += syllable.length)
        expect(new Set(own).size).toBe(1)
      })
    })
  })

  test('has carets for every character, from left to right', () => {
    const {caretPositions} = typeset(kannada, text)
    let previous = -Infinity
    for (let i = 0; i < text.length; i++) {
      const [start, end] = [caretPositions[i * 4], caretPositions[i * 4 + 1]]
      expect(start).toBeGreaterThanOrEqual(previous - 1e-4)
      expect(end).toBeGreaterThanOrEqual(start)
      previous = start
    }
  })

  test('places runs of different sizes next to each other', () => {
    const widthOf = result => result.blockBounds[2] - result.blockBounds[0]
    const word = 'ಸ್ತ್ರೀ'
    const mixed = typeset(kannada, word + word, {sizeRanges: {0: 10, [word.length]: 20}})
    expect(widthOf(mixed)).toBeCloseTo(3 * widthOf(typeset(kannada, word)), 2)
  })
})

describe('unusual input', () => {
  test('a syllable that starts with a joiner does not hide its glyphs elsewhere', async () => {
    const font = await loadFont('kannada-subset.ttf')
    const count = typeset(font, 'ಕಾ').glyphIds.length
    const other = await loadFont('kannada-subset.ttf')
    typeset(other, 'ಕ \u200Cಾ')
    expect(typeset(other, 'ಕಾ').glyphIds).toHaveLength(count)
  })

  test('Vedic accents do not end a run of another script', () => {
    const ids = text => getGlyphs(kannada, text).glyphs.map(({id}) => id)
    const word = ids('ಸ್ತ್ರೀ')
    expect(ids('ಸ್ತ್ರೀ ಅ\u0952').slice(0, word.length)).toEqual(word)
  })

  test('caret positions are finite if marks are reordered at the start', () => {
    for (const text of ['\u0CCD\u0CBC', '\u0951\u0CCD\u0CB0']) {
      expect(Array.from(typeset(kannada, text).caretPositions).every(Number.isFinite)).toBe(true)
    }
  })

  test('a script without rules in the font does not affect other scripts', () => {
    const word = getGlyphs(kannada, 'ಸ್ತ್ರೀ').glyphs
    const mixed = getGlyphs(kannada, 'ಸ್ತ್ರೀक').glyphs
    expect(mixed.slice(0, word.length)).toEqual(word)
    expect(mixed[word.length].charIndex).toBe(6)
  })

  test('damaged layout tables fall back to unshaped text', async () => {
    const bytes = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'kannada-subset.ttf')))
    const view = new DataView(bytes.buffer)
    for (let i = 0; i < view.getUint16(4); i++) {
      const record = 12 + i * 16
      if (String.fromCharCode(...bytes.slice(record, record + 4)) === 'GDEF') {
        view.setUint16(view.getUint32(record + 8) + 10, 0xFFF0) // points outside of the file
      }
    }
    const font = await fontParser.onMainThread(bytes.buffer)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(getGlyphs(font, 'ಸ್ತ್ರೀ').glyphs.length).toBeGreaterThan(0)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
