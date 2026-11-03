#!/bin/bash
# 利用者 sv の OCR の環境の準備(詳細設計 §16.4.6 の env の段。プレートの読み取りの OCR を選んだときだけ)。
# 使い方: setup-ocr.sh <版> <lock の相対パス(ocr/requirements-linux.lock)>
#   版の環境(setup-user.sh が作ったもの)の中に uv で ocr/.venv を作り、lock を入れる。
set -euo pipefail
version="${1:-}"
lock="${2:-}"
[[ "$version" =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]] || exit 64
[[ "$lock" =~ ^ocr/[A-Za-z0-9._-]{1,64}\.lock$ ]] || exit 64
base=/home/sv/inference
dir="$base/versions/$version"
[[ -x "$base/uv-env/bin/uv" && -f "$dir/$lock" ]] || exit 66
export UV_CACHE_DIR="$base/uv-cache"
"$base/uv-env/bin/uv" venv -q --python 3.12 "$dir/ocr/.venv"
"$base/uv-env/bin/uv" pip sync -q --python "$dir/ocr/.venv/bin/python" "$dir/$lock"
