#!/bin/bash
# 専用のディストリビューションの root の準備(詳細設計 §15.5.3 の wslSetup、機能設計 §14.2.6)。
# 一般のユーザー sv を作り、既定のユーザーにし、Windows の PATH を引き継がず、推論の部品の置き場を作る。
# 引数は取らない。何度流しても同じ結果になる。
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
# gcc と libc6-dev は、SAM 3.1 が箱からの切り出しの穴埋めを初めて使うときにコンパイルするために要る(機能設計 §14.2.3 の
# 実行時のコンパイル)。--no-install-recommends では C のヘッダ(libc6-dev)が gcc に付いて来ないので、名前を挙げる。
apt-get install -y -qq --no-install-recommends ca-certificates curl python3 python3-venv iproute2 procps tar gcc libc6-dev >/dev/null
id sv >/dev/null 2>&1 || useradd -m -s /bin/bash sv
cat > /etc/wsl.conf <<'CONF'
[user]
default=sv

[interop]
appendWindowsPath=false

[boot]
systemd=false
CONF
install -d -o sv -g sv -m 0750 /home/sv/inference /home/sv/inference/bin /home/sv/inference/versions /home/sv/inference/models
