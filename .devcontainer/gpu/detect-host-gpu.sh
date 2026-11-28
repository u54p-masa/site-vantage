#!/usr/bin/env bash
# ホスト側(Dockerを動かしている実機/WSLディストロ)で、コンテナ作成の前に実行される。
# gpu/devcontainer.json の initializeCommand から呼ばれ、cwd はリポジトリのルート。
#
# やること: そのホストで実際にGPUへ届く構成(デバイスノード / ライブラリ / 環境変数 /
# ランタイム予約)だけを書いた compose オーバーライドを生成する。
#
# なぜ生成するのか:
#   compose の devices に実在しないデバイスを書くと、コンテナの起動自体が失敗する。
#   同じことが deploy.reservations の `driver: nvidia` にも言える(NVIDIA が居ない
#   ホストでは起動できない)。また GPU への到達経路がネイティブUbuntuとWSLで根本的に
#   違い(DRM経由 / D3D12経由)、両方に効く固定の compose が書けない。ホストを見て
#   作り分ける。**ベンダ固有の記述は固定ファイルに置かず、すべてここで出す。**
#
# 白箱試験: bash .devcontainer/gpu/detect-host-gpu.test.sh(rvc の .devcontainer/gpu/ から写した)
#   探索先は下の DETECT_* 環境変数で差し替えられる(既定は実ホストのパス)。
#   出力される YAML の文字列は実ホストのパス固定で、探索先の差し替えに追随しない
#   (コンテナへ渡すパスは常に実ホストのものでなければならないため)。
set -euo pipefail

out_dir="$(cd "$(dirname "$0")" && pwd)"
out="${DETECT_OUT:-${out_dir}/docker-compose.devices.yml}"

# 探索先(テストから差し替える。既定は実ホストのパス)
dri_dir="${DETECT_DRI_DIR:-/dev/dri}"
dxg_node="${DETECT_DXG_NODE:-/dev/dxg}"
wsl_dir="${DETECT_WSL_DIR:-/usr/lib/wsl}"
nvidia_ctl="${DETECT_NVIDIA_CTL:-/dev/nvidiactl}"
nvidia_proc="${DETECT_NVIDIA_PROC:-/proc/driver/nvidia/version}"

