/*global __dirname*/

import { readFileSync } from 'fs'
import { join } from 'path'
import bidiFactory from 'bidi-js'
import fontParser from '../src/FontParser.js'
import { createTypesetter } from '../src/Typesetter.js'
import expected from './fixtures/indic-shaping.json'

const bidi = bidiFactory()

async function loadFont(name, change = bytes => bytes) {
  const bytes = change(new Uint8Array(readFileSync(join(__dirname, 'fixtures', name))))
  const font = await fontParser.onMainThread(bytes.buffer)
  font.src = name
  return font
}

// Find the entry of a table in a font file. It has the offset of the table at 8 and its length at 12.
function findTable(bytes, name) {
  let record = 12
  while (String.fromCharCode(...bytes.slice(record, record + 4)) !== name) record += 16
  return record
}

// Replace the substitutions of a font by ligatures for Kannada: [[...glyph ids], id of the ligature]
function replaceLigatures(bytes, ligatures) {
  const tag = name => [0, 2].map(i => name.charCodeAt(i) << 8 | name.charCodeAt(i + 1))
  // Some values, the number of subtables, their offsets, and the subtables
  const makeTable = (values, subtables) => {
    let offset = 2 * (values.length + 1 + subtables.length)
    const offsets = subtables.map(({length}) => (offset += 2 * length) - 2 * length)
    return [...values, subtables.length, ...offsets, ...subtables.flat()]
  }
  const firstIds = Array.from(new Set(ligatures.map(([ids]) => ids[0]))).sort((a, b) => a - b)
  const lookup = makeTable([1, 0], firstIds.map(firstId => makeTable([], ligatures.filter(([ids]) => ids[0] === firstId)
    .map(([ids, ligature]) => [ligature, ids.length, ...ids.slice(1)]))))
  lookup[1] = 2 * lookup.length
  lookup.push(1, firstIds.length, ...firstIds)
  const table = [
    1, 0, 10, 30, 44,
    1, ...tag('knd2'), 8, 4, 0, 0, 0xFFFF, 1, 0,
    1, ...tag('akhn'), 8, 0, 1, 0,
    ...makeTable([], [makeTable([4, 0], [lookup])])
  ]
  const result = new Uint8Array(bytes.length + 2 * table.length)
  result.set(bytes)
  const view = new DataView(result.buffer)
  table.forEach((value, i) => view.setUint16(bytes.length + 2 * i, value))
  const record = findTable(bytes, 'GSUB')
  view.setUint32(record + 8, bytes.length)
  view.setUint32(record + 12, 2 * table.length)
  return result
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

// The first character of the syllable and the line, as the height of its baseline, of every visible glyph
function getLineOfEachGlyph(font, text, options) {
  const {glyphPositions, glyphIds} = typeset(font, text, options)
  const own = []
  font.forEachGlyph(text, 10, 0, (glyph, x, y, charIndex) => {
    if (glyph.path) own.push({y, charIndex})
  })
  expect(glyphIds).toHaveLength(own.length)
  return own.map(({y, charIndex}, i) => ({charIndex, line: (glyphPositions[i * 2 + 1] - y).toFixed(2)}))
}

function expectWholeSyllables(font, text, maxWidths) {
  maxWidths.forEach(maxWidth => {
    const lines = {}
    getLineOfEachGlyph(font, text, {maxWidth, overflowWrap: 'break-word'}).forEach(({charIndex, line}) => {
      lines[charIndex] = lines[charIndex] || line
      expect({maxWidth, charIndex, line}).toEqual({maxWidth, charIndex, line: lines[charIndex]})
    })
    expect(new Set(Object.values(lines)).size).toBeGreaterThan(1)
  })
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

  test('puts signs on the same characters as HarfBuzz, and on a dotted circle after others', () => {
    const [characters, placeholders] = expected.placeholders
    const circle = getGlyphs(synthetic, '\u25cc').glyphs[0].id
    for (let sign = 0x93E; sign < 0xD80; sign += 0x80) {
      const hasCircle = text => getGlyphs(synthetic, text).glyphs.some(({id}) => id === circle)
      expect(Array.from(characters).filter(c => !hasCircle(c + String.fromCharCode(sign))).join('')).toBe(placeholders)
    }
  })

  test.each(['12', '-', 'abc-', '(1-', ' -'])('does not change %j before a word', before => {
    const {glyphs, width} = getGlyphs(kannada, before)
    const word = getGlyphs(kannada, 'ಕನ್ನಡ').glyphs
    expect(getGlyphs(kannada, before + 'ಕನ್ನಡ').glyphs).toEqual(glyphs.concat(
      word.map(({id, x, y, charIndex}) => ({id, x: x + width, y, charIndex: charIndex + before.length}))
    ))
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

  test('never breaks a line inside a syllable', () => {
    expectWholeSyllables(kannada, text, [1, 4, 8, 12, 16, 20])
  })

  test('never breaks a line between a hyphen and the sign on it', () => {
    expectWholeSyllables(kannada, 'ಕ-\u0cbeಕಕ', Array.from({length: 20}, (_, i) => i + 1))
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

  test.each([0, 1, 2])('a glyph made from a joiner is visible, also in later texts (%i first)', async first => {
    const plain = await loadFont('kannada-subset.ttf', bytes => replaceLigatures(bytes, []))
    const [zwj, virama, ya, ma, ha] = Array.from('\u200d\u0ccdಯಮಹ', char => getGlyphs(plain, char).glyphs[0].id)
    // With and without a joiner before the virama, and a joiner alone
    const ligatures = [[[zwj, virama, ya], ma], [[virama, ya], ma], [[zwj], ha]]
    const font = await loadFont('kannada-subset.ttf', bytes => replaceLigatures(bytes, ligatures))
    const texts = ['ರ್\u200dಯ', 'ಕ್ಯ', 'ಕ\u200d']
    for (const text of [texts[first], ...texts, 'ಮಹ']) {
      expect(typeset(font, text).glyphIds).toHaveLength(2)
    }
  })

  test('damaged layout tables fall back to unshaped text', async () => {
    const font = await loadFont('kannada-subset.ttf', bytes => {
      const view = new DataView(bytes.buffer)
      view.setUint16(view.getUint32(findTable(bytes, 'GDEF') + 8) + 10, 0xFFF0) // points outside of the file
      return bytes
    })
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(getGlyphs(font, 'ಸ್ತ್ರೀ').glyphs.length).toBeGreaterThan(0)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
