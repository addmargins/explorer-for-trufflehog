# Third-party notices

The build puts every notice below, in full, into a comment in the `<head>` of the built `index.html`, so every copy of the app carries them ([licence-notices-plugin.ts](licence-notices-plugin.ts)).

## PDF report fonts (SIL Open Font License 1.1, not MIT)

- **Report Sans**: modified from [Pretendard](https://github.com/orioncactus/pretendard) 1.3.9, (c) 2021 Kil Hyung-jin, with glyphs from Source Han Sans (Adobe), Inter and M PLUS 1.
- **Report CJK**: modified from [Noto Sans CJK](https://github.com/notofonts/noto-cjk) KR 2.004, (c) 2014-2021 Adobe. Noto is a trademark of Google Inc.

Modifications: subset, hinting and layout tables removed, units per em changed (Report CJK), converted to WOFF2, renamed as the Reserved Font Name clause requires (including the font dict names inside the CFF data), and the copyright fields set to list every upstream copyright holder. Made by [scripts/build-pdf-fonts.py](scripts/build-pdf-fonts.py). Licence text: [src/report/fonts/ofl.txt](src/report/fonts/ofl.txt).

## npm packages

The build lists every npm package that ends up in the bundle, with its version, declared licence and the licence files it ships (all MIT, ISC or BSD-3-Clause at the time of writing). Packages that ship no licence file get the standard text of their declared licence with the author from `package.json`. The en-US hyphenation patterns from `hyphen` keep their own notice (Gerard D.C. Kuiken).
