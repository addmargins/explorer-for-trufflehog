"""Builds the PDF report fonts in src/report/fonts/.

The report is a single HTML file with no network access, so the fonts are inlined and their
size is the file's size. Pretendard covers Latin (with extensions, Vietnamese, Greek and
Cyrillic) and the 2,350 common Hangul syllables in two weights. Noto Sans CJK KR adds the
common Han characters of Japan, mainland China, Taiwan and Hong Kong in one weight only:
react-pdf uses the nearest weight for bold. CFF outlines, because react-pdf cannot embed a
glyf-based WOFF2.

Both are SIL OFL 1.1 fonts and these are modified versions, so they are renamed: Pretendard
reserves its own name and those of Source, Inter and M PLUS 1. Unihan data (Unicode License
v3) only picks the characters; none of it is shipped.

    pip install fonttools brotli
    python3 scripts/build-pdf-fonts.py PRETENDARD_DIR NOTO_CJK_KR_REGULAR_OTF UNIHAN_DIR

PRETENDARD_DIR holds Pretendard-Regular.otf and Pretendard-Bold.otf (Pretendard 1.3.9,
dist/public/static). The OTF is NotoSansCJKkr-Regular.otf from github.com/notofonts/noto-cjk.
UNIHAN_DIR holds the unpacked Unihan.zip from unicode.org.
"""

import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

OUT = Path(__file__).resolve().parent.parent / "src" / "report" / "fonts"

# Every upstream copyright notice, as in src/report/fonts/ofl.txt. The upstream fonts' own
# nameID 0 lists only Kil Hyung-jin (Pretendard) or Adobe (Noto), so it is replaced.
COPYRIGHT = {
    "Report Sans": (
        "Copyright (c) 2021, Kil Hyung-jin (https://github.com/orioncactus/pretendard), "
        "with Reserved Font Name 'Pretendard'. "
        "Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'. "
        "Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter), "
        "with Reserved Font Name 'Inter'. "
        "Copyright 2021 The M+ FONTS Project Authors (https://github.com/coz-m/MPLUS_FONTS), "
        "with Reserved Font Name 'M PLUS 1'."
    ),
    "Report CJK": "Copyright 2014-2021 Adobe (http://www.adobe.com/).",
}


def double_byte(encoding, rows):
    """Characters of a legacy double-byte code page, by lead-byte rows."""
    found = set()
    for lead in rows:
        for trail in range(0xA1, 0xFF):
            try:
                found.add(ord(bytes([lead, trail]).decode(encoding)))
            except UnicodeDecodeError:
                pass
    return found


def unihan(directory, field):
    values = {}
    pattern = re.compile(rf"^U\+([0-9A-F]+)\t{field}\t(.+)$")
    for path in Path(directory).glob("Unihan_*.txt"):
        for line in path.read_text(encoding="utf-8").splitlines():
            match = pattern.match(line)
            if match:
                values[int(match[1], 16)] = match[2]
    return values


def han(directory):
    joyo = set(unihan(directory, "kJoyoKanji"))
    tgh = unihan(directory, "kTGH")
    # Level 1 of the 2013 Table of General Standard Chinese Characters: the 3,500 common ones.
    general = {code for code, value in tgh.items() if int(value.split(":")[1]) <= 3500}
    variants = unihan(directory, "kTraditionalVariant")
    traditional = {
        int(item[2:], 16)
        for code in general
        for item in variants.get(code, "").split()
        if item.startswith("U+")
    }
    hong_kong = set(unihan(directory, "kGradeLevel"))
    return joyo | general | traditional | hong_kong


def rename(font, family):
    name = font["name"]
    style = name.getDebugName(2)
    postscript = f"{family.replace(' ', '')}-{style}"
    for name_id in (1, 3, 4, 6, 16, 17):
        name.removeNames(nameID=name_id)
    for name_id, text in (
        (1, family),
        (2, style),
        (3, f"{font['head'].fontRevision:.3f};{postscript}"),
        (4, f"{family} {style}"),
        (6, postscript),
    ):
        name.setName(text, name_id, 3, 1, 0x409)
    name.setName(COPYRIGHT[family], 0, 3, 1, 0x409)
    cff = font["CFF "].cff
    cff.fontNames = [postscript]
    top = cff.topDictIndex[0]
    top.FullName = f"{family} {style}"
    top.FamilyName = family
    top.Copyright = COPYRIGHT[family]
    # The upstream Notice repeats nameID 0 (garbled in Pretendard); keep only the trademarks.
    top.Notice = name.getDebugName(7)
    # CID-keyed fonts name each font dict too, and those still said Pretendard or Noto.
    for index, fd in enumerate(top.FDArray):
        fd.FontName = postscript if len(top.FDArray) == 1 else f"{postscript}-{index}"


def build(source, codes, target, family, units_per_em=None):
    options = subset.Options()
    options.flavor = "woff2"
    options.hinting = False
    options.desubroutinize = True
    options.layout_features = []
    options.drop_tables += ["GSUB", "GPOS", "GDEF", "BASE", "JSTF", "DSIG", "meta", "vhea", "vmtx", "VORG"]
    options.notdef_outline = True
    # Keep the upstream modified date so a rebuild from the same sources gives the same bytes.
    font = TTFont(source, recalcTimestamp=False)
    codes &= set(font.getBestCmap())
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=codes)
    subsetter.subset(font)
    if units_per_em:
        from fontTools.ttLib.scaleUpem import scale_upem

        scale_upem(font, units_per_em)
    rename(font, family)
    font.flavor = "woff2"
    font.save(target)
    print(f"{target.name}: {len(codes)} characters, {target.stat().st_size:,} bytes")
    return codes


def main(pretendard, noto, unihan_dir):
    ascii_printable = set(range(0x20, 0x7F))
    latin_extended = set(range(0xA0, 0x250))
    combining_marks = set(range(0x300, 0x370))
    greek_cyrillic = set(range(0x370, 0x530))
    vietnamese = set(range(0x1E00, 0x1F00))
    punctuation = set(range(0x2000, 0x2070))
    latin = (
        ascii_printable
        | latin_extended
        | combining_marks
        | greek_cyrillic
        | vietnamese
        | punctuation
        | {0x20AC, 0x2116, 0x2122}
    )
    hangul = double_byte("euc_kr", range(0xB0, 0xC9)) | set(range(0x3131, 0x318F))
    kept = set()
    for weight in ("Regular", "Bold"):
        kept = build(
            Path(pretendard) / f"Pretendard-{weight}.otf",
            latin | hangul,
            OUT / f"report-sans-{weight.lower()}.woff2",
            "Report Sans",
        )
    kana = set(range(0x3040, 0x3100)) | set(range(0x31F0, 0x3200))
    symbols = set(range(0x3000, 0x3040)) | set(range(0xFF00, 0xFFF0))
    # Pretendard comes first in the font stack, so skip what it has. 256 units per em instead
    # of 1,000 cuts the outlines by about 30%, invisible at report sizes.
    build(
        Path(noto),
        (han(unihan_dir) | kana | symbols) - kept,
        OUT / "report-cjk.woff2",
        "Report CJK",
        units_per_em=256,
    )


if __name__ == "__main__":
    main(*sys.argv[1:])
