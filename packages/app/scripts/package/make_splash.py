#!/usr/bin/env python3
"""配布物の exe が自己展開している間に出す画像 scripts/package/splash.bmp と splash.bgra を、3D 表示のロゴ(src/renderer/app/app-logo.ts の <sv-logo>)から作る(詳細設計 §1.6)。
app-logo.ts のテンプレートの SVG とスタイルを切り出して HTML に組み、ヘッドレスの Chrome(Chromium)で地を透明にして 420 × 200 の PNG(RGBA)に描く(字は作った環境で焼く)。
- splash.bgra: ランチャーが UpdateLayeredWindow でピクセルごとのアルファで出す本命。premultiplied の BGRA を上の行から並べた生のバイト列(420 × 200 × 4 = 336,000 バイト)。
- splash.bmp: NSIS の BgImage が読む 24 ビットの BMP(黒の地に合成)。窓を出すのに要り、アルファで出せなかったときの黒の色キーの透過の予備。
ロゴを変えたらこれを流して両方を作り直す。
使い方: python3 packages/app/scripts/package/make_splash.py [<Chrome の実行ファイル>]
  省略時は環境変数 SITE_VANTAGE_CHROME、無ければ PATH の google-chrome / chromium / chromium-browser / chrome の順に探す。
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]  # site-vantage/
OUT = HERE / 'splash.bmp'
OUT_ALPHA = HERE / 'splash.bgra'
LOGO = ROOT / 'src' / 'renderer' / 'app' / 'app-logo.ts'
FONT = ROOT / 'src' / 'renderer' / 'assets' / 'fonts' / 'Anton-Regular.woff2'
W, H = 420, 200
BACKGROUND = 'transparent'  # 地は透明に描き、アルファをそのまま splash.bgra に残す(2026-11-07。色キーでは縁と影が黒ににじんだ)
FALLBACK_BACKGROUND = '#000000'  # splash.bmp の地。launcher.nsi がアルファで出せなかったときに黒の色キーで透過する(2026-11-07 ユーザー指示。それまではダークテーマの窓の地 #0d1117)
LOGO_WIDTH = '80%'
CHROME_CANDIDATES = ('google-chrome', 'chromium', 'chromium-browser', 'chrome')


def find_chrome(argv: list[str]) -> str:
    """描画に使う Chrome の実行ファイル。引数 → 環境変数 → PATH の順。"""
    if len(argv) > 1:
        return argv[1]
    env = os.environ.get('SITE_VANTAGE_CHROME')
    if env:
        return env
    for name in CHROME_CANDIDATES:
        found = shutil.which(name)
        if found:
            return found
    sys.exit('Chrome(Chromium)が見つかりません。実行ファイルのパスを引数か SITE_VANTAGE_CHROME で指定してください')


def logo_html(source: str, font_url: str) -> str:
    """app-logo.ts の原文からテンプレートの SVG とスタイルを切り出し、420 × 200 の地の中央にロゴを置く HTML にする。"""
    template = re.search(r"template: `\n(.*?)\n  `,\n", source, re.S)
    styles = re.search(r"styles: `\n(.*?)\n  `,\n", source, re.S)
    if template is None or styles is None:
        sys.exit(f'{LOGO} からテンプレートとスタイルを切り出せません')
    css = styles.group(1).replace("url('/assets/fonts/Anton-Regular.woff2')", f"url('{font_url}')")
    return (
        '<!doctype html><html><head><meta charset="utf-8"><style>'
        f'html, body {{ margin: 0; width: {W}px; height: {H}px; background: {BACKGROUND}; overflow: hidden; }}'
        f'.logo {{ position: absolute; left: 50%; top: 50%; width: {LOGO_WIDTH}; transform: translate(-50%, -50%); }}'
        f'{css}</style></head><body><div class="logo">{template.group(1)}</div></body></html>'
    )


def render(chrome: str, html: Path, png: Path) -> None:
    """ヘッドレスの Chrome で HTML を 420 × 200 に描き、PNG に書く。仮想の時間でフォントの読み込みを待つ。"""
    args = [
        chrome, '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars',
        '--force-device-scale-factor=1', '--virtual-time-budget=5000', '--default-background-color=00000000', f'--window-size={W},{H}', f'--screenshot={png}', html.as_uri(),
    ]
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
    if not png.exists():
        sys.exit('Chrome が PNG を書きませんでした')


def premultiplied_bgra(im: Image.Image) -> bytes:
    """RGBA の画像を、UpdateLayeredWindow(AC_SRC_ALPHA)が求める premultiplied の BGRA(上の行から)にする。"""
    r, g, b, a = im.convert('RGBa').split()  # RGBa = premultiplied
    return Image.merge('RGBA', (b, g, r, a)).tobytes()


def main() -> None:
    chrome = find_chrome(sys.argv)
    with tempfile.TemporaryDirectory() as tmp:
        html = Path(tmp) / 'splash.html'
        png = Path(tmp) / 'splash.png'
        html.write_text(logo_html(LOGO.read_text(encoding='utf-8'), FONT.as_uri()), encoding='utf-8')
        render(chrome, html, png)
        im = Image.open(png).convert('RGBA')
        if im.size != (W, H):
            sys.exit(f'描いた大きさが {im.size} で {W} × {H} ではありません')
        if im.getpixel((0, 0))[3] != 0:
            sys.exit('四隅が透明に描けていません(Chrome が --default-background-color を無視した)')
        OUT_ALPHA.write_bytes(premultiplied_bgra(im))
        bg = Image.new('RGBA', (W, H), FALLBACK_BACKGROUND)
        Image.alpha_composite(bg, im).convert('RGB').save(OUT, format='BMP')
    print(f'{OUT} ({W} × {H}、24 ビット) と {OUT_ALPHA} ({W * H * 4} バイト、premultiplied BGRA)')


if __name__ == '__main__':
    main()
