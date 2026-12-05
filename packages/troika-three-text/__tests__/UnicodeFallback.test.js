/*global require*/

const mockThree = jest.requireActual('three')
jest.mock('three', () => mockThree)

jest.mock('../src/FontParser.js', () => url => ({
  ascender: 800,
  descender: -200,
  lineGap: 0,
  unitsPerEm: 1000,
  supportsCodePoint: code => code === 65,
  forEachGlyph(text, fontSize, letterSpacing, callback) {
    const advanceWidth = url.endsWith('/primary.ttf') ? 300 : 500
    let charIndex = 0
    let x = 0
    for (const char of text) {
      callback({
        index: char === 'A' ? 1 : 0,
        advanceWidth,
        xMin: 0,
        xMax: 500,
        yMin: 0,
        yMax: 700,
        path: 'M0,0L500,0L500,700Z'
      }, x, 0, charIndex)
      charIndex += char.length
      x += advanceWidth / 1000 * fontSize + letterSpacing
    }
  }
}))

jest.mock('../src/SDFGenerator.js', () => ({
  generateSDF: () => Promise.resolve({timing: 0}),
  warmUpSDFCanvas: () => {}
}))

const originalFetch = self.fetch
const originalXHR = self.XMLHttpRequest
const originalCreateImageBitmap = self.createImageBitmap

beforeEach(() => {
  jest.resetModules()
  self.fetch = jest.fn(() => Promise.reject(new Error('Offline')))
  self.createImageBitmap = () => {}
  self.XMLHttpRequest = class {
    open(method, url) {
      this.url = url
    }
    send() {
      this.status = 200
      this.response = this.url
      this.onload()
    }
  }
  jest.spyOn(self.XMLHttpRequest.prototype, 'open')
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  jest.restoreAllMocks()
  self.fetch = originalFetch
  self.XMLHttpRequest = originalXHR
  self.createImageBitmap = originalCreateImageBitmap
})

function setupText(config) {
  const {configureTextBuilder} = require('../src/TextBuilder.js')
  const {Text} = require('../src/Text.js')
  configureTextBuilder({useWorker: false, ...config})
  return new Text()
}

function sync(text) {
  return new Promise(resolve => text.sync(resolve))
}

test('uses the local missing-glyph character when Unicode fallback is disabled on a Text', async () => {
  const text = setupText({unicodeFontsURL: 'https://fonts.example.test'})
  text.font = '/local.ttf'
  text.text = '你A😀'
  text.unicodeFontsURL = false
  const error = await sync(text)

  expect(self.fetch).not.toHaveBeenCalled()
  expect(self.XMLHttpRequest.prototype.open.mock.calls).toEqual([['get', 'http://localhost/local.ttf', true]])
  expect(error).toBeUndefined()
  const {glyphAtlasIndices, caretPositions, blockBounds} = text.textRenderInfo
  expect(Array.from(glyphAtlasIndices)).toEqual([0, 1, 0])
  expect(caretPositions).toHaveLength(text.text.length * 4)
  expect(blockBounds[2]).toBeGreaterThan(0)
  text.dispose()
})

test('uses the configured default font for missing glyphs outside a style range', async () => {
  const text = setupText({defaultFontURL: '/primary.ttf', unicodeFontsURL: false})
  text.text = '你A'
  text.styleRanges = {1: {font: '/style.ttf'}}
  const error = await sync(text)

  expect(self.fetch).not.toHaveBeenCalled()
  expect(error).toBeUndefined()
  const {caretPositions} = text.textRenderInfo
  expect(caretPositions[1] - caretPositions[0]).toBeCloseTo(0.03)
  expect(caretPositions[5] - caretPositions[4]).toBeCloseTo(0.05)
  text.dispose()
})

test.each([
  [0, 0, [0, 0, 0, 0]],
  [2, 3, [-2, -3, -2, -3]]
])('returns anchored empty bounds without a local font at (%s, %s)', async (anchorX, anchorY, bounds) => {
  const text = setupText({unicodeFontsURL: false})
  text.text = 'A你😀'
  text.anchorX = anchorX
  text.anchorY = anchorY
  const error = await sync(text)

  expect(self.fetch).not.toHaveBeenCalled()
  expect(self.XMLHttpRequest.prototype.open).not.toHaveBeenCalled()
  expect(error).toBeUndefined()
  expect(text.textRenderInfo.glyphAtlasIndices).toHaveLength(0)
  expect(text.textRenderInfo.blockBounds).toEqual(bounds)
  expect(text.textRenderInfo.visibleBounds).toEqual(bounds)
  expect(Array.from(text.textRenderInfo.caretPositions)).toEqual(Array(text.text.length * 4).fill(0))
  text.dispose()
})

test('still requests the CDN by default', async () => {
  const text = setupText()
  text.text = '你'
  const error = await sync(text)

  expect(self.fetch).toHaveBeenCalledWith(expect.stringContaining('https://cdn.jsdelivr.net/'))
  expect(error.message).toBe('Offline')
  text.dispose()
})
