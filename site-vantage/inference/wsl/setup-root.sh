#!/bin/bash
# 専用のディストリビューションの root の準備(詳細設計 §15.5.3 の wslSetup、機能設計 §14.2.6)。
# 一般のユーザー sv を作り、既定のユーザーにし、Windows の PATH を引き継がず、推論の部品の置き場を作る。
# 引数は取らない。何度流しても同じ結果になる。
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl python3 python3-venv iproute2 procps tar >/dev/null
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
