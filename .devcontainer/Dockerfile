# SiteVantage の開発コンテナ(Ubuntu 24.04)。
# ビルド・型検査・単体試験・E2E(xvfb + Playwright の Electron)・Playwright MCP・配布物の作成をここで揃える。
# GPU は既定では渡さない。渡すときは gpu/devcontainer.json の構成で開く(README.md §2.1)。
# amd64(WSL2・Linux)と arm64(Apple Silicon の Mac)の両方でビルドできるよう、CPU 専用のものは入れない。
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
ENV TZ=Asia/Tokyo
ENV LANG=C.UTF-8

# Node の版。リポジトリ直下の .nvmrc と必ず揃える(ホストで直接動かすときは .nvmrc の版を使う)。
ARG NODE_VERSION=24.17.0

# uv の版。site-vantage/scripts/fetch-uv.ts の UV_VERSION(配布物に同梱する版)と揃える。
ARG UV_VERSION=0.13.7

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        git \
        openssh-client \
        sudo \
        less \
        vim-tiny \
        unzip \
        zip \
        xz-utils \
        tzdata \
        python3 \
        python3-venv \
        python3-yaml \
        # open3d(推論の部品のメッシュ化。npm run test:inference)が読む OpenMP のランタイム。
        # 無いと open3d の import が libgomp.so.1 の OSError で落ちる。
        libgomp1 \
        # Electron(Chromium)の実行に要る共有ライブラリ。
        libgtk-3-0t64 \
        libnss3 \
        libnspr4 \
        libasound2t64 \
        libgbm1 \
        libdrm2 \
        libxkbcommon0 \
        libxss1 \
        libxtst6 \
        libxshmfence1 \
        libx11-xcb1 \
        libxcomposite1 \
        libxdamage1 \
        libxfixes3 \
        libxrandr2 \
        libatk1.0-0t64 \
        libatk-bridge2.0-0t64 \
        libatspi2.0-0t64 \
        libcups2t64 \
        libpango-1.0-0 \
        libcairo2 \
        libnotify4 \
        libsecret-1-0 \
        libgl1 \
        libegl1 \
        libgl1-mesa-dri \
        xdg-utils \
        # E2E: 仮想ディスプレイ(xvfb)、窓の管理(openbox。e2e/run-ft.sh --wm)、
        # 鍵束(dbus + gnome-keyring。e2e/run-ft.sh --env-k)。
        xvfb \
        xauth \
        openbox \
        dbus-x11 \
        gnome-keyring \
        # 画面の日本語が豆腐にならないようにする。
        fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

# Node(公式の配布物。SHASUMS256.txt と照合する)。npx と corepack は同梱のものを使う。
RUN set -eu; \
    case "$(dpkg --print-architecture)" in \
        amd64) node_arch=x64 ;; \
        arm64) node_arch=arm64 ;; \
        *) echo "未対応の CPU: $(dpkg --print-architecture)" >&2; exit 1 ;; \
    esac; \
    file="node-v${NODE_VERSION}-linux-${node_arch}.tar.xz"; \
    cd /tmp; \
    curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/${file}"; \
    curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"; \
    grep " ${file}\$" SHASUMS256.txt | sha256sum -c -; \
    tar -xJf "${file}" -C /usr/local --strip-components=1 --no-same-owner; \
    rm -f "${file}" SHASUMS256.txt /usr/local/CHANGELOG.md /usr/local/LICENSE /usr/local/README.md; \
    node --version; \
    npm --version

# uv(Python の推論の部品・CAD 変換の部品の試験に使う。公式イメージから版を固定して写す)。
COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /uvx /usr/local/bin/
RUN uv --version | grep -F "${UV_VERSION}"

# NVIDIA の Vulkan ICD と EGL の登録ファイル(rvc の Dockerfile と同じ)。ネイティブ Linux + NVIDIA の GPU 用の構成で使う。
# nvidia-container-toolkit はドライバのライブラリ(libGLX_nvidia.so.0 など)をコンテナへ渡すが、ローダが読む登録の JSON は
# 作らないので、無いと Vulkan は CPU の実装しか見つけられない。参照先のライブラリは実行時に渡されるので、
# ビルドのときに無くてよい。NVIDIA の無いホスト(Mac・WSL2 を含む)では、ローダがこの登録を無視するだけ。
RUN mkdir -p /usr/share/vulkan/icd.d /usr/share/glvnd/egl_vendor.d \
    && printf '%s\n' '{' '    "file_format_version": "1.0.0",' '    "ICD": {' \
        '        "library_path": "libGLX_nvidia.so.0",' '        "api_version": "1.3.242"' '    }' '}' \
        > /usr/share/vulkan/icd.d/nvidia_icd.json \
    && printf '%s\n' '{' '    "file_format_version": "1.0.0",' '    "ICD": {' \
        '        "library_path": "libEGL_nvidia.so.0"' '    }' '}' \
        > /usr/share/glvnd/egl_vendor.d/10_nvidia.json

# 非 root の開発ユーザー。ubuntu:24.04 に既定で居る uid 1000 の ubuntu を消して作り直す。
# Linux のホストでは Dev Containers が uid / gid をホストの利用者に合わせ直す(updateRemoteUserUID)。
ARG USERNAME=dev
ARG USER_UID=1000
ARG USER_GID=1000
RUN if id -u ubuntu >/dev/null 2>&1; then userdel -r ubuntu; fi \
    && if getent group ${USER_GID} >/dev/null; then groupdel "$(getent group ${USER_GID} | cut -d: -f1)"; fi \
    && groupadd -g ${USER_GID} ${USERNAME} \
    && useradd -m -u ${USER_UID} -g ${USER_GID} -s /bin/bash ${USERNAME} \
    # パッケージの導入のため、パスワード無しの sudo を許す(開発コンテナ限定)。
    && echo "${USERNAME} ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/${USERNAME} \
    && chmod 0440 /etc/sudoers.d/${USERNAME} \
    # 名前付きボリュームの載る先を先に作っておく(初回のボリュームがこの所有者を引き継ぐ)。
    && mkdir -p /home/${USERNAME}/.claude /home/${USERNAME}/.npm /home/${USERNAME}/.cache/ms-playwright \
    && chown -R ${USERNAME}:${USERNAME} /home/${USERNAME}

USER ${USERNAME}
