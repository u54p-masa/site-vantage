#!/bin/bash
# 利用者 sv の OCR の環境の準備(詳細設計 §16.4.6 の env の段。プレートの読み取りの OCR を選んだときだけ)。
# 使い方: setup-ocr.sh <版> <lock の相対パス(ocr/requirements-linux.lock)>
#   版の環境(setup-user.sh が作ったもの)の中に uv で ocr/.venv を作り、lock を入れる。
set -euo pipefail
version="${1:-}"
lock="${2:-}"
[[ "$version" =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]] || exit 64
[[ "$lock" =~ ^ocr/[A-Za-z0-9._-]{1,64}\.lock$ ]] || exit 64
# 置き場は SV_INFERENCE_BASE(インストールスクリプトが Linux で使う。詳細設計 §15.5.7)。アプリの wsl.exe は環境変数を渡さないので既定の /home/sv/inference になる。
base="${SV_INFERENCE_BASE:-/home/sv/inference}"
dir="$base/versions/$version"
[[ -x "$base/uv-env/bin/uv" && -f "$dir/$lock" ]] || exit 66
# Python の本体と uv のキャッシュを置き場の中に置き、uv の設定ファイルと PC の Python を使わない(詳細設計 §66.6)。
export UV_PYTHON_INSTALL_DIR="$base/python"
export UV_CACHE_DIR="$base/uv-cache"
export UV_NO_CONFIG=1
export UV_PYTHON_PREFERENCE=only-managed
"$base/uv-env/bin/uv" venv -q --python 3.12 "$dir/ocr/.venv"
"$base/uv-env/bin/uv" pip sync -q --python "$dir/ocr/.venv/bin/python" "$dir/$lock"
