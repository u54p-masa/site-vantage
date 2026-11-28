#!/usr/bin/env bash
# Playwright MCP の入口。版はここだけに書く(.mcp.json・post-create.sh・gpu/ のスクリプトはこれを通して使う)。
#
#   bash .devcontainer/playwright-mcp.sh                 # MCP サーバを起こす(.mcp.json から)
#   bash .devcontainer/playwright-mcp.sh install         # この版の Playwright が使う Chromium を入れる(post-create.sh から)
#   bash .devcontainer/playwright-mcp.sh node <script>…  # この版の Playwright を require できる node で script を走らせる
#
# ブラウザは Playwright の Chromium を使う。Google Chrome の deb は amd64 にしか無く、Mac(arm64)でビルドできなくなる。
# Chromium は ~/.cache/ms-playwright(名前付きボリューム)に入れるので、リビルドの後も残る。
#
# MCP サーバは WAYLAND_DISPLAY と DISPLAY を外して起こす。VS Code はターミナルと拡張の子プロセスへ両方を入れるが、
# WAYLAND_DISPLAY があると Chromium の ANGLE が Wayland を選んで GPU に届かず、DISPLAY は転送のソケットが消えても
# 値だけ残って GPU のプロセスを落とす。headless の Chromium は X を要らない(rvc で実測した経緯。README.md §2.1)。
set -euo pipefail

MCP_VERSION=0.0.85

here="$(cd "$(dirname "$0")" && pwd)"
pkg="@playwright/mcp@${MCP_VERSION}"

case "${1:-}" in
    install)
        # 「npx playwright install を依存を入れずに走らせている」の警告の枠が出るが、MCP に同梱の Playwright の版で
        # 入れたいのでこれで正しい(site-vantage の @playwright/test とは版が違い、Chromium の版も違う)。
        exec npx -y -p "$pkg" playwright install chromium
        ;;
    node)
        shift
        # npx -p で入れた先の node_modules/.bin/playwright から、同梱の playwright のパッケージの場所を割り出す。
        exec npx -y -p "$pkg" -c "NODE_PATH=\"\$(dirname \"\$(command -v playwright)\")/..\" node $(printf '%q ' "$@")"
        ;;
    '')
        cfg="${here}/gpu/playwright-mcp.config.generated.json"
        # 生成物が無い(post-create.sh を経ていない)ときは、ソフトウェア描画の既定値で起こす。
        [ -f "$cfg" ] || cfg="${here}/gpu/playwright-mcp.config.json"
        exec env -u WAYLAND_DISPLAY -u DISPLAY npx -y "$pkg" --headless --caps=vision --config "$cfg"
        ;;
    *)
        echo "playwright-mcp: 不明な引数: $1" >&2
        exit 2
        ;;
esac
