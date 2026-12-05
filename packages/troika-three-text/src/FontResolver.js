import fontParser from "./FontParser.js";
import unicodeFontResolverClientFactory from "../libs/unicode-font-resolver-client.factory.js";
import { defineWorkerModule } from "troika-worker-utils";

/**
 * @typedef {string | {src:string, label?:string, unicodeRange?:string, lang?:string}} UserFont
 * @typedef {{[start]: {font: UserFont, color: number|string}}} UserStyle
 */

/**
 * @typedef {ClientOptions} FontResolverOptions
 * @property {Array<UserFont>|UserFont} [fonts]
 * @property {UserStyles} [styleRanges]
 * @property {'normal'|'italic'} [style]
 * @property {'normal'|'bold'|number} [style]
 * @property {string|false} [unicodeFontsURL]
 */

/**
 * @typedef {Object} FontResolverResult
 * @property {Uint8Array} chars
 * @property {Array<ParsedFont & {src:string}>} fonts
 */

/**
 * @typedef {function} FontResolver
 * @param {string} text
 * @param {(FontResolverResult) => void} callback
 * @param {FontResolverOptions} [options]
 * @param {(Error) => void} [onError]
 */

/**
 * Factory for the FontResolver function.
 * @param {FontParser} fontParser
 * @param {{getFontsForString: function, CodePointSet: function}} unicodeFontResolverClient
 * @return {FontResolver}
 */
