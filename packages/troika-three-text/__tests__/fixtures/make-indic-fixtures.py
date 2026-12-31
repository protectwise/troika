"""
Regenerates the fixtures for the Indic shaping tests. HarfBuzz provides the expected results.

    pip install fonttools uharfbuzz
    python make-indic-fixtures.py path/to/NotoSansKannada-Regular.ttf

indic-synthetic.ttf      A made up font without outlines. It has one glyph per character of the nine scripts, and
                         features that replace glyphs so that each reordering rule shows up in the result.
                         Devanagari also has a ligature and marks with anchors.
kannada-subset.ttf       The glyphs of Noto Sans Kannada (SIL Open Font License 1.1) that the test words need.
indic-shaping.json       [text, [[glyph id, x, y], ...], total advance] for each font, in font units.
                         For the placeholders: [all characters that were tried, those that can carry a sign].
"""
import json
import sys
from pathlib import Path

import uharfbuzz as hb
from fontTools import subset
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

HERE = Path(__file__).parent

# name: (first character, OpenType tag, Unicode tag, has a reph made of RA and a virama)
SCRIPTS = {
    'Devanagari': (0x900, 'dev2', 'Deva', True),
    'Bengali': (0x980, 'bng2', 'Beng', True),
    'Gurmukhi': (0xA00, 'gur2', 'Guru', False),
    'Gujarati': (0xA80, 'gjr2', 'Gujr', True),
    'Oriya': (0xB00, 'ory2', 'Orya', True),
    'Tamil': (0xB80, 'tml2', 'Taml', False),
    'Telugu': (0xC00, 'tel2', 'Telu', False),
    'Kannada': (0xC80, 'knd2', 'Knda', True),
    'Malayalam': (0xD00, 'mlm2', 'Mlym', False),
}

SYNTHETIC_TEXTS = {
    'Devanagari': 'कि क्ति र्क र्कि र्क्ति क्र क्षि हिन्दी स्त्री र्\u200dक क्\u200cत क़ि ि अा कं क्< -ि 5\u200dि ×्क ◌ि',
    'Bengali': 'কি কে কো কৌ র্ক র্কি ক্র স্ত্রী বাংলা ড় য়ি খেকে কোে -ে 5ো',
    'Gurmukhi': 'ਕਿ ਪੰਜਾਬੀ ਕ੍ਰਿ ਸ਼ਿ ਅਾ ਕੁੰ -ਿ',
    'Gujarati': 'કિ ર્કિ ગુજરાતી ક્ષિ સ્ત્રી અા -િ',
    'Oriya': 'କି କେ କୋ କୌ ର୍କ ଓଡ଼ିଆ କ୍ରେ ଅା -େ',
    'Tamil': 'கி கெ கொ கோ கௌ தமிழ் க்ஷெ ஸ்ரீ -ொ',
    'Telugu': 'కి కై తెలుగు స్త్రీ క్రై ర్క -ై',
    'Kannada': 'ಕಿ ಕೀ ಕೊ ಕೋ ರ್ಕ ರ್ಕೀ ಕನ್ನಡ ಸ್ತ್ರೀ ರ್\u200dಕ ಕ್\u200cತ ಒೌ -ೀ 5್ಕ',
    'Malayalam': 'കി കെ കൊ കോ കൌ മലയാളം സ്ത്രീ ക്രെ ഒാ -െ',
}

# Characters that are shared by all scripts. Some of them can carry a sign, the others get a dotted circle for it.
COMMON_CHARACTERS = [*range(0x20, 0x7F), 0xA0, 0xD7, *range(0x2010, 0x2028), *range(0x25FB, 0x25FF)]

# Marks on a base, on another mark, on each part of a ligature, and on a base with a vowel sign in between
MARKED_TEXTS = 'कँ क॒ कँ॑ क्षँ क्ष॒ कि॒ क्किँ हिँ॑ ग॒णे॑'

KANNADA_WORDS = (
    'ಕನ್ನಡ ಕರ್ನಾಟಕ ಸ್ತ್ರೀ ಕೋಟಿ ಬೆಂಗಳೂರು ಮೈಸೂರು ಭಾಷೆ ಹೆಮ್ಮೆ ಪ್ರಾರ್ಥನೆ ಸೂರ್ಯ ಕ್ಷೇತ್ರ ಜ್ಞಾನ ರಾಷ್ಟ್ರ ವಿದ್ಯಾರ್ಥಿ '
    'ಲಕ್ಷ್ಮಿ ಕೈ ಕೃಷ್ಣ ದುಃಖ ಸಾಫ್ಟ್\u200cವೇರ್ ಅರ್\u200dಥ ೧೨೩ ಅ॒ಗ್ನಿ ಮೀ॑ಳೇ ಫ಼ಾ'
)

# Spaces, digits and punctuation are shaped together with the text before them
KANNADA_PHRASES = ['ಕನ್ನಡ ಭಾಷೆ', 'ಕೈ, ಕೋಟಿ (೧೨೩) 12!', 'ಸೂರ್ಯ. ಜ್ಞಾನ-ಕೃಷ್ಣ']


