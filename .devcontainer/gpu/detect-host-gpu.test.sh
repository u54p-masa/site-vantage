#!/usr/bin/env bash
# 白箱テスト: .devcontainer/gpu/detect-host-gpu.sh
#
#   bash .devcontainer/gpu/detect-host-gpu.test.sh
#
# 実ホストのGPUには一切触らない。探索先(/dev/dri, /dev/dxg, /usr/lib/wsl, /dev/nvidiactl)を
# DETECT_* 環境変数で mktemp -d 配下の偽ホストへ差し替え、生成される compose
# オーバーライドの中身を検証する。出力先も DETECT_OUT で差し替えるので、
# 実際の gpu/docker-compose.devices.yml は書き換えない。
#
# 何を守っているか:
#   - 実在しないデバイス / 居ないベンダのランタイム予約を書かないこと
#     (書くとコンテナの起動自体が失敗する。AMD / Intel だけのホストで踏む)
#   - YAML の同じキーを2回書かないこと(後勝ちで前が黙って消える)

set -uo pipefail

REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT_UNDER_TEST="${REPO_ROOT}/.devcontainer/gpu/detect-host-gpu.sh"

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT

PASSED=0
FAILED=0
CURRENT_TC='(none)'

tc() { CURRENT_TC="$1"; printf '\n--- %s: %s\n' "$1" "$2"; }
ok() { PASSED=$((PASSED + 1)); printf '  [ok]   %s\n' "$1"; }
bad() { FAILED=$((FAILED + 1)); printf '  [BAD]  %s: %s\n' "${CURRENT_TC}" "$1"; }

assert_contains() { # <haystack> <needle> <label>
  if [[ "$1" == *"$2"* ]]; then ok "$3"; else bad "$3 (not found: '$2')"; fi
}
assert_not_contains() { # <haystack> <needle> <label>
  if [[ "$1" != *"$2"* ]]; then ok "$3"; else bad "$3 (unexpectedly found: '$2')"; fi
}
assert_eq() { # <expected> <actual> <label>
  if [[ "$1" == "$2" ]]; then ok "$3"; else bad "$3 (expected='$1' actual='$2')"; fi
}

# ---------------------------------------------------------------- 偽ホストの用意

# $1: ケース名。/dev/dri・/dev/dxg・/usr/lib/wsl・/dev/nvidiactl を個別に作れる空の土台を返す。
new_host() {
  local root="${WORK}/$1"
  mkdir -p "${root}"
  echo "${root}"
}

# 生成を実行して出力(YAML)を標準出力へ返す。第1引数は偽ホストの土台。
# 以降は「dri」「dxg」「wsl」「wsl-nvidia」「nvidiactl」「nvidiactl-stale」の任意個。
# nvidiactl はノードとモジュールの印(/proc/driver/nvidia/version 相当)の両方を作る
# 健全なホスト、nvidiactl-stale はノードだけが残ったホスト(モジュール未ロード)。
run_detect() {
  local root="$1"; shift
  local dri="${root}/nothing-dri" dxg="${root}/nothing-dxg"
  local wsl="${root}/nothing-wsl" ctl="${root}/nothing-ctl"
  local proc="${root}/nothing-proc"
  local f
  for f in "$@"; do
    case "$f" in
      dri)
        dri="${root}/dri"; mkdir -p "${dri}"
        : > "${dri}/card0"; : > "${dri}/renderD128"
        ;;
      dxg) dxg="${root}/dxg"; : > "${dxg}" ;;
      wsl)
        wsl="${root}/wsl"; mkdir -p "${wsl}/lib"
        : > "${wsl}/lib/libd3d12core.so"
        ;;
      wsl-nvidia)
        wsl="${root}/wsl"; mkdir -p "${wsl}/lib"
        : > "${wsl}/lib/libd3d12core.so"; : > "${wsl}/lib/libcuda.so"
        ;;
      nvidiactl)
        ctl="${root}/nvidiactl"; : > "${ctl}"
        proc="${root}/nvidia-version"; : > "${proc}"
        ;;
      nvidiactl-stale) ctl="${root}/nvidiactl"; : > "${ctl}" ;;
    esac
  done
  DETECT_OUT="${root}/out.yml" \
  DETECT_DRI_DIR="${dri}" \
  DETECT_DXG_NODE="${dxg}" \
  DETECT_WSL_DIR="${wsl}" \
  DETECT_NVIDIA_CTL="${ctl}" \
  DETECT_NVIDIA_PROC="${proc}" \
    bash "${SCRIPT_UNDER_TEST}" >/dev/null 2>&1
  cat "${root}/out.yml"
}