export function createFontResolver(fontParser, unicodeFontResolverClient) {
  /**
   * @type {Record<string, ParsedFont>}
   */
  const parsedFonts = Object.create(null)

  /**
   * @type {Record<string, Array<{onLoad: (ParsedFont) => void, onError: (Error) => void}>>}
   */
  const loadingFonts = Object.create(null)

  /**
   * Load a given font url
   */
  function doLoadFont(url, callback, onError) {
    const fail = err => {
      const errMessage = err instanceof Error ? err.message : String(err)
      err = new Error(`Failure loading font ${url}: ${errMessage}`)
      console.error(err)
      onError(err)
    }
    try {
      const request = new XMLHttpRequest()
      request.open('get', url, true)
      request.responseType = 'arraybuffer'
      request.onload = function () {
        if (request.status >= 400 || request.status === 0) {
          fail(new Error(`HTTP ${request.status} ${request.statusText}`.trim()))
        } else {
          let fontObj
          try {
            fontObj = fontParser(request.response)
            fontObj.src = url;
          } catch (e) {
            fail(e)
            return
          }
          callback(fontObj)
        }
      }
      request.onerror = () => fail(new Error('Network error'))
      request.send()
    } catch(err) {
      fail(err)
    }
  }


  /**
   * Load a given font url if needed, invoking a callback when it's loaded. If already
   * loaded, the callback will be called synchronously. If loading fails, onError is
   * invoked instead
   * @param {string} fontUrl
   * @param {(font: ParsedFont) => void} callback
   * @param {(err: Error) => void} onError
   */
  function loadFont(fontUrl, callback, onError) {
    let font = parsedFonts[fontUrl]
    const waiter = {onLoad: callback, onError}
    if (font) {
      callback(font)
    } else if (loadingFonts[fontUrl]) {
      loadingFonts[fontUrl].push(waiter)
    } else {
      loadingFonts[fontUrl] = [waiter]
      doLoadFont(fontUrl, fontObj => {
        fontObj.src = fontUrl
        parsedFonts[fontUrl] = fontObj
        const waiters = loadingFonts[fontUrl]
        delete loadingFonts[fontUrl];
        waiters.forEach(w => w.onLoad(fontObj))
      }, err => {
        const waiters = loadingFonts[fontUrl]
        delete loadingFonts[fontUrl];
        waiters.forEach(w => w.onError(err))
      })
    }
  }

  /**
   * For a given string of text, determine which fonts are required to fully render it and
   * ensure those fonts are loaded.
   */
  return function (text, callback, {
    lang,
    fonts: userFonts = [],
    style = 'normal',
    weight = 'normal',
    styleRanges,
    unicodeFontsURL
  } = {}, onError) {
    let returned = false
    function fail(err) {
      if (returned) return
      returned = true
      if (onError) {
        onError(err instanceof Error ? err : new Error('' + err))
      }
    }

    const charResolutions = new Uint8Array(text.length);
    const fontResolutions = [];
    if (!text.length) {
      allDone()
    }

    const fontIndices = new Map();
    const fallbackRanges = [] // [[start, end], ...]

    if (style !== 'italic') style = 'normal'
    if (typeof weight !== 'number') {
      weight = weight === 'bold' ? 700 : 400
    }

    if (userFonts && !Array.isArray(userFonts)) {
      userFonts = [userFonts]
    }
    userFonts = userFonts.map((f) => typeof f === 'string' ? {src: f} : f)
      // filter by language
      .filter(def => !def.lang || def.lang.test(lang))
      // switch order for easier iteration
      .reverse()
    const textFont = userFonts.find(f => f.label === 'default')
    const defaultFont = textFont || userFonts[0]
    if (userFonts.length) {
      const UNKNOWN = 0
      const RESOLVED = 1
      const NEEDS_FALLBACK = 2
      let prevCharResult = UNKNOWN

      ;(function resolveUserFonts (startIndex = 0) {
        for (let i = startIndex, iLen = text.length; i < iLen; i++) {
          const codePoint = text.codePointAt(i)
          // Carry previous character's result forward if:
          // - it resolved to a font that also covers this character
          // - this character is whitespace
          // - there is no styleRanges[].font instruction for this character index
          if (
            (
              (prevCharResult === RESOLVED && fontResolutions[charResolutions[i - 1]].supportsCodePoint(codePoint)) ||
              (i > 0 && /\s/.test(text[i]))
            ) &&
            !(styleRanges && styleRanges[i] && !!styleRanges[i].font)
          ) {
            // Carry resolved font forward
            charResolutions[i] = charResolutions[i - 1];
            if (prevCharResult === NEEDS_FALLBACK) {
              fallbackRanges[fallbackRanges.length - 1][1] = i
            }
          } else {
            // Support styleRanges[].font at this index
            let resolvedByStyleFont = false;
            if ((!!styleRanges && !!styleRanges[i] && !!styleRanges[i].font)) {
              const fontObj = parsedFonts[styleRanges[i].font];
              if (!fontObj) {
                loadFont(styleRanges[i].font, () => {
                  resolveUserFonts(i);
                }, fail);
                return;
              }
              if (fontObj.supportsCodePoint(codePoint)) {
                let fontIndex = fontIndices.get(fontObj);
                if (typeof fontIndex !== 'number') {
                  fontIndex = fontResolutions.length;
                  fontResolutions.push(fontObj);
                  fontIndices.set(fontObj, fontIndex);
                }
                // Set this character font index
                charResolutions[i] = fontIndex;
                prevCharResult = RESOLVED;
                resolvedByStyleFont = true;
              }
              // if the styleRanges[].font doesn't cover this character, fall through to fallback
            }
            if (!resolvedByStyleFont) {
              // Support fallback font
              for (let j = charResolutions[i], jLen = userFonts.length; j <= jLen; j++) {
                if (j === jLen) {
                  // none of the user fonts matched; needs fallback
                  const range = prevCharResult === NEEDS_FALLBACK ?
                    fallbackRanges[(fallbackRanges.length || 1) - 1]:
                    (fallbackRanges[fallbackRanges.length] = [i, i])
                  range[1] = i;
                  prevCharResult = NEEDS_FALLBACK;
                } else {
                  // Check each character to see if this userFont supports it
                  charResolutions[i] = j;
                  const { src, unicodeRange } = defaultFont;
                  // Filter by optional explicit unicode ranges
                  if (src && (!unicodeRange || isCodeInRanges(codePoint, unicodeRange))) {
                    const fontObj = parsedFonts[src];
                    // font not yet loaded, load it and resume
                    if (!fontObj) {
                      loadFont(src, () => {
                        resolveUserFonts(i);
                      }, fail);
                      return;
                    }
                    // if the font actually contains a glyph for this char, lock it in
                    if (fontObj.supportsCodePoint(codePoint)) {
                      let fontIndex = fontIndices.get(fontObj);
                      // Set new font index
                      if (typeof fontIndex !== 'number') {
                        fontIndex = fontResolutions.length;
                        fontResolutions.push(fontObj);
                        fontIndices.set(fontObj, fontIndex);
                      }
                      // set this character font index
                      charResolutions[i] = fontIndex;
                      prevCharResult = RESOLVED;
                      break;
                    }
                  }
                }
              }
            }
          }

          if (codePoint > 0xffff && i + 1 < iLen) {
            charResolutions[i + 1] = charResolutions[i]
            i++
            if (prevCharResult === NEEDS_FALLBACK) {
              fallbackRanges[fallbackRanges.length - 1][1] = i
            }
          }
        }
        resolveFallbacks();
      })();
    } else {
      fallbackRanges.push([0, text.length - 1])
      resolveFallbacks();
    }

    function resolveFallbacks() {
      if (!fallbackRanges.length) {
        allDone()
      } else if (unicodeFontsURL === false) {
        const missingGlyphFont = textFont || userFonts.find(f => f.label === 'system') || defaultFont
        if (!missingGlyphFont || !missingGlyphFont.src) {
          allDone(new Uint8Array(0))
          return
        }
        // Use the configured font's .notdef glyph for uncovered characters.
        loadFont(missingGlyphFont.src, fontObj => {
          let fontIndex = fontIndices.get(fontObj)
          if (typeof fontIndex !== 'number') {
            fontIndex = fontResolutions.push(fontObj) - 1
          }
          fallbackRanges.forEach(([start, end]) => charResolutions.fill(fontIndex, start, end + 1))
          allDone()
        }, fail)
      } else {
        // Combine all fallback substrings into a single string for querying
        const fallbackString = fallbackRanges.map(range => text.substring(range[0], range[1] + 1)).join('\n')
        unicodeFontResolverClient.getFontsForString(fallbackString, {
          lang: lang || undefined,
          style,
          weight,
          dataUrl: unicodeFontsURL
        }).then(({fontUrls, chars}) => {
          // Extract results and put them back in the main array
          const fontIndexOffset = fontResolutions.length
          let charIdx = 0;
          fallbackRanges.forEach(range => {
            for (let i = 0, endIdx = range[1] - range[0]; i <= endIdx; i++) {
              charResolutions[range[0] + i] = chars[charIdx++] + fontIndexOffset
            }
            charIdx++ //skip segment separator
          })

          // Load and parse the fallback fonts - avoiding Promise here to prevent polyfills in the worker
          let loadedCount = 0;
          if (!fontUrls.length) {
            allDone();
          } else {
            fontUrls.forEach((url, i) => {
              loadFont(url, fontObj => {
                fontResolutions[i + fontIndexOffset] = fontObj
                if (++loadedCount === fontUrls.length) {
                  allDone();
                }
              }, fail)
            })
          }
        }, fail);
      }
    }

    function allDone(chars = charResolutions) {
      if (returned) return
      returned = true
      callback({
        chars,
        fonts: fontResolutions
      })
    }

    function isCodeInRanges(code, ranges) {
      // todo optimize search - CodePointSet from unicode-font-resolver?
      for (let k = 0; k < ranges.length; k++) {
        const [start, end = start] = ranges[k]
        if (start <= code && code <= end) {
          return true
        }
      }
      return false
    }
  }
}

export const fontResolverWorkerModule = /*#__PURE__*/defineWorkerModule({
  name: 'FontResolver',
  dependencies: [
    createFontResolver,
    fontParser,
    unicodeFontResolverClientFactory,
  ],
  init(createFontResolver, fontParser, unicodeFontResolverClientFactory) {
    return createFontResolver(fontParser, unicodeFontResolverClientFactory());
  }
})