def make_synthetic_font(path):
    characters = [0x20, 0x200C, 0x200D, 0x25CC] + list(range(0x900, 0xD80))
    names = {c: 'uni%04X' % c for c in characters}
    extra = ['%s.%s' % (names[c], suffix) for c in range(0x900, 0xD80) for suffix in ('half', 'below')]
    ligature = 'kssa'
    rephs = ['reph.%s' % tag for _, tag, _, has_reph in SCRIPTS.values() if has_reph]
    order = ['.notdef'] + [names[c] for c in characters] + extra + rephs + [ligature]

    features = ['languagesystem %s dflt;' % tag for _, tag, _, _ in SCRIPTS.values()]
    rphf, half, blwf = [], [], []
    for first, tag, _, has_reph in SCRIPTS.values():
        consonants = [names[c] for c in range(first + 0x15, first + 0x3A)]
        ra, virama = names[first + 0x30], names[first + 0x4D]
        if has_reph:
            rphf.append('script %s; sub %s %s by reph.%s;' % (tag, ra, virama, tag))
        if tag in ('dev2', 'bng2', 'gjr2'):
            half.append('script %s; %s' % (tag, ' '.join('sub %s %s by %s.half;' % (c, virama, c) for c in consonants)))
        else:
            blwf.append('script %s; %s' % (tag, ' '.join('sub %s %s by %s.below;' % (virama, c, c) for c in consonants)))
    for name, rules in (('rphf', rphf), ('half', half), ('blwf', blwf)):
        features.append('feature %s { %s } %s;' % (name, '\n'.join(rules), name))
    ka, ssa, virama = names[0x915], names[0x937], names[0x94D]
    above, below = '[%s %s]' % (names[0x901], names[0x951]), names[0x952]
    features.append('''
        feature akhn { script dev2; sub %(ka)s %(virama)s %(ssa)s by %(ligature)s; } akhn;
        markClass %(above)s <anchor 250 700> @ABOVE;
        markClass %(below)s <anchor 260 -20> @BELOW;
        table GDEF { GlyphClassDef [%(bases)s], [%(ligature)s], [@ABOVE @BELOW], ; } GDEF;
        feature abvm {
            script dev2;
            pos base [%(bases)s] <anchor 230 690> mark @ABOVE <anchor 240 -30> mark @BELOW;
            pos ligature %(ligature)s
                <anchor 120 710> mark @ABOVE <anchor 130 -40> mark @BELOW
                ligComponent <anchor 380 720> mark @ABOVE <anchor 390 -50> mark @BELOW;
        } abvm;
        feature mkmk { script dev2; pos mark @ABOVE <anchor 245 900> mark @ABOVE; } mkmk;
    ''' % {'ka': ka, 'ssa': ssa, 'virama': virama, 'ligature': ligature, 'above': above, 'below': below,
           'bases': ' '.join(names[c] for c in range(0x915, 0x93A))})

    font = FontBuilder(1000, isTTF=True)
    font.setupGlyphOrder(order)
    font.setupCharacterMap(names)
    font.setupGlyf({name: TTGlyphPen(None).glyph() for name in order})
    font.setupHorizontalMetrics({name: (500, 0) for name in order})
    font.setupHorizontalHeader()
    font.setupNameTable({'familyName': 'Indic Synthetic', 'styleName': 'Regular'})
    font.setupOS2()
    font.setupPost(keepGlyphNames=False)
    addOpenTypeFeaturesFromString(font.font, '\n'.join(features))
    font.save(path)


def make_kannada_subset(source, path):
    options = subset.Options()
    options.layout_features = ['*']
    options.name_IDs = [0, 1, 2, 5, 13, 14]
    options.hinting = False
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=KANNADA_WORDS + ''.join(KANNADA_PHRASES) + 'abc ')
    font = TTFont(source)
    subsetter.subset(font)
    font.save(path)


def shape(path, words, script):
    font = hb.Font(hb.Face(hb.Blob.from_file_path(str(path))))
    results = []
    for word in words:
        buffer = hb.Buffer()
        buffer.add_str(word)
        buffer.direction, buffer.script, buffer.language = 'ltr', script, 'und'
        buffer.flags = hb.BufferFlags.REMOVE_DEFAULT_IGNORABLES
        hb.shape(font, buffer)
        pen, glyphs = 0, []
        for info, position in zip(buffer.glyph_infos, buffer.glyph_positions):
            glyphs.append([info.codepoint, pen + position.x_offset, position.y_offset])
            pen += position.x_advance
        results.append([word, glyphs, pen])
    return results


def find_placeholders(path):
    circle = shape(path, ['\u25CC'], 'Deva')[0][1][0][0]
    found = set()
    for first, _, script, _ in SCRIPTS.values():
        results = shape(path, [chr(c) + chr(first + 0x3E) for c in COMMON_CHARACTERS], script)
        found.add(''.join(text[0] for text, glyphs, _ in results if circle not in [glyph[0] for glyph in glyphs]))
    placeholders, = found  # they are the same in all scripts
    return [''.join(map(chr, COMMON_CHARACTERS)), placeholders]


if __name__ == '__main__':
    synthetic, kannada = HERE / 'indic-synthetic.ttf', HERE / 'kannada-subset.ttf'
    make_synthetic_font(synthetic)
    make_kannada_subset(sys.argv[1], kannada)
    expected = {
        'synthetic': {name: shape(synthetic, SYNTHETIC_TEXTS[name].split(' '), SCRIPTS[name][2]) for name in SCRIPTS},
        'marks': shape(synthetic, MARKED_TEXTS.split(' '), 'Deva'),
        'kannada': shape(kannada, KANNADA_WORDS.split(' ') + KANNADA_PHRASES, 'Knda'),
        'placeholders': find_placeholders(synthetic),
    }
    lines = json.dumps(expected, ensure_ascii=True).replace('], ["', '],\n["')
    (HERE / 'indic-shaping.json').write_text(lines + '\n')