# コメント行を除いた実効行だけを返す(コメント中の語で誤判定しないため)
strip_comments() { grep -vE '^\s*#' | grep -vE '^\s*$'; }

# YAML の同じ深さのキーが重複していないか(services.dev 直下 = 4スペース字下げ)
dup_keys() {
  strip_comments | grep -oE '^    [a-z_]+:' | sort | uniq -d
}

# ---------------------------------------------------------------- ケース

tc TC01 "GPU が何も無いホスト: デバイスもベンダ固有の記述も出さない"
out="$(run_detect "$(new_host tc01)")"
assert_contains "$(echo "$out" | strip_comments)" "devices: []" "devices は空リスト"
assert_not_contains "$out" "driver: nvidia" "NVIDIA のランタイム予約を書かない"
assert_not_contains "$(echo "$out" | strip_comments)" "NVIDIA_VISIBLE_DEVICES" "NVIDIA_* を書かない"
assert_not_contains "$(echo "$out" | strip_comments)" "GALLIUM_DRIVER" "WSL 用の環境変数を書かない"
assert_not_contains "$(echo "$out" | strip_comments)" "volumes:" "マウントを書かない"

tc TC02 "AMD / Intel(/dev/dri あり・NVIDIA 無し): 起動不能になる NVIDIA 予約を書かない"
out="$(run_detect "$(new_host tc02)" dri)"
assert_contains "$out" "- /dev/dri:/dev/dri" "/dev/dri を渡す"
assert_contains "$(echo "$out" | strip_comments)" "group_add:" "ノードの GID を group_add に書く"
assert_contains "$(echo "$out" | strip_comments)" "- \"$(id -g)\"" "実際の GID が入る"
assert_not_contains "$out" "driver: nvidia" "NVIDIA のランタイム予約を書かない(本件の回帰)"
assert_not_contains "$(echo "$out" | strip_comments)" "NVIDIA_VISIBLE_DEVICES" "NVIDIA_* を書かない"

tc TC03 "ネイティブ NVIDIA(/dev/dri + /dev/nvidiactl): 予約と NVIDIA_* を書く"
out="$(run_detect "$(new_host tc03)" dri nvidiactl)"
assert_contains "$out" "- /dev/dri:/dev/dri" "/dev/dri を渡す"
assert_contains "$out" "driver: nvidia" "NVIDIA のランタイム予約を書く"
assert_contains "$out" "NVIDIA_DRIVER_CAPABILITIES: all" "GL/Vulkan/EGL を含む capability を指定する"
assert_not_contains "$(echo "$out" | strip_comments)" "GALLIUM_DRIVER" "WSL 用の環境変数は書かない"

tc TC04 "WSL2 + NVIDIA: D3D12 経路一式を書き、/dev/dxg は書かない(ランタイムが注入する)"
out="$(run_detect "$(new_host tc04)" dxg wsl-nvidia)"
assert_contains "$out" "GALLIUM_DRIVER: d3d12" "Mesa の d3d12 を明示指定する"
assert_contains "$out" "LD_LIBRARY_PATH" "WSL のライブラリ探索パスを渡す"
assert_contains "$(echo "$out" | strip_comments)" "volumes:" "ホストの /usr/lib/wsl をマウントする"
assert_contains "$out" "driver: nvidia" "NVIDIA のランタイム予約を書く"
assert_not_contains "$(echo "$out" | strip_comments)" "dxg:" "/dev/dxg は二重指定しない"

