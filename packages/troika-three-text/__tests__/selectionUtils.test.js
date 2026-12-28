import {getCaretAtPoint} from '../src/selectionUtils.js'

describe('getCaretAtPoint', () => {
  // Two UTF-16 code units sharing a glyph, each allocated half its advance.
  const positions = [0, 5, 0, 10, 5, 10, 0, 10]

  it('chooses the nearer edge of a surrogate pair', () => {
    const info = {parameters: {text: '😀'}, caretPositions: new Float32Array(positions)}
    expect(getCaretAtPoint(info, 4, 5).charIndex).toBe(0)
    expect(getCaretAtPoint(info, 6, 5).charIndex).toBe(2)
  })

  it('keeps the caret between letters of a ligature', () => {
    const info = {parameters: {text: 'fi'}, caretPositions: new Float32Array(positions)}
    expect(getCaretAtPoint(info, 5, 5).charIndex).toBe(1)
  })

  it('uses typeset offsets after a CRLF line break', () => {
    const info = {
      parameters: {text: '\r\n😀'},
      caretPositions: new Float32Array([0, 0, 10, 20, ...positions])
    }
    expect(getCaretAtPoint(info, 6, 5).charIndex).toBe(3)
  })
})
