#!/usr/bin/env bash
# コンテナの中で走る(post-create.sh から)。rvc の .devcontainer/gpu/probe-gpu.sh を、Playwright の Chromium で測るように写した。
#
# やること: Playwright MCP と同じ Playwright で Chromium を headless で起こして WebGL の RENDERER を読み、
# いちばん良い ANGLE の経路を選んで、Playwright MCP の設定(playwright-mcp.config.generated.json。gitignore 済み)を作る。
#
# 決め打ちにしない理由: 「WSL2 ならこれ」という分け方は、ドライバの注入の有無や GPU のベンダで外れる。
# WSL2 では Ubuntu の Mesa に D3D12 の上の Vulkan(dzn)が無く、vulkan の経路は SwiftShader か llvmpipe に落ちる。
# 実際に起こして名乗らせるのが確かなので、測って選ぶ(README.md §2.1)。
#
# GPU へ届くための渡し物(/dev/dxg・/usr/lib/wsl・GALLIUM_DRIVER など)は compose の側の受け持ち。
# WSL2 で D3D12 を名乗らないときは、先に gpu/docker-compose.devices.yml が空になっていないかを見る。
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
out="${here}/playwright-mcp.config.generated.json"
mcp="${here}/../playwright-mcp.sh"

# 候補。ラベル / 足す引数(空は Chromium の既定 = ANGLE の内蔵の SwiftShader)
candidates=(
    "vulkan|--use-gl=angle --use-angle=vulkan"
    "gl-egl|--use-gl=angle --use-angle=gl-egl"
    "default|"
)
base_args=(--ignore-gpu-blocklist --enable-gpu-rasterization --enable-zero-copy)

# ソフトウェアのラスタライザの名乗り。これに当たらなければハードウェアとみなす(check-gpu.sh と同じ式)。
software_re='SwiftShader|llvmpipe|softpipe|swrast|Software|Microsoft Basic Render'

write_config() {
    # $1: 足す引数(空可) / $2: 判定の結果
    local extra="$1" note="$2" args_json='' a
    # shellcheck disable=SC2086
    for a in "${base_args[@]}" $extra; do
        args_json="${args_json}${args_json:+,\\n}        \"${a}\""
    done
    printf '{\n  "_generated_by": ".devcontainer/gpu/probe-gpu.sh",\n  "_detected": "%s",\n  "browser": {\n    "browserName": "chromium",\n    "launchOptions": {\n      "headless": true,\n      "args": [\n%b\n      ]\n    }\n  }\n}\n' \
        "$note" "$args_json" > "$out"
    echo "probe-gpu: $note"
    echo "probe-gpu: -> $out"
}

probe_one() {
    # $1: 足す引数。RENDERER を標準出力へ返す(取れなければ空)。
    # MCP と同じく WAYLAND_DISPLAY と DISPLAY を外す。外さないと、誰が走らせたか(post-create か VS Code のターミナルか)で結果が変わる。
    # shellcheck disable=SC2086
    timeout 120 env -u WAYLAND_DISPLAY -u DISPLAY bash "$mcp" node "${here}/webgl-renderer.cjs" \
        "${base_args[@]}" $1 2>/dev/null \
        | sed -n 's/^PROBE_RENDERER=//p' | head -1
}

best_software_extra="--use-gl=angle --use-angle=gl-egl"
best_software_name=""

for entry in "${candidates[@]}"; do
    label="${entry%%|*}"
    extra="${entry#*|}"
    renderer="$(probe_one "$extra")"
    if [ -z "$renderer" ] || [ "$renderer" = "NONE" ]; then
        echo "probe-gpu: [${label}] WebGL を作れない(この経路は使えない)"
        continue
    fi
    echo "probe-gpu: [${label}] ${renderer}"
    if ! printf '%s' "$renderer" | grep -qE "$software_re"; then
        write_config "$extra" "ハードウェアの GPU を検出 [${label}]: ${renderer}"
        exit 0
    fi
    # ソフトウェアに落ちるときは、SwiftShader より速い llvmpipe(Mesa)を選ぶ(rvc で 2026-08-17 に実測)。
    if [ -z "$best_software_name" ] && printf '%s' "$renderer" | grep -q 'llvmpipe'; then
        best_software_extra="$extra"
        best_software_name="$renderer"
    fi
done

write_config "$best_software_extra" \
    "ハードウェアの GPU に届かずソフトウェア描画にした: ${best_software_name:-SwiftShader または既定}"
