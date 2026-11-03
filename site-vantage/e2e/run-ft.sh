#!/usr/bin/env bash
# 機能試験の実行者の起動の包み。--env-k で環境 K(dbus + gnome-keyring の secrets、仕様 §2.1)の下で流す。
# 鍵束は作業フォルダの下の一時の XDG_DATA_HOME に作り、終わったら消す(利用者の鍵束に触れない)。
# 使い方: bash e2e/run-ft.sh [--env-k] <spec のパス>... [playwright の引数]
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "${1:-}" == "--env-k" ]]; then
  shift
  kr="$(cd .. && pwd)/temp/site-vantage-ft/_keyring-$$"
  mkdir -p "$kr"
  set +e
  env -u ELECTRON_RUN_AS_NODE XDG_DATA_HOME="$kr" dbus-run-session -- bash -c '
    printf "svtest" | gnome-keyring-daemon --foreground --unlock --components=secrets >/dev/null 2>&1 &
    kpid=$!
    sleep 1.5
    export SV_FT_ENV_K=1
    xvfb-run -a npx playwright test "$@"
    status=$?
    kill "$kpid" 2>/dev/null
    wait "$kpid" 2>/dev/null
    exit $status
  ' bash "$@"
  status=$?
  rm -rf "$kr"
  exit $status
fi
exec xvfb-run -a npx playwright test "$@"
