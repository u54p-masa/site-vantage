#!/usr/bin/env bash
# devcontainer.json と gpu/devcontainer.json の postCreateCommand から呼ばれる。
# 両方から同じものを呼んで、片方だけ直す事故を避ける。
set -euo pipefail

# 名前付きボリュームは root の所有で作られるので、dev の所有に直す。
for d in /workspace/site-vantage/node_modules /workspace/bundle-editor/node_modules \
         /home/dev/.claude /home/dev/.cache/ms-playwright; do
    if [ -d "$d" ] && [ "$(stat -c %u "$d")" != "$(id -u)" ]; then
        sudo chown "$(id -u):$(id -g)" "$d"
    fi
done

# ホストの ~/.ssh は ~/.ssh-host に読み取り専用で入っている(docker-compose.yml)。known_hosts に書き足せるよう
# ~/.ssh へ写し、ssh が鍵を断らないよう権限を 700 / 600 に整える。uid をホストに合わせてあるので所有者は食い違わない。
mkdir -p "${HOME}/.ssh"
if [ -d "${HOME}/.ssh-host" ]; then
    cp -a "${HOME}/.ssh-host/." "${HOME}/.ssh/"
fi
chmod 700 "${HOME}/.ssh"
find "${HOME}/.ssh" -type f -exec chmod 600 {} +

# GPU のノード(/dev/dri)を渡しているときは、そのノードのグループへ入らないと dev から開けない。
# 本命は gpu/detect-host-gpu.sh が compose に書く group_add で、こちらは素の docker compose で起こしたときの保険
# (usermod は既に動いているプロセスには効かない)。WSL2 の /dev/dxg は誰でも開けるので要らない。
if [ -d /dev/dri ]; then
    for node in /dev/dri/*; do
        [ -e "$node" ] || continue
        gid="$(stat -c %g "$node")"
        grp="$(getent group "$gid" | cut -d: -f1 || true)"
        if [ -z "$grp" ]; then
            grp="gpu-${gid}"
            sudo groupadd -g "$gid" "$grp"
        fi
        if ! id -nG | tr ' ' '\n' | grep -qx "$grp"; then
            sudo usermod -aG "$grp" "$(id -un)"
        fi
    done
fi

# Playwright MCP が使う Chromium を入れる(入っていれば何もしない)。落ちてもコンテナの作成は止めない。
if ! bash /workspace/.devcontainer/playwright-mcp.sh install; then
    echo "post-create: Chromium を入れられなかった。後で bash .devcontainer/playwright-mcp.sh install を走らせる" >&2
fi

# Playwright MCP の描画の経路を測って決める。MCP は生成物を読む。測れなくても既定値で作る。
if ! bash /workspace/.devcontainer/gpu/probe-gpu.sh; then
    echo "post-create: GPU の実測に失敗したので既定値を使う" >&2
    cp /workspace/.devcontainer/gpu/playwright-mcp.config.json \
       /workspace/.devcontainer/gpu/playwright-mcp.config.generated.json
fi
