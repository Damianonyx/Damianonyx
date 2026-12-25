# Subsets the sign fonts to the characters the film actually draws.
#
#   npm i --prefix /tmp/fonts @fontsource/{noto-sans-jp,noto-serif-jp,yuji-boku,yusei-magic,dela-gothic-one,dotgothic16,reggae-one}
#   python3 scripts/midnight/fonts.py /tmp/fonts/node_modules/@fontsource
#
# Needs fonttools and brotli. Run it again after putting new characters on a
# sign; it prints any character a font does not have.
import glob, os, sys, tempfile
from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont

SRC = sys.argv[1]
FILM = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../dist/midnight')
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(FILM, 'assets/fonts')
FONTS = {
    'noto-sans-400': ('noto-sans-jp', 400), 'noto-sans-900': ('noto-sans-jp', 900), 'noto-serif-900': ('noto-serif-jp', 900),
    'yuji-boku': ('yuji-boku', 400), 'yusei-magic': ('yusei-magic', 400), 'dela-gothic': ('dela-gothic-one', 400),
    'dotgothic': ('dotgothic16', 400), 'reggae': ('reggae-one', 400),
}

os.makedirs(OUT, exist_ok=True)
text = ''.join(open(f, encoding='utf8').read() for f in glob.glob(f'{FILM}/src/*.js'))
chars = {ord(c) for c in text if ord(c) >= 0x20}
for name, (package, weight) in FONTS.items():
    parts, got = [], set()
    with tempfile.TemporaryDirectory() as tmp:
        for script in ('japanese', 'latin'):
            font = TTFont(f'{SRC}/{package}/files/{package}-{script}-{weight}-normal.woff2')
            want = (chars & set(font.getBestCmap())) - got
            if not want:
                continue
            got |= want
            options = subset.Options(layout_features=['vert', 'kern'], hinting=False, notdef_outline=True)
            s = subset.Subsetter(options)
            s.populate(unicodes=want)
            s.subset(font)
            font.flavor = None
            parts.append(f'{tmp}/{script}.ttf')
            font.save(parts[-1])
        font = Merger().merge(parts) if len(parts) > 1 else TTFont(parts[0])
        font.flavor = 'woff2'
        font.save(f'{OUT}/{name}.woff2')
    missing = ''.join(chr(c) for c in sorted(chars - got) if c > 0x2fff)
    print(f'{name}: {os.path.getsize(f"{OUT}/{name}.woff2") // 1024} KB', f'without {missing}' if missing else '')
