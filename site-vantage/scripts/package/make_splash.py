#!/usr/bin/env python3
"""配布物の exe が自己展開している間に出す画像 scripts/package/splash.bmp を作る。
NSIS の BgImage は 24 ビットの BMP だけを読む。字は作った環境のフォントで画像へ焼く(NSIS は字を描かない)。
使い方: python3 site-vantage/scripts/package/make_splash.py <等幅の太字のフォントのパス> <CJK のフォントのパス>
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent / 'splash.bmp'
W, H = 420, 200
GREEN = (57, 255, 106)

mono, cjk = sys.argv[1], sys.argv[2]
im = Image.new('RGB', (W, H), (4, 12, 6))
d = ImageDraw.Draw(im)
d.rectangle((0, 0, W - 1, H - 1), outline=(20, 70, 34))
d.text((34, 80), 'SiteVantage', font=ImageFont.truetype(mono, 30), fill=GREEN, anchor='lm')
sub = ImageFont.truetype(cjk, 15)
d.text((34, 125), '> アップデートしています…', font=sub, fill=GREEN, anchor='lm')
right = d.textbbox((34, 125), '> アップデートしています…', font=sub, anchor='lm')[2]
d.rectangle((right + 4, 117, right + 13, 133), fill=GREEN)
im.save(OUT, format='BMP')
