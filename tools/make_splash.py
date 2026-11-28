#!/usr/bin/env python3
"""配布物の exe が自己展開している間に出す画像 packages/bundle-editor-app/scripts/package/splash.bmp を作る。
NSIS の BgImage は 24 ビットの BMP だけを読む。字は作った環境のフォントで画像へ焼く(NSIS は字を描かない)。
使い方: python3 tools/make_splash.py <CJK のフォントのパス>
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / 'packages/bundle-editor-app/scripts/package/splash.bmp'
W, H = 420, 200

font = sys.argv[1]
im = Image.new('RGB', (W, H), (30, 31, 34))
d = ImageDraw.Draw(im)
d.rectangle((0, 0, W - 1, H - 1), outline=(70, 72, 78))
d.text((W / 2, 78), 'bundle-editor', font=ImageFont.truetype(font, 30), fill=(235, 236, 240), anchor='mm')
d.text((W / 2, 126), '起動の準備をしています…', font=ImageFont.truetype(font, 16), fill=(170, 172, 180), anchor='mm')
im.save(OUT, format='BMP')
