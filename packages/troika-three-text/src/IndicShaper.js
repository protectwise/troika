/**
 * OpenType shaping for the Indic scripts: Devanagari, Bengali, Gurmukhi, Gujarati, Oriya, Tamil, Telugu, Kannada
 * and Malayalam.
 *
 * These scripts are written in syllables. Glyphs are reordered within a syllable, consonants join into conjuncts, and
 * the font's features have to be applied in a fixed order, some of them only to certain parts of the syllable. See:
 * - https://github.com/n8willis/opentype-shaping-documents/blob/master/opentype-shaping-indic-general.md
 * - https://learn.microsoft.com/en-us/typography/script-development/devanagari
 *
 * Where those documents leave room, this follows the behavior of HarfBuzz, which is also what most browsers use.
 *
 * It reads the GSUB, GPOS and GDEF tables straight from the font file, because it needs lookup types, lookup flags and
 * the script list, which Typr does not expose. It is only used for runs of Indic text; everything else is unaffected.
 *
 * This is a self-contained factory function so it can be marshalled into a web worker.
 */

/**
 * @typedef {object} ShapedGlyph
 * @property {number} id - glyph id
 * @property {string} char - the character it was made from, the first one if there were several. Joiners do not count, so
 *           this is empty for a glyph that the font made from joiners only.
 * @property {number} charIndex - index of the first character of the syllable this glyph belongs to
 * @property {number} x - horizontal offset, in font units
 * @property {number} y - vertical offset, in font units
 * @property {number} advance - in font units
 */

/**
 * @returns {{INDIC_RUNS: RegExp, createShaper: function}}
 */