tc TC05 "WSL2 で NVIDIA 以外: 誰も注入しないので /dev/dxg を明示的に渡す"
out="$(run_detect "$(new_host tc05)" dxg wsl)"
assert_contains "$(echo "$out" | strip_comments)" "dxg:" "/dev/dxg を渡す"
assert_contains "$out" "GALLIUM_DRIVER: d3d12" "D3D12 経路は有効にする"
assert_not_contains "$out" "driver: nvidia" "NVIDIA のランタイム予約を書かない"

tc TC06 "NVIDIA と WSL が同時に該当しても environment キーが重複しない"
out="$(run_detect "$(new_host tc06)" dxg wsl-nvidia)"
assert_eq "" "$(echo "$out" | dup_keys)" "services.dev 直下に重複キーが無い"
assert_contains "$out" "NVIDIA_VISIBLE_DEVICES: all" "NVIDIA 側の環境変数が残る"
assert_contains "$out" "GALLIUM_DRIVER: d3d12" "WSL 側の環境変数も残る(後勝ちで消えない)"

tc TC07 "空の /dev/dri(ノードが1つも無い)は GPU 有りとみなさない"
root="$(new_host tc07)"
mkdir -p "${root}/dri"
out="$(DETECT_OUT="${root}/out.yml" DETECT_DRI_DIR="${root}/dri" \
       DETECT_DXG_NODE="${root}/none" DETECT_WSL_DIR="${root}/none" \
       DETECT_NVIDIA_CTL="${root}/none" DETECT_NVIDIA_PROC="${root}/none" \
       bash "${SCRIPT_UNDER_TEST}" >/dev/null 2>&1; cat "${root}/out.yml")"
assert_contains "$(echo "$out" | strip_comments)" "devices: []" "空ディレクトリで空振りしない"

tc TC09 "/dev/nvidiactl の残骸だけ在る(モジュール未ロード): 起動不能になる予約を書かない"
out="$(run_detect "$(new_host tc09)" dri nvidiactl-stale)"
assert_contains "$out" "- /dev/dri:/dev/dri" "Intel / AMD の経路は渡す"
assert_not_contains "$out" "driver: nvidia" "NVIDIA のランタイム予約を書かない(2026-11-02 の起動失敗の回帰)"
assert_not_contains "$(echo "$out" | strip_comments)" "NVIDIA_VISIBLE_DEVICES" "NVIDIA_* を書かない"

tc TC10 "残骸だけのホストでは警告を出す(GPU 有りに見えて落ちるのを気づけるように)"
root="$(new_host tc10)"
mkdir -p "${root}/dri"; : > "${root}/dri/card0"
: > "${root}/nvidiactl"
err="$(DETECT_OUT="${root}/out.yml" DETECT_DRI_DIR="${root}/dri" \
       DETECT_DXG_NODE="${root}/none" DETECT_WSL_DIR="${root}/none" \
       DETECT_NVIDIA_CTL="${root}/nvidiactl" DETECT_NVIDIA_PROC="${root}/none" \
       bash "${SCRIPT_UNDER_TEST}" 2>&1 >/dev/null)"
assert_contains "$err" "カーネルモジュールが載っていない" "原因が分かる警告を標準エラーへ出す"

tc TC08 "生成物が compose として妥当(土台に重ねてマージできる)"
if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  root="$(new_host tc08)"
  run_detect "${root}" dri nvidiactl >/dev/null
  merged="$(cd "${REPO_ROOT}/.devcontainer" && docker compose \
      -f docker-compose.yml -f "${root}/out.yml" \
      config 2>&1)"
  rc=$?
  if [ "$rc" = "0" ]; then
    ok "docker compose config がマージに成功する"
    assert_contains "$merged" "nvidia" "NVIDIA の予約がマージ結果に残る"
  else
    bad "docker compose config が失敗した: $(printf '%s' "$merged" | head -c 300)"
  fi
else
  printf '  [skip] docker compose が無いため検証しない\n'
fi

# ---------------------------------------------------------------- 集計

printf '\n=== passed=%d failed=%d ===\n' "${PASSED}" "${FAILED}"
[ "${FAILED}" -eq 0 ]
