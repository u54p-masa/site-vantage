#!/usr/bin/env bash
# いま Playwright MCP の設定で Chromium を起こしたら、本当にハードウェアの GPU で描画されるかを確かめる(rvc の check-gpu.sh を写した)。
#
# probe-gpu.sh との違い: probe-gpu.sh はコンテナを作ったときに候補を試して設定を作る。生成物の _detected はそのときの記録で、
# いまの実際の値ではない。これは生成物の引数で Chromium を起こし、WebGL の UNMASKED_RENDERER_WEBGL を読む。
#
#   bash .devcontainer/gpu/check-gpu.sh              # 0: ハードウェア / 1: ソフトウェアか WebGL が作れない / 2: 前提が欠けている
#   bash .devcontainer/gpu/check-gpu.sh --keep-env   # 呼び出し元の環境変数のまま起こす(切り分け用)
#
# 起動の条件は Playwright MCP と同じ(WAYLAND_DISPLAY と DISPLAY を外す + 生成物の args)。
# --keep-env で落ちて、無しで通るなら、原因は WAYLAND_DISPLAY か DISPLAY が混ざっていること(README.md §2.1)。
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
cfg="${here}/playwright-mcp.config.generated.json"
mcp="${here}/../playwright-mcp.sh"
keep_env=0
for a in "$@"; do
    case "$a" in
        --keep-env) keep_env=1 ;;
        -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
        *) echo "check-gpu: 不明な引数: $a" >&2; exit 2 ;;
    esac
done

if [ ! -f "$cfg" ]; then
    echo "check-gpu: $cfg が無い。先に bash .devcontainer/gpu/probe-gpu.sh を走らせる" >&2
    exit 2
fi

mapfile -t args < <(python3 -c 'import json,sys
for a in json.load(open(sys.argv[1]))["browser"]["launchOptions"]["args"]:
    print(a)' "$cfg")
detected="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("_detected", ""))' "$cfg")"

software_re='SwiftShader|llvmpipe|softpipe|swrast|Software|Microsoft Basic Render'

errlog="$(mktemp)"
trap 'rm -f "$errlog"' EXIT

runner=(env)
[ "$keep_env" = "0" ] && runner=(env -u WAYLAND_DISPLAY -u DISPLAY)
renderer="$(timeout 120 "${runner[@]}" bash "$mcp" node "${here}/webgl-renderer.cjs" "${args[@]}" 2>"$errlog" \
    | sed -n 's/^PROBE_RENDERER=//p' | head -1)"

echo "check-gpu: 起動の条件       = $([ "$keep_env" = "1" ] && echo '呼び出し元の環境変数のまま(--keep-env)' || echo 'env -u WAYLAND_DISPLAY -u DISPLAY(MCP と同じ)')"
echo "check-gpu: 生成物の _detected = ${detected:-(なし)}"
echo "check-gpu: 実際のレンダラ    = ${renderer:-(取れない)}"

if [ -n "$renderer" ] && [ "$renderer" != "NONE" ] && ! printf '%s' "$renderer" | grep -qE "$software_re"; then
    echo "check-gpu: OK ハードウェアの GPU で描画される"
    exit 0
fi

{
    echo "check-gpu: NG ハードウェアの GPU に届いていない"
    echo "check-gpu: --- 切り分けの材料 ---"
    echo "check-gpu: WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-(なし)} DISPLAY=${DISPLAY:-(なし)}"
    echo "check-gpu: GALLIUM_DRIVER=${GALLIUM_DRIVER:-(なし)} LD_LIBRARY_PATH=${LD_LIBRARY_PATH:-(なし)}"
    for p in /dev/dxg /dev/dri /usr/lib/wsl/lib/libd3d12core.so /usr/lib/x86_64-linux-gnu/dri/d3d12_dri.so; do
        if [ -e "$p" ]; then echo "check-gpu: 在る  $p ($(stat -c %A "$p"))"; else echo "check-gpu: 無い  $p"; fi
    done
    echo "check-gpu: 起動のエラー:"
    head -8 "$errlog" | sed 's/^/check-gpu:     /'
    cat <<'EOF'
check-gpu: --- 見方 ---
check-gpu: /dev/dxg も /dev/dri も無い: GPU を渡していない。既定の構成で開いているか、ホストで GPU が見つかっていない。gpu/devcontainer.json で開き直す
check-gpu: --keep-env で NG、無しで OK: WAYLAND_DISPLAY か DISPLAY が混ざっている。Chromium を playwright-mcp.sh を通さずに起こしている経路を疑う
check-gpu: llvmpipe を名乗る: 引数が --use-angle=vulkan になっていないか(WSL2 は gl-egl でないと届かない)。bash .devcontainer/gpu/probe-gpu.sh を走らせ直す
check-gpu: _detected がソフトウェア: コンテナを作ったときに届いていなかった。渡し物(/dev/dxg・/usr/lib/wsl/lib・GALLIUM_DRIVER)を見て probe-gpu.sh を走らせ直す
check-gpu: Mesa か Chromium かを分ける: python3 .devcontainer/gpu/egl-probe.py が D3D12 を返すなら、Mesa と渡し物は正しく、原因は Chromium の起動の条件
EOF
} >&2
exit 1