export default function indicShaperFactory() {
  // Syllabic category of each character from U+0900 to U+0D7F, run-length encoded. Generated from the Unicode
  // properties Indic_Syllabic_Category and Indic_Positional_Category.
  //   c consonant        q Ra                v independent vowel     w medial consonant    k consonant with stacker
  //   h virama           n nukta             g placeholder, digits   y avagraha            e logical repha
  //   s bindu, visarga   a cantillation      o Oriya candrabindu     x anything else
  // Dependent vowel signs also carry the position they are reordered to:
  //   l before the base  A after main  B before subjoined  S after subjoined  P after post-base
  //   T above, U below   for the Malayalam vertical and circular viramas and the Gurmukhi UDAAT
  //   G                  the same as P, for the Gurmukhi sign II, which can follow a bindu
  const CATEGORIES = 's4v17c27qc9S2nySlS13hlSxa2s2S3c8v2S2x2g10x2v6c8gs3xv8x2v2x2v2c20xc6qxcx3c4x2nyPlPS4x2l2x2P2hcx8Px4c2xcv2S2x2g10qcx10gxsx2s3xv6x4v2x2v2c20xc6qxc2xc2xc2x2nxPlGP2x4P2x2P2hx3Ux7c4xcx7g10s2c2xwx11s3xv9xv3xv2c20xc6qxc2xc5x2nyPlP5SxS2PxP2hx18v2P2x2g10x9can5xos2xv8x2v2x2v2c20xc6qxc2xc5x2nyPAPS4x2lAx2P2hx7nAPx4c2xcv2S2x2g10xcx16sx2v6x3v3xv3cx3c2xcxc2x3c2x3c3x3c2qc9x4P2SP2x3l3xP3hx9Px14g10x16s5v8xv3xv3c20xc6qc9x2nyB5S2xB3xB3hx7B2xc3x2cx2v2B2x2g10x16gs3xv8xv3xv3c20xc6qc3xc5x2nyB5S2xBS2xS2Bhx7S2x6c2xv2B2x2g10xk2sx12s4gv8xv3xv3c27qc10T2yP7xl3xP3hex5c3Px7v3P2x2g10x10c6'

  // Reordering positions within a syllable
  const RA_TO_BECOME_REPH = 1, PRE_M = 2, PRE_C = 3, BASE_C = 4, AFTER_MAIN = 5, ABOVE_C = 6, BEFORE_SUB = 7, BELOW_C = 8,
    AFTER_SUB = 9, BEFORE_POST = 10, POST_C = 11, AFTER_POST = 12, SMVD = 13, END = 14
  const SIGN_POSITIONS = {
    l: PRE_M, A: AFTER_MAIN, B: BEFORE_SUB, S: AFTER_SUB, P: AFTER_POST, G: AFTER_POST, T: ABOVE_C, U: BELOW_C,
    o: BEFORE_SUB, s: SMVD, a: SMVD, y: SMVD
  }

  // Feature masks. GLOBAL features apply to every glyph, the others only where the reordering step enables them.
  const GLOBAL = 1, RPHF = 2, PREF = 4, BLWF = 8, ABVF = 16, HALF = 32, PSTF = 64, INIT = 128

  // [new script tag, old script tag, reph position, blwf also applies before the base, reph needs an explicit ZWJ]
  const SCRIPTS = [
    ['dev2', 'deva', BEFORE_POST, true],
    ['bng2', 'beng', AFTER_SUB, true],
    ['gur2', 'guru', BEFORE_SUB, true],
    ['gjr2', 'gujr', BEFORE_POST, true],
    ['ory2', 'orya', AFTER_MAIN, true],
    ['tml2', 'taml', AFTER_POST, true],
    ['tel2', 'telu', AFTER_POST, false, true],
    ['knd2', 'knda', AFTER_POST, false],
    ['mlm2', 'mlym', AFTER_MAIN, true]
  ]
  const DEVANAGARI = 0, TAMIL = 5, KANNADA = 7, MALAYALAM = 8

  // These are applied one after the other, each to the whole text
  const BASIC_FEATURES = [
    ['nukt', GLOBAL], ['akhn', GLOBAL], ['rphf', RPHF], ['rkrf', GLOBAL], ['pref', PREF], ['blwf', BLWF],
    ['abvf', ABVF], ['half', HALF], ['pstf', PSTF], ['vatu', GLOBAL], ['cjct', GLOBAL]
  ]
  // These are applied together, in the order of their lookups
  const PRESENTATION_FEATURES = [
    ['init', INIT], ['pres', GLOBAL], ['abvs', GLOBAL], ['blws', GLOBAL], ['psts', GLOBAL], ['haln', GLOBAL]
  ]
  const COMMON_FEATURES = [['rlig', GLOBAL], ['calt', GLOBAL], ['clig', GLOBAL], ['rclt', GLOBAL]]
  // Some fonts also position glyphs in the features which are meant for substitutions
  const POSITIONING_FEATURES = [
    'abvm', 'blwm', 'mark', 'mkmk', 'curs', 'dist', 'kern', 'pres', 'abvs', 'blws', 'psts', 'haln', 'rlig', 'calt', 'clig', 'rclt'
  ].map(tag => [tag, GLOBAL])
  // A zero width joiner between two glyphs does not matter to these
  const POSITIONING_ACROSS_ZWJ = ['required', 'abvm', 'blwm', 'curs', 'dist', 'kern', 'rlig', 'calt', 'clig', 'rclt']

  // Vowels followed by a sign that makes them look like a different vowel. Unicode does not allow these, and browsers
  // show the sign on a dotted circle.
  const INVALID_VOWELS = /\u0905[\u093A\u093B\u093E\u0945\u0946\u0949-\u094C\u094F\u0956\u0957]|\u0906[\u093A\u0945-\u0948]|\u0909\u0941|\u090F[\u0945-\u0947]|\u0985\u09BE|\u098B\u09C3|\u098C\u09E2|\u0A05[\u0A3E\u0A48\u0A4C]|\u0A72[\u0A3F\u0A40\u0A47]|\u0A73[\u0A41\u0A42\u0A4B]|\u0A85[\u0ABE\u0AC5\u0AC7-\u0AC9\u0ACB\u0ACC]|\u0AC5\u0ABE|\u0B05\u0B3E|[\u0B0F\u0B13]\u0B57|\u0B85\u0BC2|\u0C12[\u0C4C\u0C55]|[\u0C3F\u0C46\u0C4A]\u0C55|[\u0C89\u0C8B]\u0CBE|\u0C92\u0CCC|[\u0D07\u0D09]\u0D57|\u0D0E\u0D46|\u0D12[\u0D3E\u0D57]/

  const ZWNJ = 0x200C, ZWJ = 0x200D, DOTTED_CIRCLE = 0x25CC
  // Characters outside of the Indic blocks that can carry a sign in place of a letter
  const PLACEHOLDER = /[-0-9\u00A0\u00D7\u2010-\u2015\u2022\u25CC\u25FB-\u25FE]/
  // eslint-disable-next-line no-misleading-character-class
  const INDIC_TEXT = /[\u0900-\u0D7F][\u0900-\u0D7F\u200C\u200D\u25CC\u0020-\u0040\u005B-\u0060\u007B-\u007E\u00A0\u2010-\u2027]*/
  // eslint-disable-next-line no-misleading-character-class
  const INDIC_RUNS = new RegExp(`(?:${PLACEHOLDER.source}[\u200C\u200D]*)?${INDIC_TEXT.source}`, 'g')

  // Syllable grammar, in terms of the category letters plus z: ZWNJ, j: ZWJ, d: dotted circle
  const syllableTypes = (() => {
    const consonant = '[cq]j?(?:nn?)?'
    const halant = '[zj]?h(?:jn?)?'
    const sign = '[zj]*(?:[lABSPTU]|[so]?G)n?h?'
    const tail = `(?:(?:${halant})${consonant})*w?(?:hz|${halant}|(?:${sign})*)(?:[zj]?[so][so]?z?)?a*`
    const reph = '(?:qh|e)?'
    return [
      `[ek]?${consonant}${tail}`,
      `${reph}v(?:nn?)?(?:${tail})`,
      `${reph}v(?:nn?)?j`,
      `(?:[ek]?g|${reph}d)(?:nn?)?${tail}`,
      'yn?(?:[zj]?[so][so]?z?)?a*',
      `${reph}(?:nn?)?${tail}`
    ].map(source => new RegExp(source, 'y'))
  })()
  const SYMBOL_SYLLABLE = 4, BROKEN_SYLLABLE = 5

  let categories

  function getCategory(code) {
    if (!categories) {
      categories = ''
      CATEGORIES.replace(/(\D)(\d*)/g, (_, letter, count) => {
        categories += letter.repeat(+count || 1)
      })
    }
    return code === ZWNJ ? 'z' : code === ZWJ ? 'j' : code === DOTTED_CIRCLE ? 'd' :
      categories[code - 0x900] || (PLACEHOLDER.test(String.fromCharCode(code)) ? 'g' : 'x')
  }

  // Canonical combining classes, except that the Telugu length marks go before a virama as in HarfBuzz
  function combiningClass(code) {
    return code === 0xC55 ? 4 : code === 0xC56 ? 5 : code === 0xD3B || code === 0xD3C ? 9 : code === 0x952 ? 220 :
      code === 0x951 || code === 0x953 || code === 0x954 || code === 0x9FE ? 230 :
      code < 0x900 || code > 0xD7F ? 0 : (code & 0x7F) === 0x3C ? 7 : (code & 0x7F) === 0x4D ? 9 : 0
  }

  const isOneOf = (glyph, letters) => !glyph.ligated && letters.indexOf(glyph.category) > -1
  const isConsonant = glyph => isOneOf(glyph, 'cqwkvgd')
  const isHalant = glyph => isOneOf(glyph, 'h')
  const isJoiner = glyph => isOneOf(glyph, 'zj')
  const isVowelSign = glyph => isOneOf(glyph, 'lABSPGTU')

  let wordCharacter
  const isWordCharacter = code =>
    (wordCharacter || (wordCharacter = new RegExp('[\\p{L}\\p{M}\\p{Cf}]', 'u'))).test(String.fromCharCode(code))

  function move(glyphs, from, to) {
    glyphs.splice(to, 0, glyphs.splice(from, 1)[0])
  }

  /**
   * Reader for the OpenType layout tables, and an implementation of their lookups that works on a list of glyphs.
   */
  function createLayoutEngine(buffer) {
    const view = new DataView(buffer)
    const u16 = offset => view.getUint16(offset)
    const s16 = offset => view.getInt16(offset)
    const u32 = offset => view.getUint32(offset)
    const readTag = offset => String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3))

    const tables = {}
    const fontStart = readTag(0) === 'ttcf' ? u32(12) : 0
    for (let i = 0, count = u16(fontStart + 4); i < count; i++) {
      const record = fontStart + 12 + i * 16
      tables[readTag(record)] = u32(record + 8)
    }
    const {GSUB, GPOS, GDEF} = tables
    const glyphClasses = GDEF && u16(GDEF + 4) ? GDEF + u16(GDEF + 4) : 0
    const markAttachClasses = GDEF && u16(GDEF + 10) ? GDEF + u16(GDEF + 10) : 0
    const markGlyphSets = GDEF && u32(GDEF) >= 0x10002 && u16(GDEF + 12) ? GDEF + u16(GDEF + 12) : 0
    const isUnicodeMark = new RegExp('\\p{Mn}', 'u')

    const BASE = 1, LIGATURE = 2, MARK = 3
    let ligatureCount = 0

    function coverageIndex(table, id) {
      const isRanges = u16(table) === 2
      let low = 0, high = u16(table + 2) - 1
      while (low <= high) {
        const mid = (low + high) >> 1
        const entry = table + 4 + mid * (isRanges ? 6 : 2)
        if (id < u16(entry)) high = mid - 1
        else if (id > u16(isRanges ? entry + 2 : entry)) low = mid + 1
        else return isRanges ? u16(entry + 4) + id - u16(entry) : mid
      }
      return -1
    }

    function classOf(table, id) {
      if (u16(table) === 1) {
        const index = id - u16(table + 2)
        return index >= 0 && index < u16(table + 4) ? u16(table + 6 + index * 2) : 0
      }
      let low = 0, high = u16(table + 2) - 1
      while (low <= high) {
        const mid = (low + high) >> 1
        const entry = table + 4 + mid * 6
        if (id < u16(entry)) high = mid - 1
        else if (id > u16(entry + 2)) low = mid + 1
        else return u16(entry + 4)
      }
      return 0
    }

    const glyphClass = glyph => glyphClasses ? classOf(glyphClasses, glyph.id) : glyph.glyphClass
    const guessGlyphClass = code => isUnicodeMark.test(String.fromCodePoint(code)) ? MARK : BASE

    // Find the features of a script, as {tag: [lookup index, ...]}
    function getScript(table, tags) {
      if (!table) return null
      const scriptList = table + u16(table + 4)
      for (let t = 0; t < tags.length; t++) {
        for (let i = 0, count = u16(scriptList); i < count; i++) {
          const record = scriptList + 2 + i * 6
          if (readTag(record) === tags[t]) {
            const script = scriptList + u16(record + 4)
            const features = {}
            if (u16(script)) {
              const language = script + u16(script)
              const featureList = table + u16(table + 6)
              const addFeature = (index, tag) => {
                const feature = featureList + 2 + index * 6
                const lookups = featureList + u16(feature + 4)
                const indices = features[tag || readTag(feature)] = []
                for (let j = 0, len = u16(lookups + 2); j < len; j++) {
                  indices.push(u16(lookups + 4 + j * 2))
                }
              }
              for (let j = 0, len = u16(language + 4); j < len; j++) {
                addFeature(u16(language + 6 + j * 2))
              }
              if (u16(language + 2) !== 0xFFFF) {
                addFeature(u16(language + 2), 'required')
              }
            }
            return {tag: tags[t], features}
          }
        }
      }
      return null
    }

    const lookupCache = {}
    function getLookup(table, index) {
      const key = table + ':' + index
      if (!lookupCache[key]) {
        const lookupList = table + u16(table + 8)
        const lookup = lookupList + u16(lookupList + 2 + index * 2)
        const extensionType = table === GSUB ? 7 : 9
        const count = u16(lookup + 4)
        const flag = u16(lookup + 2)
        const subtables = []
        let type = u16(lookup)
        for (let i = 0; i < count; i++) {
          let subtable = lookup + u16(lookup + 6 + i * 2)
          if (u16(lookup) === extensionType) {
            type = u16(subtable + 2)
            subtable += u32(subtable + 4)
          }
          subtables.push(subtable)
        }
        lookupCache[key] = {type, flag, markSet: flag & 0x10 ? u16(lookup + 6 + count * 2) : -1, subtables}
      }
      return lookupCache[key]
    }

    // Does the lookup's flag tell it to ignore this glyph?
    function isIgnored(glyph, flag, markSet) {
      const cls = glyphClass(glyph)
      if (cls === MARK && !(flag & 8)) {
        if (flag & 0x10) {
          return !markGlyphSets || coverageIndex(markGlyphSets + u32(markGlyphSets + 4 + markSet * 4), glyph.id) < 0
        }
        return flag >> 8 ? !markAttachClasses || classOf(markAttachClasses, glyph.id) !== flag >> 8 : false
      }
      return !!(cls && flag & 1 << cls)
    }

    /**
     * Apply a set of lookups to all glyphs, one lookup at a time.
     * @param {number} table - offset of GSUB or GPOS
     * @param {object[]} glyphs - modified in place
     * @param {object[]} lookups - [{index, mask, perSyllable, autoJoiners}, ...]
     */
    function applyLookups(table, glyphs, lookups) {
      const isGPOS = table === GPOS
      let mask, perSyllable, autoJoiners

      // Adding or removing a glyph moves all glyphs after it, which is slow in a long text. So this sets the glyphs aside
      // that no lookup has asked for yet, in reverse. hasGlyph has to be called before reading one of those.
      let unread = []
      const countGlyphs = () => glyphs.length + unread.length
      const hasGlyph = index => {
        while (index >= glyphs.length && unread.length) glyphs.push(unread.pop())
        return index < glyphs.length
      }
      const spliceGlyphs = (index, count, ...added) => {
        if (!unread.length) unread = glyphs.splice(index + count).reverse()
        glyphs.splice(index, count, ...added)
      }

      // Find the next glyph in a direction that the lookup does not ignore, and return its index if it matches. Joiners
      // that may be skipped only count if they are asked for explicitly.
      function findMatch(from, step, lookup, isContext, syllable, matches) {
        for (let i = from + step; i >= 0 && hasGlyph(i); i += step) {
          const glyph = glyphs[i]
          if (isIgnored(glyph, lookup.flag, lookup.markSet)) continue
          const canSkip = !glyph.substituted && (
            glyph.category === 'z' ? isGPOS || (isContext && autoJoiners) :
            glyph.category === 'j' ? isContext || autoJoiners : false
          )
          if ((isContext || glyph.mask & mask) && (!syllable || syllable === glyph.syllable) && (matches ? matches(glyph) : !canSkip)) {
            return i
          }
          if (!canSkip) return -1
        }
        return -1
      }

      // Match a sequence of glyphs following or preceding an index. Returns their indices or null.
      function matchSequence(from, step, count, lookup, isContext, syllable, matches) {
        const indices = []
        for (let i = 0; i < count; i++) {
          from = findMatch(from, step, lookup, isContext, syllable, glyph => matches(glyph, i))
          if (from < 0) return null
          indices.push(from)
        }
        return indices
      }

      function replaceGlyph(glyph, id) {
        glyph.id = id
        glyph.substituted = true
      }

      function applyNested(indices, count, records) {
        let end = indices[indices.length - 1] + 1
        for (let i = 0; i < count; i++) {
          const sequenceIndex = u16(records + i * 4)
          if (sequenceIndex >= indices.length || !hasGlyph(indices[sequenceIndex])) continue
          const oldCount = countGlyphs()
          applyLookupAt(getLookup(table, u16(records + i * 4 + 2)), indices[sequenceIndex])
          let delta = countGlyphs() - oldCount
          if (delta) {
            end = Math.max(end + delta, indices[sequenceIndex])
            // Glyphs were added after this one, or removed: update the following indices
            const next = sequenceIndex + 1
            if (delta > 0) {
              const added = []
              for (let j = 1; j <= delta; j++) added.push(indices[sequenceIndex] + j)
              for (let j = next; j < indices.length; j++) indices[j] += delta
              indices.splice(next, 0, ...added)
            } else {
              indices.splice(next, Math.min(-delta, indices.length - next))
              for (let j = next; j < indices.length; j++) indices[j] += delta
            }
          }
        }
        return end
      }

      // Contextual lookups, which are the same in GSUB and GPOS
      function applyContext(lookup, subtable, index, isChained) {
        const glyph = glyphs[index]
        const syllable = perSyllable && glyph.syllable
        const format = u16(subtable)
        // Most glyphs are not covered, so check that before anything else
        const coverage = format < 3 ? subtable + 2 : subtable + (isChained ? 6 + u16(subtable + 2) * 2 : 6)
        const covered = format > 3 ? -1 : coverageIndex(subtable + u16(coverage), glyph.id)
        if (covered < 0) return -1

        const tryRule = (rule, matchers) => {
          let offset = rule
          const readList = isInput => {
            const count = u16(offset) - (isInput ? 1 : 0)
            const list = offset + 2
            offset = list + count * 2
            return [count, list]
          }
          let backtrack, input, lookahead, recordCount
          if (isChained) {
            backtrack = readList()
            input = readList(true)
            lookahead = readList()
            recordCount = u16(offset)
            offset += 2
          } else {
            input = [u16(offset) - 1, offset + 4]
            recordCount = u16(offset + 2)
            offset += 4 + input[0] * 2
          }
          const match = (list, from, step, isContext, syl, matcher) =>
            matchSequence(from, step, list[0], lookup, isContext, syl, (g, i) => matcher(g, u16(list[1] + i * 2)))
          const matched = match(input, index, 1, false, syllable, matchers[1])
          if (!matched) return -1
          const indices = [index].concat(matched)
          if (isChained && (
            !match(backtrack, index, -1, true, syllable, matchers[0]) ||
            !match(lookahead, indices[indices.length - 1], 1, true, indices.length === 1 && syllable, matchers[2])
          )) return -1
          return applyNested(indices, recordCount, offset)
        }

        const tryRuleSet = (ruleSetIndex, firstOffset, matchers) => {
          if (ruleSetIndex >= u16(subtable + firstOffset) || !u16(subtable + firstOffset + 2 + ruleSetIndex * 2)) return -1
          const ruleSet = subtable + u16(subtable + firstOffset + 2 + ruleSetIndex * 2)
          for (let i = 0, count = u16(ruleSet); i < count; i++) {
            const end = tryRule(ruleSet + u16(ruleSet + 2 + i * 2), matchers)
            if (end > -1) return end
          }
          return -1
        }

        if (format === 1) {
          const byId = (g, id) => g.id === id
          return tryRuleSet(covered, 4, [byId, byId, byId])
        }
        if (format === 2) {
          const byClass = [0, 1, 2].map(i => {
            const offset = u16(subtable + 4 + (isChained ? i * 2 : 0))
            return (g, cls) => (offset ? classOf(subtable + offset, g.id) : 0) === cls
          })
          const inputClasses = subtable + u16(subtable + (isChained ? 6 : 4))
          return tryRuleSet(classOf(inputClasses, glyph.id), isChained ? 10 : 6, byClass)
        }
        if (format === 3) {
          const byCoverage = (g, offset) => coverageIndex(subtable + offset, g.id) > -1
          let offset = subtable + 2
          if (isChained) {
            const backtrackCount = u16(offset)
            const backtrackList = offset + 2
            offset = backtrackList + backtrackCount * 2
            const inputCount = u16(offset)
            const inputList = offset + 2
            offset = inputList + inputCount * 2
            const lookaheadCount = u16(offset)
            const lookaheadList = offset + 2
            offset = lookaheadList + lookaheadCount * 2
            const matched = matchSequence(index, 1, inputCount - 1, lookup, false, syllable, (g, i) => byCoverage(g, u16(inputList + 2 + i * 2)))
            if (!matched) return -1
            const indices = [index].concat(matched)
            if (
              !matchSequence(index, -1, backtrackCount, lookup, true, syllable, (g, i) => byCoverage(g, u16(backtrackList + i * 2))) ||
              !matchSequence(indices[indices.length - 1], 1, lookaheadCount, lookup, true, indices.length === 1 && syllable, (g, i) => byCoverage(g, u16(lookaheadList + i * 2)))
            ) return -1
            return applyNested(indices, u16(offset), offset + 2)
          }
          const count = u16(offset)
          const list = offset + 4
          const matched = matchSequence(index, 1, count - 1, lookup, false, syllable, (g, i) => byCoverage(g, u16(list + 2 + i * 2)))
          return matched ? applyNested([index].concat(matched), u16(offset + 2), list + count * 2) : -1
        }
        return -1
      }

      function ligate(index, matched, id) {
        const glyph = glyphs[index]
        const parts = [glyph].concat(matched.map(i => glyphs[i]))
        const marks = parts.filter(part => glyphClass(part) === MARK).length
        // marks that combine with their base, or with each other, do not make a ligature with several components
        const isMark = marks === parts.length
        const isLigature = !isMark && !(glyphClass(glyph) === BASE && marks === parts.length - 1)
        const ligatureId = isLigature ? ++ligatureCount : 0
        const componentsOf = part => isLigature && part.ligatureId && !part.component && part.components || 1

        // Remember which component the marks in between belong to
        let lastId = glyph.ligatureId, lastCount = componentsOf(glyph), total = lastCount
        const updateMark = mark => {
          mark.component = total - lastCount + Math.min(mark.component || lastCount, lastCount)
          mark.ligatureId = ligatureId
        }
        for (let i = 0; i < matched.length; i++) {
          if (isLigature) {
            for (let j = (i ? matched[i - 1] : index) + 1; j < matched[i]; j++) updateMark(glyphs[j])
          }
          const part = glyphs[matched[i]]
          lastId = part.ligatureId
          lastCount = componentsOf(part)
          total += lastCount
        }
        if (isLigature && lastId) {
          for (let j = matched[matched.length - 1] + 1; hasGlyph(j) && glyphs[j].ligatureId === lastId && glyphs[j].component; j++) {
            updateMark(glyphs[j])
          }
        }

        replaceGlyph(glyph, id)
        glyph.char = parts.map(part => part.char).join('').charAt(0)
        glyph.ligated = true
        glyph.multiplied = false
        if (isLigature) {
          glyph.glyphClass = LIGATURE
          glyph.ligatureId = ligatureId
          glyph.component = 0
          glyph.components = total
        }
        for (let i = matched.length; i--;) spliceGlyphs(matched[i], 1)
        return (matched.length ? matched[matched.length - 1] - matched.length : index) + 1
      }

      function applySubstitution(type, lookup, subtable, index) {
        const glyph = glyphs[index]
        const format = u16(subtable)
        if (type === 5 || type === 6) {
          return applyContext(lookup, subtable, index, type === 6)
        }
        const covered = coverageIndex(subtable + u16(subtable + 2), glyph.id)
        if (covered < 0) return -1
        if (type === 1) {
          if (format === 2 && covered >= u16(subtable + 4)) return -1
          replaceGlyph(glyph, format === 1 ? (glyph.id + s16(subtable + 4)) & 0xFFFF : u16(subtable + 6 + covered * 2))
          return index + 1
        }
        const set = subtable + u16(subtable + 6 + covered * 2)
        const count = u16(set)
        if (type === 2) {
          if (count === 1) {
            replaceGlyph(glyph, u16(set + 2))
          } else {
            const parts = []
            for (let i = 0; i < count; i++) {
              const part = Object.assign({}, glyph)
              replaceGlyph(part, u16(set + 2 + i * 2))
              part.multiplied = true
              if (!glyph.ligatureId) part.component = i
              parts.push(part)
            }
            spliceGlyphs(index, 1, ...parts)
          }
          return index + count
        }
        if (type === 3) {
          if (!count) return -1
          replaceGlyph(glyph, u16(set + 2))
          return index + 1
        }
        if (type === 4) {
          for (let i = 0; i < count; i++) {
            const ligature = set + u16(set + 2 + i * 2)
            const matched = matchSequence(index, 1, u16(ligature + 2) - 1, lookup, false, perSyllable && glyph.syllable, (g, j) => g.id === u16(ligature + 4 + j * 2))
            if (matched) return ligate(index, matched, u16(ligature))
          }
        }
        return -1
      }

      function addValue(glyph, record, format) {
        if (format & 1) { glyph.x += s16(record); record += 2 }
        if (format & 2) { glyph.y += s16(record); record += 2 }
        if (format & 4) { glyph.advance += s16(record) }
      }
      const valueSize = format => {
        let size = 0
        for (; format; format >>= 1) size += (format & 1) * 2
        return size
      }

      function attachMark(mark, markIndex, target, markArray, markCovered, anchors, row, classCount) {
        const markRecord = markArray + 2 + markCovered * 4
        const anchorOffset = u16(anchors + 2 + (row * classCount + u16(markRecord)) * 2)
        if (!anchorOffset) return -1
        const markAnchor = markArray + u16(markRecord + 2)
        const targetAnchor = anchors + anchorOffset
        mark.x = s16(targetAnchor + 2) - s16(markAnchor + 2)
        // The mark does not follow if a later lookup raises or lowers the target, which is what browsers do as well
        mark.y = s16(targetAnchor + 4) - s16(markAnchor + 4) + target.y
        mark.attachedTo = target
        mark.isCursive = false
        return markIndex + 1
      }

      function applyPositioning(type, lookup, subtable, index) {
        const glyph = glyphs[index]
        const format = u16(subtable)
        if (type === 7 || type === 8) {
          return applyContext(lookup, subtable, index, type === 8)
        }
        const covered = coverageIndex(subtable + u16(subtable + 2), glyph.id)
        if (covered < 0) return -1
        if (type === 1) {
          const valueFormat = u16(subtable + 4)
          addValue(glyph, format === 1 ? subtable + 6 : subtable + 8 + covered * valueSize(valueFormat), valueFormat)
          return index + 1
        }
        if (type === 2) {
          const next = findMatch(index, 1, lookup, false, 0)
          if (next < 0) return -1
          const format1 = u16(subtable + 4), format2 = u16(subtable + 6)
          const size1 = valueSize(format1), size2 = valueSize(format2)
          let record = -1
          if (format === 1) {
            const pairSet = subtable + u16(subtable + 10 + covered * 2)
            const size = 2 + size1 + size2
            for (let i = 0, count = u16(pairSet); i < count; i++) {
              if (u16(pairSet + 2 + i * size) === glyphs[next].id) {
                record = pairSet + 4 + i * size
                break
              }
            }
          } else {
            const class1 = classOf(subtable + u16(subtable + 8), glyph.id)
            const class2 = classOf(subtable + u16(subtable + 10), glyphs[next].id)
            if (class1 < u16(subtable + 12) && class2 < u16(subtable + 14)) {
              record = subtable + 16 + (class1 * u16(subtable + 14) + class2) * (size1 + size2)
            }
          }
          if (record < 0) return -1
          addValue(glyph, record, format1)
          addValue(glyphs[next], record + size1, format2)
          return next + (format2 ? 1 : 0)
        }
        if (type === 3) {
          const entry = u16(subtable + 6 + covered * 4)
          const prev = entry ? findMatch(index, -1, lookup, false, 0) : -1
          if (prev < 0) return -1
          const previous = glyphs[prev]
          const prevCovered = coverageIndex(subtable + u16(subtable + 2), previous.id)
          const exit = prevCovered < 0 ? 0 : u16(subtable + 8 + prevCovered * 4)
          if (!exit) return -1
          previous.advance = s16(subtable + exit + 2) + previous.x
          const shift = s16(subtable + entry + 2) + glyph.x
          glyph.advance -= shift
          glyph.x -= shift
          const rise = s16(subtable + exit + 4) - s16(subtable + entry + 4)
          const child = lookup.flag & 1 ? previous : glyph
          child.y = lookup.flag & 1 ? -rise : rise
          child.attachedTo = lookup.flag & 1 ? glyph : previous
          child.isCursive = true
          return index + 1
        }
        // Marks: 4 to a base, 5 to a ligature, 6 to another mark
        const classCount = u16(subtable + 6)
        const markArray = subtable + u16(subtable + 8)
        const targetArray = subtable + u16(subtable + 10)
        const targetCoverage = subtable + u16(subtable + 4)
        if (type === 6) {
          const prev = findMatch(index, -1, {flag: lookup.flag & ~14, markSet: lookup.markSet}, false, 0)
          if (prev < 0 || glyphClass(glyphs[prev]) !== MARK) return -1
          const id1 = glyph.ligatureId || 0, id2 = glyphs[prev].ligatureId || 0
          const comp1 = glyph.component || 0, comp2 = glyphs[prev].component || 0
          if (id1 === id2 ? id1 && comp1 !== comp2 : !(id1 && !comp1) && !(id2 && !comp2)) return -1
          const row = coverageIndex(targetCoverage, glyphs[prev].id)
          return row < 0 ? -1 : attachMark(glyph, index, glyphs[prev], markArray, covered, targetArray, row, classCount)
        }
        if (type === 4 || type === 5) {
          let prev = index
          do {
            prev = findMatch(prev, -1, {flag: 8, markSet: -1}, false, 0)
            // a glyph that was split into several: attach to the first
          } while (type === 4 && prev > 0 && glyphs[prev].multiplied && glyphs[prev].component &&
            glyphs[prev - 1].multiplied && glyphs[prev - 1].component === glyphs[prev].component - 1)
          const row = prev < 0 ? -1 : coverageIndex(targetCoverage, glyphs[prev].id)
          if (row < 0) return -1
          if (type === 4) {
            return attachMark(glyph, index, glyphs[prev], markArray, covered, targetArray, row, classCount)
          }
          const ligature = targetArray + u16(targetArray + 2 + row * 2)
          const componentCount = u16(ligature)
          const component = glyph.ligatureId && glyph.ligatureId === glyphs[prev].ligatureId && glyph.component ?
            Math.min(glyph.component, componentCount) : componentCount
          return attachMark(glyph, index, glyphs[prev], markArray, covered, ligature, component - 1, classCount)
        }
        return -1
      }

      // Returns the index to continue from, or -1 if the lookup did not apply
      function applyLookupAt(lookup, index) {
        if (isIgnored(glyphs[index], lookup.flag, lookup.markSet)) return -1
        const apply = isGPOS ? applyPositioning : applySubstitution
        for (let i = 0; i < lookup.subtables.length; i++) {
          const end = apply(lookup.type, lookup, lookup.subtables[i], index)
          if (end > -1) return end
        }
        return -1
      }

      // Reverse chaining substitution runs from the end of the text
      function applyReverse(lookup) {
        for (let index = glyphs.length; index--;) {
          const glyph = glyphs[index]
          if (!(glyph.mask & mask) || isIgnored(glyph, lookup.flag, lookup.markSet)) continue
          for (let i = 0; i < lookup.subtables.length; i++) {
            const subtable = lookup.subtables[i]
            const covered = coverageIndex(subtable + u16(subtable + 2), glyph.id)
            if (covered < 0) continue
            const backtrackCount = u16(subtable + 4)
            const lookahead = subtable + 6 + backtrackCount * 2
            const matchCoverages = (list, count, step) => matchSequence(index, step, count, lookup, true, 0, (g, j) => coverageIndex(subtable + u16(list + j * 2), g.id) > -1)
            if (matchCoverages(subtable + 6, backtrackCount, -1) && matchCoverages(lookahead + 2, u16(lookahead), 1)) {
              replaceGlyph(glyph, u16(lookahead + 4 + (u16(lookahead) + covered) * 2))
              break
            }
          }
        }
      }

      lookups.forEach(item => {
        mask = item.mask
        perSyllable = item.perSyllable
        autoJoiners = item.autoJoiners
        const lookup = getLookup(table, item.index)
        if (!isGPOS && lookup.type === 8) {
          applyReverse(lookup)
          return
        }
        for (let index = 0; hasGlyph(index);) {
          const end = glyphs[index].mask & mask ? applyLookupAt(lookup, index) : -1
          index = end > -1 ? end : index + 1
        }
      })
    }

    // Would any of these lookups substitute exactly this sequence of glyph ids?
    function wouldSubstitute(lookupIndices, ids, withoutContext) {
      return !!lookupIndices && lookupIndices.some(index => {
        const {type, subtables} = getLookup(GSUB, index)
        return subtables.some(subtable => {
          const format = u16(subtable)
          const rest = ids.slice(1)
          if ((type === 5 || type === 6) && format === 3) {
            let offset = subtable + 2
            let hasContext = false
            if (type === 6) {
              hasContext = u16(offset) > 0
              offset += 2 + u16(offset) * 2
            }
            const count = u16(offset)
            const list = offset + (type === 6 ? 2 : 4)
            if (type === 6 && u16(list + count * 2)) hasContext = true
            return count === ids.length && !(hasContext && withoutContext) &&
              ids.every((id, i) => coverageIndex(subtable + u16(list + i * 2), id) > -1)
          }
          const covered = coverageIndex(subtable + u16(subtable + 2), ids[0])
          if (covered < 0) return false
          if (type < 4) return ids.length === 1
          if (type === 4) {
            const set = subtable + u16(subtable + 6 + covered * 2)
            for (let i = 0, count = u16(set); i < count; i++) {
              const ligature = set + u16(set + 2 + i * 2)
              if (u16(ligature + 2) === ids.length && rest.every((id, j) => u16(ligature + 4 + j * 2) === id)) return true
            }
            return false
          }
          if (type === 5 || type === 6) {
            const isChained = type === 6
            const byClass = format === 2
            const classes = subtable + u16(subtable + (byClass && isChained ? 6 : 4))
            const setIndex = byClass ? classOf(classes, ids[0]) : covered
            const setList = subtable + (byClass ? (isChained ? 10 : 6) : 4)
            if (setIndex >= u16(setList) || !u16(setList + 2 + setIndex * 2)) return false
            const set = subtable + u16(setList + 2 + setIndex * 2)
            for (let i = 0, count = u16(set); i < count; i++) {
              let offset = set + u16(set + 2 + i * 2)
              let hasContext = false
              if (isChained) {
                hasContext = u16(offset) > 0
                offset += 2 + u16(offset) * 2
              }
              const inputCount = u16(offset)
              const input = offset + (isChained ? 2 : 4)
              if (isChained && u16(input + (inputCount - 1) * 2)) hasContext = true
              if (
                inputCount === ids.length && !(hasContext && withoutContext) &&
                rest.every((id, j) => u16(input + j * 2) === (byClass ? classOf(classes, id) : id))
              ) return true
            }
          }
          return false
        })
      })
    }

    return {GSUB, GPOS, getScript, applyLookups, wouldSubstitute, guessGlyphClass}
  }

  /**
   * Collect the lookups of several features in the order they have to be applied. A lookup that is shared by several
   * features is applied once.
   */
  function collectLookups(features, featureMasks, perSyllable, autoJoiners) {
    const byIndex = {}
    featureMasks.forEach(([tag, mask]) => {
      (features[tag] || []).forEach(index => {
        const isAuto = autoJoiners === true || !!autoJoiners && autoJoiners.indexOf(tag) > -1
        const isPerSyllable = perSyllable && !(Array.isArray(autoJoiners) && isAuto)
        const item = byIndex[index]
        if (item) {
          item.mask |= mask
          item.autoJoiners = item.autoJoiners && isAuto
          item.perSyllable = item.perSyllable && isPerSyllable
        } else {
          byIndex[index] = {index, mask, perSyllable: isPerSyllable, autoJoiners: isAuto}
        }
      })
    })
    return Object.keys(byIndex).map(index => byIndex[index]).sort((a, b) => a.index - b.index)
  }

  /**
   * @param {ArrayBuffer} buffer - the font file, not compressed
   * @param {(code:number) => number} getGlyphId - returns 0 for a character that the font does not have
   * @param {(glyphId:number) => number} getAdvance
   * @returns {(text:string) => {start:number, end:number, glyphs:ShapedGlyph[]}[]} shapes text that matches INDIC_RUNS.
   *          It returns the parts of the text whose script has OpenType features in the font. The others are left out, so
   *          that the caller can fall back to its generic shaping.
   */
  function createShaper(buffer, getGlyphId, getAdvance) {
    const engine = createLayoutEngine(buffer)
    const plans = {}

    function getPlan(scriptIndex) {
      if (!(scriptIndex in plans)) {
        const [newTag, oldTag, rephPosition, isBlwfPreBase, isRephExplicit] = SCRIPTS[scriptIndex]
        const script = engine.getScript(engine.GSUB, [newTag, oldTag])
        let plan = null
        if (script) {
          const {features} = script
          const positioning = engine.getScript(engine.GPOS, [newTag, oldTag, 'DFLT', 'dflt', 'latn'])
          const virama = getGlyphId(0x94D + scriptIndex * 0x80)
          const isOldSpec = script.tag === oldTag
          const positions = {}
          // New-spec fonts must not depend on context here. Malayalam fonts do it anyway.
          const wouldSubstitute = (tag, ids) =>
            engine.wouldSubstitute(features[tag], ids, !isOldSpec && scriptIndex !== MALAYALAM)
          plan = {
            scriptIndex, isOldSpec, rephPosition, isBlwfPreBase, isRephExplicit, virama, features, wouldSubstitute,
            // Whether a consonant has a below-base or post-base form depends on the font
            getConsonantPosition(id) {
              if (!(id in positions)) {
                // the order is virama, consonant in the new spec and the reverse in the old one, but some fonts mix them
                const has = tag => wouldSubstitute(tag, [virama, id]) || wouldSubstitute(tag, [id, virama])
                positions[id] = !virama ? BASE_C : has('blwf') || has('vatu') ? BELOW_C : has('pstf') || has('pref') ? POST_C : BASE_C
              }
              return positions[id]
            },
            initialLookups: collectLookups(features, [['required', GLOBAL], ['locl', GLOBAL], ['ccmp', GLOBAL]], true, true),
            basicLookups: BASIC_FEATURES.map(feature => collectLookups(features, [feature], true, false)),
            finalLookups: collectLookups(features, PRESENTATION_FEATURES.concat(COMMON_FEATURES), true, COMMON_FEATURES.map(f => f[0])),
            positioningLookups: positioning ?
              collectLookups(positioning.features, POSITIONING_FEATURES.concat([['required', GLOBAL]]), false, POSITIONING_ACROSS_ZWJ) : []
          }
        }
        plans[scriptIndex] = plan
      }
      return plans[scriptIndex]
    }

    /**
     * Map characters to glyphs, one to one except for vowel signs in several parts, e.g. Kannada ೋ is ೆ + ೂ + ೕ.
     */
    function createGlyphs(text, scriptIndex) {
      const glyphs = []
      const add = (code, charIndex) => {
        const category = getCategory(code)
        glyphs.push({
          id: getGlyphId(code), code, char: /[zj]/.test(category) ? '' : String.fromCharCode(code),
          charIndex, category, mask: GLOBAL, syllable: 0,
          position: SIGN_POSITIONS[category] || ('cqwkvgd'.indexOf(category) > -1 ? BASE_C : END),
          glyphClass: engine.guessGlyphClass(code),
          x: 0, y: 0, advance: 0
        })
      }
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        const parts = text[i].normalize('NFD')
        if (i > 0 && INVALID_VOWELS.test(text[i - 1] + text[i]) && getGlyphId(DOTTED_CIRCLE)) {
          add(DOTTED_CIRCLE, i)
        }
        // these have a glyph of their own in practice: Devanagari RRA, Bengali RRA and RHA, Tamil AU
        const keep = code === 0x931 || code === 0x9DC || code === 0x9DD || code === 0xB94
        if (parts.length > 1 && !keep && parts.split('').every(part => getGlyphId(part.charCodeAt(0)))) {
          for (let j = 0; j < parts.length; j++) add(parts.charCodeAt(j), i)
        } else {
          add(code, i)
        }
      }
      // Put marks in canonical order, e.g. a nukta before a virama
      for (let i = 1; i < glyphs.length; i++) {
        const order = combiningClass(glyphs[i].code)
        let j = i
        while (order && j > 0 && combiningClass(glyphs[j - 1].code) > order) j--
        if (j < i) move(glyphs, i, j)
      }
      // Join a letter and its nukta where Unicode has a character for both
      for (let i = glyphs.length - 1; i > 0; i--) {
        const first = glyphs[i - 1]
        if (/^[cqv]$/.test(first.category) && /^[nP]$/.test(glyphs[i].category)) {
          const pair = String.fromCharCode(first.code, glyphs[i].code)
          const normalized = pair.normalize('NFC')
          // Bengali YYA is excluded from Unicode composition, but fonts expect it
          const joined = pair === '\u09AF\u09BC' ? 0x9DF : normalized.length === 1 && normalized.charCodeAt(0)
          if (joined && getGlyphId(joined)) {
            add(joined, first.charIndex)
            glyphs[i - 1] = glyphs.pop()
            glyphs[i] = null
          }
        }
      }
      return glyphs.filter(Boolean)
    }

    /**
     * Mark each glyph with its syllable. Returns the type of each syllable, starting from 1.
     */
    function findSyllables(glyphs) {
      const types = [0]
      const letters = glyphs.map(glyph => glyph.category).join('')
      let start = 0
      while (start < letters.length) {
        let end = start + 1, type = -1
        for (let i = 0; i < syllableTypes.length; i++) {
          const pattern = syllableTypes[i]
          pattern.lastIndex = start
          if (pattern.test(letters) && pattern.lastIndex > start && (type < 0 || pattern.lastIndex > end)) {
            end = pattern.lastIndex
            type = i
          }
        }
        types.push(type)
        // The first glyph is not always the first character, since marks were put in canonical order
        let charIndex = glyphs[start].charIndex
        for (let i = start; i < end; i++) charIndex = Math.min(charIndex, glyphs[i].charIndex)
        for (let i = start; i < end; i++) {
          glyphs[i].syllable = types.length - 1
          glyphs[i].charIndex = charIndex
        }
        start = end
      }
      return types
    }

    // Call a function for each syllable. It gets the glyphs of the syllable as an array, which it can reorder.
    function forEachSyllable(glyphs, callback) {
      for (let start = 0; start < glyphs.length;) {
        let end = start + 1
        while (end < glyphs.length && glyphs[end].syllable === glyphs[start].syllable) end++
        const syllable = glyphs.slice(start, end)
        callback(syllable, glyphs[start - 1])
        glyphs.splice(start, end - start, ...syllable)
        start += syllable.length
      }
    }

    /**
     * Find the base consonant, sort the glyphs by their position relative to it, and enable the features that apply to
     * each part of the syllable.
     */
    function reorderInitially(plan, glyphs) {
      const {scriptIndex, isOldSpec, features} = plan
      const end = glyphs.length

      // Ra + halant + ZWJ in Kannada is how older text writes Ra + ZWJ + halant
      if (scriptIndex === KANNADA && end > 2 && isOneOf(glyphs[0], 'q') && isHalant(glyphs[1]) && isOneOf(glyphs[2], 'j')) {
        move(glyphs, 2, 1)
      }

      // 1. Find the base consonant
      let base = end
      let hasReph = false
      let limit = 0
      if (
        features.rphf && end > 2 &&
        (plan.isRephExplicit ? isOneOf(glyphs[2], 'j') : !isJoiner(glyphs[2]) && scriptIndex !== MALAYALAM)
      ) {
        const ids = glyphs.slice(0, 3).map(glyph => glyph.id)
        hasReph = plan.wouldSubstitute('rphf', ids.slice(0, 2)) || (!!plan.isRephExplicit && plan.wouldSubstitute('rphf', ids))
        limit = hasReph ? 2 : 0
      } else if (scriptIndex === MALAYALAM && isOneOf(glyphs[0], 'e')) {
        hasReph = true
        limit = 1
      }
      if (hasReph) {
        while (limit < end && isJoiner(glyphs[limit])) limit++
        base = 0
      }
      // Search backwards for a consonant that has no below-base or post-base form
      let seenBelow = false
      for (let i = end; i-- > limit;) {
        if (isConsonant(glyphs[i])) {
          const {position} = glyphs[i]
          base = i
          if (position !== BELOW_C && (position !== POST_C || seenBelow)) break
          if (position === BELOW_C) seenBelow = true
        } else if (i > 0 && isOneOf(glyphs[i], 'j') && isHalant(glyphs[i - 1])) {
          // a ZWJ after a halant asks for an explicit half form
          break
        }
      }
      if (hasReph && base === 0 && limit <= 2) hasReph = false

      // 2. Assign positions
      for (let i = 0; i < base; i++) glyphs[i].position = Math.min(PRE_C, glyphs[i].position)
      if (base < end) glyphs[base].position = BASE_C
      if (hasReph) glyphs[0].position = RA_TO_BECOME_REPH

      // Old-spec fonts expect the first halant after the base to follow the last consonant
      if (isOldSpec) {
        for (let i = base + 1; i < end; i++) {
          if (glyphs[i].category === 'h') {
            let j = end - 1
            while (j > i && !isConsonant(glyphs[j]) && !(scriptIndex === KANNADA && glyphs[j].category === 'h')) j--
            if (j > i && glyphs[j].category !== 'h') move(glyphs, i, j)
            break
          }
        }
      }

      // Joiners, nuktas and halants move along with what they follow
      let lastPosition = 0
      for (let i = 0; i < end; i++) {
        const glyph = glyphs[i]
        if (/[zjnwh]/.test(glyph.category)) {
          glyph.position = lastPosition
          if (glyph.category === 'h' && glyph.position === PRE_M) {
            for (let j = i; j > 0; j--) {
              if (glyphs[j - 1].position !== PRE_M) {
                glyph.position = glyphs[j - 1].position
                break
              }
            }
          }
        } else if (glyph.position !== SMVD) {
          if (i > 0 && glyph.category === 'G' && /[so]/.test(glyphs[i - 1].category)) {
            glyphs[i - 1].position = glyph.position
          }
          lastPosition = glyph.position
        }
      }
      // Consonants after the base own everything between them and the previous consonant or vowel sign
      let last = base
      for (let i = base + 1; i < end; i++) {
        if (isConsonant(glyphs[i])) {
          for (let j = last + 1; j < i; j++) {
            if (glyphs[j].position < SMVD) glyphs[j].position = glyphs[i].position
          }
          last = i
        } else if (isVowelSign(glyphs[i])) {
          last = i
        }
      }

      // 3. Sort by position, keeping the order of equals
      glyphs.map((glyph, i) => [glyph, i])
        .sort((a, b) => a[0].position - b[0].position || a[1] - b[1])
        .forEach(([glyph], i) => glyphs[i] = glyph)
      base = glyphs.findIndex(glyph => glyph.position === BASE_C)
      if (base < 0) base = end

      // Several vowel signs before the base are written in reverse
      const firstLeft = glyphs.findIndex(glyph => glyph.position === PRE_M)
      if (firstLeft > -1) {
        const signs = []
        let i = firstLeft
        for (; i < end && glyphs[i].position === PRE_M; i++) {
          // keep each sign together with the nukta or halant after it
          if (isVowelSign(glyphs[i]) || !signs.length) signs.unshift([])
          signs[0].push(glyphs[i])
        }
        if (signs.length > 1) glyphs.splice(firstLeft, i - firstLeft, ...[].concat(...signs))
      }

      // 4. Enable features
      for (let i = 0; i < end && glyphs[i].position === RA_TO_BECOME_REPH; i++) glyphs[i].mask |= RPHF
      for (let i = 0; i < base; i++) glyphs[i].mask |= HALF | (!isOldSpec && plan.isBlwfPreBase ? BLWF : 0)
      for (let i = base + 1; i < end; i++) glyphs[i].mask |= BLWF | ABVF | PSTF

      // The eyelash Ra of old-spec Devanagari
      if (isOldSpec && scriptIndex === DEVANAGARI) {
        for (let i = 0; i + 1 < base; i++) {
          if (glyphs[i].category === 'q' && glyphs[i + 1].category === 'h' && (i + 2 === base || glyphs[i + 2].category !== 'j')) {
            glyphs[i].mask |= BLWF
            glyphs[i + 1].mask |= BLWF
          }
        }
      }
      // A Ra that is reordered to before the base
      if (features.pref) {
        for (let i = base + 1; i + 1 < end; i++) {
          if (plan.wouldSubstitute('pref', [glyphs[i].id, glyphs[i + 1].id])) {
            glyphs[i].mask |= PREF
            glyphs[i + 1].mask |= PREF
            break
          }
        }
      }
      // A ZWNJ prevents half forms
      for (let i = 1; i < end; i++) {
        if (isOneOf(glyphs[i], 'z')) {
          let j = i
          do {
            glyphs[--j].mask &= ~HALF
          } while (j > 0 && !isConsonant(glyphs[j]))
        }
      }
    }

    /**
     * Move the vowel signs, reph and Ra to their final place, now that the font has formed its conjuncts.
     */
    function reorderFinally(plan, glyphs, previousGlyph) {
      const {scriptIndex, virama, rephPosition} = plan
      const end = glyphs.length
      const isMalayalamOrTamil = scriptIndex === MALAYALAM || scriptIndex === TAMIL

      glyphs.forEach(glyph => {
        // A halant that went into a ligature and came out again
        if (virama && glyph.id === virama && glyph.ligated && glyph.multiplied) {
          glyph.category = 'h'
          glyph.ligated = glyph.multiplied = false
        }
      })

      // Find the base again
      let hasPref = !!plan.features.pref
      let base = 0
      while (base < end && glyphs[base].position < BASE_C) base++
      if (base < end) {
        if (hasPref && base + 1 < end) {
          for (let i = base + 1; i < end; i++) {
            if (glyphs[i].mask & PREF) {
              if (!(glyphs[i].substituted && glyphs[i].ligated && !glyphs[i].multiplied)) {
                // it did not form, so it is the base
                base = i
                while (base < end && isHalant(glyphs[base])) base++
                if (base < end) glyphs[base].position = BASE_C
                hasPref = false
              }
              break
            }
          }
        }
        if (base < end) {
          if (scriptIndex === MALAYALAM) {
            // Skip over below-base forms that did not form
            for (let i = base + 1; i < end; i++) {
              while (i < end && isJoiner(glyphs[i])) i++
              if (i === end || !isHalant(glyphs[i])) break
              i++
              while (i < end && isJoiner(glyphs[i])) i++
              if (i < end && isConsonant(glyphs[i]) && glyphs[i].position === BELOW_C) {
                base = i
                glyphs[base].position = BASE_C
              }
            }
          }
          if (base > 0 && glyphs[base].position > BASE_C) base--
        }
      }
      if (base === end && base > 0 && isOneOf(glyphs[base - 1], 'j')) base--
      if (base < end) {
        while (base > 0 && isOneOf(glyphs[base], 'nh')) base--
      }

      // Vowel signs before the base go after the last halant that is still visible
      if (end > 1 && base > 0) {
        let target = base === end ? base - 2 : base - 1
        if (!isMalayalamOrTamil) {
          for (;;) {
            while (target > 0 && !isVowelSign(glyphs[target]) && !isHalant(glyphs[target])) target--
            if (target >= 0 && isHalant(glyphs[target]) && glyphs[target].position !== PRE_M) {
              if (target + 1 < end && isOneOf(glyphs[target + 1], 'j') && target > 0) {
                target--
                continue
              }
            } else {
              target = 0
            }
            break
          }
        }
        if (target > 0 && glyphs[target].position !== PRE_M) {
          for (let i = target; i > 0; i--) {
            if (glyphs[i - 1].position === PRE_M) {
              if (i - 1 < base && base <= target) base--
              move(glyphs, i - 1, target)
              target--
            }
          }
        }
      }

      // Reph. If it was encoded as Ra + halant it has to have formed; if it has its own character it must not have.
      const first = glyphs[0]
      if (end > 1 && first.position === RA_TO_BECOME_REPH && (first.category === 'e') !== !!(first.ligated && !first.multiplied)) {
        // after the first visible halant
        let target = 1
        while (target < base && !isHalant(glyphs[target])) target++
        const hasHalant = target < base
        if (hasHalant) {
          if (target + 1 < base && isJoiner(glyphs[target + 1])) target++
        } else {
          target = end
          if (rephPosition === AFTER_MAIN) {
            target = base
            while (target + 1 < end && glyphs[target + 1].position <= AFTER_MAIN) target++
          } else if (rephPosition === AFTER_SUB) {
            target = base
            while (target + 1 < end && [POST_C, AFTER_POST, SMVD].indexOf(glyphs[target + 1].position) < 0) target++
          }
          if (target >= end) {
            // the end of the syllable
            target = end - 1
            while (target > 0 && glyphs[target].position === SMVD) target--
            if (isHalant(glyphs[target])) {
              for (let i = base + 1; i < target; i++) {
                if (isVowelSign(glyphs[i])) target--
              }
            }
          }
        }
        move(glyphs, 0, target)
        if (base > 0 && base <= target) base--
      }

      // Pre-base-reordering Ra
      if (hasPref && base + 1 < end) {
        for (let i = base + 1; i < end; i++) {
          if (glyphs[i].mask & PREF) {
            if (glyphs[i].ligated && !glyphs[i].multiplied) {
              let target = base
              if (!isMalayalamOrTamil) {
                while (target > 0 && !isVowelSign(glyphs[target - 1]) && !isHalant(glyphs[target - 1])) target--
              }
              if (target > 0 && isHalant(glyphs[target - 1]) && isJoiner(glyphs[target])) target++
              move(glyphs, i, target)
            }
            break
          }
        }
      }

      // Word-initial forms
      if (glyphs[0].position === PRE_M && !(previousGlyph && isWordCharacter(previousGlyph.code))) {
        glyphs[0].mask |= INIT
      }
    }

    // Marks are positioned relative to the glyph they attach to. Make that relative to where the pen is when they are drawn.
    function resolveOffsets(glyphs) {
      const resolve = (glyph, index) => {
        const parent = glyph.attachedTo
        if (!parent) return
        glyph.attachedTo = null
        // Nearly always just before the glyph
        let parentIndex = glyphs.lastIndexOf(parent, index)
        if (parentIndex < 0) parentIndex = glyphs.indexOf(parent)
        resolve(parent, parentIndex)
        if (glyph.isCursive) {
          glyph.y += parent.y
        } else {
          glyph.x += parent.x
          for (let i = parentIndex; i < index; i++) glyph.x -= glyphs[i].advance
        }
      }
      glyphs.forEach(resolve)
    }

    function shapeScript(text, scriptIndex) {
      const plan = getPlan(scriptIndex)
      if (!plan) return null

      let glyphs = createGlyphs(text, scriptIndex)
      const syllableTypeList = findSyllables(glyphs)
      const substitute = lookups => {
        if (lookups.length) engine.applyLookups(engine.GSUB, glyphs, lookups)
      }

      substitute(plan.initialLookups)

      const dottedCircle = getGlyphId(DOTTED_CIRCLE)
      forEachSyllable(glyphs, syllable => {
        const type = syllableTypeList[syllable[0].syllable]
        if (type < 0 || type === SYMBOL_SYLLABLE) return
        syllable.forEach(glyph => {
          if (glyph.position === BASE_C) glyph.position = plan.getConsonantPosition(glyph.id)
        })
        // Signs without a letter to attach to are shown on a dotted circle
        if (type === BROKEN_SYLLABLE && dottedCircle) {
          syllable.splice(syllable[0].category === 'e' ? 1 : 0, 0, Object.assign({}, syllable[0], {
            id: dottedCircle, code: DOTTED_CIRCLE, char: '\u25CC', category: 'd', position: END, glyphClass: 1, substituted: false, ligated: false
          }))
        }
        reorderInitially(plan, syllable)
      })

      plan.basicLookups.forEach(substitute)

      forEachSyllable(glyphs, (syllable, previous) => {
        const type = syllableTypeList[syllable[0].syllable]
        if (type >= 0 && type !== SYMBOL_SYLLABLE) reorderFinally(plan, syllable, previous)
      })

      substitute(plan.finalLookups)

      glyphs.forEach(glyph => {
        glyph.advance = !glyph.substituted && /[zj]/.test(glyph.category) ? 0 : getAdvance(glyph.id)
      })
      if (plan.positioningLookups.length) {
        engine.applyLookups(engine.GPOS, glyphs, plan.positioningLookups)
      }
      resolveOffsets(glyphs)

      // Joiners have done their work
      const visible = glyphs.filter(glyph => glyph.substituted || !/[zj]/.test(glyph.category))
      return visible.length ? visible : glyphs
    }

    return function shape(text) {
      // Split the text where the script changes. Joiners, dandas, Vedic accents, spaces, digits and punctuation belong to
      // any script.
      const runs = []
      // A placeholder at the start is left out if it does not carry a sign
      const first = text.search(/[\u0900-\u0D7F]/)
      let start = first > 0 && !/[nhwlABSPTUGosa]/.test(getCategory(text.charCodeAt(first))) ? first : 0
      let scriptIndex = -1
      const finish = end => {
        const shaped = shapeScript(text.slice(start, end), Math.max(scriptIndex, 0))
        if (shaped) {
          runs.push({
            start,
            end,
            glyphs: shaped.map(({id, char, charIndex, x, y, advance}) => (
              {id, char, charIndex: charIndex + start, x, y, advance}
            ))
          })
        }
        start = end
      }
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        const isCommon = code < 0x900 || code > 0xD7F || (code >= 0x951 && code <= 0x954) || code === 0x964 || code === 0x965
        const charScript = isCommon ? scriptIndex : (code - 0x900) >> 7
        if (charScript !== scriptIndex) {
          if (scriptIndex > -1) finish(i)
          scriptIndex = charScript
        }
      }
      finish(text.length)
      return runs
    }
  }

  return {INDIC_RUNS, createShaper}
}
