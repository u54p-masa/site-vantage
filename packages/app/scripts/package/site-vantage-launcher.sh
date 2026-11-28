#!/bin/sh
# SiteVantage の AppImage の起動の包み(機能設計 §28.2、詳細設計 §29.4)。AppRun がこれを起こし、これが Electron(site-vantage-bin)を起こす。
# Chromium のサンドボックスを使えるかを確かめ、使えないとき(Ubuntu 24.04 の利用者の名前空間の制限・root・unshare が無い)だけ
# --no-sandbox を足して起こす。利用者が --no-sandbox を付けたときはそれに従う。アプリの側の守り(コンテキストの分離など)は変わらない。
here=$(dirname "$(readlink -f "$0")")
bin="$here/site-vantage-bin"
# 端末やエディタから起こしたときに Electron が Node として動くのを防ぐ。
unset ELECTRON_RUN_AS_NODE

for arg in "$@"; do
  if [ "$arg" = "--no-sandbox" ]; then
    exec "$bin" "$@"
  fi
done

reason=""
if [ "$(id -u 2>/dev/null)" = "0" ]; then
  reason="root"
else
  # 名前空間の中で capability が残るか(Ubuntu 24.04 の AppArmor の制限では作れても 0 になる)。
  caps=$(unshare -Ur cat /proc/self/status 2>/dev/null | sed -n 's/^CapEff:[[:space:]]*//p')
  case "$caps" in
    *[!0]*) ;; # 0 でない桁がある: 使える
    *) reason="userns" ;; # 空(unshare が無い・失敗)か全部 0
  esac
fi

if [ -n "$reason" ]; then
  echo "site-vantage: この環境では Chromium のサンドボックスを使えないので --no-sandbox で起動します(理由: $reason。外さずに使う方法は推論の部品のガイド SETUP.md §9)" >&2
  exec "$bin" --no-sandbox "$@"
fi
exec "$bin" "$@"
