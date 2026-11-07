#!/bin/bash
# 利用者 sv の版の環境の準備(詳細設計 §15.5.3 の wslSetup・env)。
# 使い方: setup-user.sh <版> <配布物を展開した置き場> [<llama の URL> <SHA-256>]...
#   配布物の中身を versions/<版>/ へ写し、uv で .venv を作って requirements-linux.lock を入れ、llama.cpp の
#   公式の配布物(本体と CUDA の実行時の部品)を取って SHA-256 を確かめ llama/ へ展開する。
#   作りかけの間は .incomplete の印を置き、済んだら消す。決まったスクリプトを bin/ へ写す。
set -euo pipefail
version="${1:-}"
src="${2:-}"
shift 2 || exit 64
[[ "$version" =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]] || exit 64
[[ -f "$src/manifest.json" ]] || exit 66
(( $# % 2 == 0 )) || exit 64
# 置き場は SV_INFERENCE_BASE(インストールスクリプトが Linux で使う。詳細設計 §15.5.7)。アプリの wsl.exe は環境変数を渡さないので既定の /home/sv/inference になる。
base="${SV_INFERENCE_BASE:-/home/sv/inference}"
dir="$base/versions/$version"
mkdir -p "$dir"
touch "$dir/.incomplete"
cp -a "$src"/. "$dir/"
install -m 0755 "$src"/wsl/serve "$src"/wsl/run "$src"/wsl/check-listen "$src"/wsl/stop-leftover "$base/bin/"
if [[ ! -x "$base/uv-env/bin/uv" ]]; then
  python3 -m venv "$base/uv-env"
  "$base/uv-env/bin/pip" install -q "uv==0.13.7"
fi
# Python の本体と uv のキャッシュを置き場の中に置き、uv の設定ファイルと PC の Python を使わない(詳細設計 §66.6)。
export UV_PYTHON_INSTALL_DIR="$base/python"
export UV_CACHE_DIR="$base/uv-cache"
export UV_NO_CONFIG=1
export UV_PYTHON_PREFERENCE=only-managed
"$base/uv-env/bin/uv" venv -q --python 3.12 "$dir/.venv"
"$base/uv-env/bin/uv" pip sync -q --python "$dir/.venv/bin/python" "$dir/requirements-linux.lock"
mkdir -p "$dir/llama"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
while (( $# )); do
  url="$1" sum="$2"
  shift 2
  [[ "$url" == https://github.com/ggml-org/llama.cpp/releases/download/* ]] || exit 65
  [[ "$sum" =~ ^[0-9a-f]{64}$ ]] || exit 65
  curl -fsSL --proto '=https' -o "$tmp/pkg" "$url"
  echo "$sum  $tmp/pkg" | sha256sum -c --status || exit 65
  # 公式の配布物は最上位に 1 つのフォルダを持つ。中身を llama/ の直下へ平らに置く(RUNPATH が $ORIGIN のため)
  mkdir -p "$tmp/x"
  tar -xzf "$tmp/pkg" -C "$tmp/x"
  find "$tmp/x" -type f -exec mv -t "$dir/llama/" {} +
  rm -rf "$tmp/x" "$tmp/pkg"
done
chmod 0755 "$dir/llama/llama-server" 2>/dev/null || true
rm -f "$dir/.incomplete"
