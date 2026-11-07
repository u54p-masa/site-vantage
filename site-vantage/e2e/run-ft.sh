#!/usr/bin/env bash
# 機能試験の実行者の起動の包み。--env-k で環境 K(dbus + gnome-keyring の secrets、仕様 §2.1)の下で流す。
# --wm で Xvfb の中に窓を管理するもの(openbox)を起こしてから流す(最小化の解除を見る FT-88。仕様 §2.1 の環境 W)。
# 鍵束は作業フォルダの下の一時の XDG_DATA_HOME に作り、終わったら消す(利用者の鍵束に触れない)。
# 使い方: bash e2e/run-ft.sh [--env-k] [--wm] <spec のパス>... [playwright の引数]
set -euo pipefail
cd "$(dirname "$0")/.."
envk=0
wm=0
while [[ "${1:-}" == --env-k || "${1:-}" == --wm ]]; do
  [[ "$1" == --env-k ]] && envk=1
  [[ "$1" == --wm ]] && wm=1
  shift
done
# Xvfb の中で playwright を流す。$SV_FT_WM が 1 なら先に openbox を起こす(--sm-disable でセッション管理に触れない)。
run_in_xvfb() {
  xvfb-run -a bash -c '
    if [[ "${SV_FT_WM:-0}" == 1 ]]; then
      openbox --sm-disable >/dev/null 2>&1 &
      wmpid=$!
      sleep 1.5
    fi
    npx playwright test "$@"
    status=$?
    [[ -n "${wmpid:-}" ]] && kill "$wmpid" 2>/dev/null
    exit $status
  ' bash "$@"
}
export SV_FT_WM=$wm
if [[ $envk == 1 ]]; then
  kr="$(cd .. && pwd)/temp/site-vantage-ft/_keyring-$$"
  mkdir -p "$kr"
  set +e
  env -u ELECTRON_RUN_AS_NODE XDG_DATA_HOME="$kr" dbus-run-session -- bash -c '
    printf "svtest" | gnome-keyring-daemon --foreground --unlock --components=secrets >/dev/null 2>&1 &
    kpid=$!
    sleep 1.5
    export SV_FT_ENV_K=1
    xvfb-run -a bash -c "
      if [[ \"\${SV_FT_WM:-0}\" == 1 ]]; then openbox --sm-disable >/dev/null 2>&1 & sleep 1.5; fi
      npx playwright test \"\$@\"
    " bash "$@"
    status=$?
    kill "$kpid" 2>/dev/null
    wait "$kpid" 2>/dev/null
    exit $status
  ' bash "$@"
  status=$?
  rm -rf "$kr"
  exit $status
fi
run_in_xvfb "$@"
