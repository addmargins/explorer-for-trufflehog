# Third-party notices

## PDF report fonts (SIL Open Font License 1.1, not MIT)

- **Report Sans**: modified from [Pretendard](https://github.com/orioncactus/pretendard) 1.3.9, (c) 2021 Kil Hyung-jin, with glyphs from Source Han Sans (Adobe), Inter and M PLUS 1.
- **Report CJK**: modified from [Noto Sans CJK](https://github.com/notofonts/noto-cjk) KR 2.004, (c) 2014-2021 Adobe.

Modifications: subset, hinting and layout tables removed, units per em changed (Report CJK), converted to WOFF2, and renamed as the Reserved Font Name clause requires. Made by [scripts/build-pdf-fonts.py](scripts/build-pdf-fonts.py). Licence text: [src/report/fonts/ofl.txt](src/report/fonts/ofl.txt). The build copies it, in full, into a comment in the `<head>` of `index.html`, so every copy of the app carries it.