# /dev/dri は「ディレクトリがあり、中に card* / renderD* が居る」ときだけ有効とみなす。
# 空ディレクトリだけ在るホストで空振りしないようにする。
has_dri=0
dri_gids=()
if [ -d "$dri_dir" ] && [ -n "$(ls -A "$dri_dir" 2>/dev/null)" ]; then
    has_dri=1
    # ノードの所有グループ(video / render など)のGIDを重複なく集める。
    # コンテナ内の非rootユーザーがこのGIDのグループに属していないとGPUを開けない。
    while IFS= read -r gid; do
        dri_gids+=("$gid")
    done < <(stat -c %g "$dri_dir"/* 2>/dev/null | sort -un)
fi

# WSL2 + WSLg のGPUは /dev/dxg(dxgkrnl)と /usr/lib/wsl/lib のユーザー空間ライブラリの
# 組で動く。DRMノード(/dev/dri)は最後まで登場しない。
has_wsl_gpu=0
if [ -e "$dxg_node" ] && [ -f "${wsl_dir}/lib/libd3d12core.so" ]; then
    has_wsl_gpu=1
fi

# NVIDIA が居るか。居るときだけ nvidia-container-toolkit 向けの記述(NVIDIA_* と
# deploy.reservations の driver: nvidia)を出す。**AMD / Intel だけのホストでこれを
# 書くとコンテナが起動できない**ため、固定ファイルには置けない。
#   ネイティブ Linux: /dev/nvidiactl が在り、かつカーネルモジュールが実際に載っている
#   WSL2: デバイスノードは無く、ホストのユーザー空間に libcuda.so が来る
#
# **ネイティブでは /dev/nvidiactl の有無だけでは判定できない。** デバイスノードは
# udev のルールやドライバパッケージの残骸として、カーネルモジュールが載っていなくても
# 残る。その状態で予約を書くと、prestart hook が
# `nvidia-container-cli: initialization error: nvml error: driver not loaded` で落ち、
# **コンテナの起動自体が失敗する**(2026-11-02 に実機で発生。走っているカーネルに対応する
# linux-modules-nvidia-* が未導入で、カーネル更新後にモジュールが載らなくなっていた)。
# モジュールが載っているときだけ現れる /proc/driver/nvidia/version も併せて見る。
# これで同じホストは NVIDIA 無しとみなされ、Intel / AMD の /dev/dri 経路で起動できる。
has_nvidia=0
if { [ -e "$nvidia_ctl" ] && [ -e "$nvidia_proc" ]; } \
    || { [ "$has_wsl_gpu" = "1" ] && [ -f "${wsl_dir}/lib/libcuda.so" ]; }; then
    has_nvidia=1
fi

# ノードだけ在ってモジュールが載っていないホストは、放っておくと「GPU があるのに
# ソフトウェア描画」の見分けが付かないので、生成の終わりで注意を出す(下の報告部)。
nvidia_stale=0
if [ "$has_nvidia" = "0" ] && [ -e "$nvidia_ctl" ]; then
    nvidia_stale=1
fi

# セクションごとに行を貯めてから1回だけ出す。**YAML は同じキーを2回書くと後勝ちで
# 前が黙って消える**ため、environment を条件ごとに出すわけにいかない(NVIDIA と WSL の
# 両方が該当するホストでは実際に競合する)。
dev_lines=()
env_lines=()

if [ "$has_dri" = "1" ]; then
    dev_lines+=("      - /dev/dri:/dev/dri")
fi
if [ "$has_wsl_gpu" = "1" ] && [ "$has_nvidia" = "0" ]; then
    # NVIDIA が居れば nvidia-container-runtime が /dev/dxg を実行時に注入するので
    # ここでは書かない(二重指定になる)。居ない WSL ホストでは誰も注入しないため、
    # 明示的に渡さないと D3D12 経路が成立しない。
    dev_lines+=("      - ${dxg_node}:${dxg_node}")
fi

if [ "$has_nvidia" = "1" ]; then
    # NVIDIA Container Toolkit がコンテナへ注入するドライバライブラリ/Vulkan ICD の範囲。
    # 既定(compute,utility)にはGL/Vulkan/EGLが含まれないため、WebGL等の
    # GPUレンダリングを使うには all が必要。
    env_lines+=("      NVIDIA_VISIBLE_DEVICES: all")
    env_lines+=("      NVIDIA_DRIVER_CAPABILITIES: all")
fi
if [ "$has_wsl_gpu" = "1" ]; then
    # 上記ライブラリの探索パス。WSLディストロ自身も同じ設定を持っている。
    env_lines+=("      LD_LIBRARY_PATH: ${wsl_dir}/lib")
    # d3d12 は自動選択されない(DRMノードが無いためMesaはswrastを選ぶ)。明示指定が要る。
    # MESA_LOADER_DRIVER_OVERRIDE では効かず、GALLIUM_DRIVER でないと切り替わらない。
    env_lines+=("      GALLIUM_DRIVER: d3d12")
fi

{
    echo "# 自動生成: .devcontainer/gpu/detect-host-gpu.sh(手で編集しない / gitignore 済み)"
    echo "# このホストで実際にGPUへ届く構成だけを書く。ホストが変わったら作り直される。"
    echo "services:"
    echo "  dev:"

    if [ "${#dev_lines[@]}" -gt 0 ]; then
        echo "    devices:"
        printf '%s\n' "${dev_lines[@]}"
    else
        echo "    # このホストには渡せるGPUデバイスが無い。"
        echo "    devices: []"
    fi

    if [ "$has_dri" = "1" ] && [ "${#dri_gids[@]}" -gt 0 ]; then
        # デバイスを渡すだけでは足りず、非rootユーザーをノードのGIDへ入れる必要がある。
        # post-create.sh も同じことを usermod でやっているが、usermod は
        # 「既に動いているプロセス」には反映されない。VS Code Server は
        # postCreateCommand より先に起動しているため、その子である
        # ターミナル・MCPサーバ・probe-gpu.sh は初回作成直後だけGPUを開けず、
        # 実際はGPUがあるのに「ソフトウェア描画」と判定されてしまう。
        # compose の group_add はコンテナ起動の時点で効くのでこの穴が無い。
        echo "    group_add:"
        for gid in "${dri_gids[@]}"; do
            echo "      - \"${gid}\""
        done
    fi

    if [ "$has_wsl_gpu" = "1" ]; then
        # WSL2 のGPUグラフィックス経路(Mesa d3d12 → D3D12 → ホストGPU)に必要な一式。
        # nvidia-container-toolkit が WSL で注入するのは compute 系(libcuda / libnvidia-ml /
        # ptxjit)だけで、D3D12 ランタイム(libd3d12core.so)とベンダのUMD(libnvwgf2umx.so)は
        # 注入されない。これらが無いと Mesa はアダプタ列挙まではできてもデバイス生成に失敗し、
        # 黙って llvmpipe(ソフトウェア)へ落ちる。ホストのものをそのまま見せる。
        echo "    volumes:"
        echo "      - ${wsl_dir}:${wsl_dir}"
    fi

    if [ "${#env_lines[@]}" -gt 0 ]; then
        echo "    environment:"
        printf '%s\n' "${env_lines[@]}"
    fi

    if [ "$has_nvidia" = "1" ]; then
        # ホストのNVIDIA GPUをコンテナへパススルーする。
        # `docker compose`(v2)であればswarmモード不要でこの記法のまま有効になる。
        # **NVIDIA が居ないホストでこれを書くとコンテナが起動できない。**
        echo "    deploy:"
        echo "      resources:"
        echo "        reservations:"
        echo "          devices:"
        echo "            - driver: nvidia"
        echo "              count: all"
        echo "              capabilities: [gpu]"
    fi
} > "$out"

vendor="ベンダ非依存(Mesa)"
[ "$has_nvidia" = "1" ] && vendor="NVIDIA"

if [ "$has_dri" = "1" ]; then
    echo "detect-host-gpu: /dev/dri を検出したためコンテナへ渡す / ${vendor}(GID: ${dri_gids[*]:-なし})"
elif [ "$has_wsl_gpu" = "1" ]; then
    echo "detect-host-gpu: WSL2 のGPU(${dxg_node} + ${wsl_dir})を検出したため D3D12 経路を有効にする / ${vendor}"
else
    echo "detect-host-gpu: GPUが見つからないためGPUデバイスは渡さない(ソフトウェア描画になる)"
fi

if [ "$nvidia_stale" = "1" ]; then
    echo "detect-host-gpu: 警告: ${nvidia_ctl} は在るが NVIDIA カーネルモジュールが載っていない(${nvidia_proc} が無い)ため、NVIDIA は使わない構成で起動する。" >&2
    echo "detect-host-gpu: 使いたい場合はホストで走っているカーネル($(uname -r))向けの linux-modules-nvidia-* を入れて再起動する。" >&2
fi
