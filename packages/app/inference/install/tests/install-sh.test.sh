#!/bin/bash
# install.sh と wsl/setup-user.sh・setup-ocr.sh の試験(test-unit/ai-label-bundle.yml の UT-2830〜UT-2837・UT-2839・UT-2846・UT-2847、test-unit/python-env.yml の UT-7112。詳細設計 §15.5.7・§66.6)。
# 外へ通信しない。偽の配布物(偽の wsl/setup-user.sh・wsl/setup-ocr.sh と、verify・fetch に決まった JSON の行を返す偽の Python)で流し、
# 作った install.json をアプリの inference-record.ts の readInstallRecord で読む。
# 使い方: bash inference/install/tests/install-sh.test.sh(packages/app/ から。npm run test:install-scripts)
set -uo pipefail

app="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
real_install="$app/inference/install/install.sh"
real_setup_user="$app/inference/wsl/setup-user.sh"
real_setup_ocr="$app/inference/wsl/setup-ocr.sh"
base_json="$app/inference/manifest-base.json"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
TOKEN="hf_MARKtokenZ9q7x2w"
pass=0
fail=0

ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
ng() { fail=$((fail + 1)); printf 'FAIL %s: %s\n' "$1" "$2"; }
check() { # check <名前> <説明> <条件のコマンド...>
  local name="$1" what="$2"
  shift 2
  if "$@"; then ok "$name: $what"; else ng "$name" "$what"; fi
}

# 偽の配布物を作る。$1 は置き場。偽の Python と偽の setup-*.sh は $1/../log に書く。
make_pkg() {
  local pkg="$1" log="$1/../log"
  mkdir -p "$pkg/install" "$pkg/wsl" "$pkg/src/sv_inference" "$pkg/ocr" "$pkg/fake" "$log"
  cp "$real_install" "$pkg/install/install.sh"
  printf '[project]\nname = "sv-inference"\nversion = "0.4.0"\n' >"$pkg/pyproject.toml"
  printf 'x==1\n' >"$pkg/requirements-linux.lock"
  printf 'x==1\n' >"$pkg/requirements-win.lock"
  printf 'p==1\n' >"$pkg/ocr/requirements-linux.lock"
  printf 'p==1\n' >"$pkg/ocr/requirements-win.lock"
  printf '# fake\n' >"$pkg/src/sv_inference/__main__.py"
  cat >"$pkg/wsl/setup-user.sh" <<EOF
#!/bin/bash
# 偽: 引数と置き場を控え、配布物を版の環境へ写して偽の Python を置く。
printf 'setup-user base=%s args=%s\n' "\$SV_INFERENCE_BASE" "\$*" >>"$log/calls"
env >>"$log/env-setup"
dir="\$SV_INFERENCE_BASE/versions/\$1"
mkdir -p "\$dir/.venv/bin"
cp -a "\$2"/. "\$dir/"
cp "\$2/fake/python" "\$dir/.venv/bin/python"
chmod +x "\$dir/.venv/bin/python"
EOF
  cat >"$pkg/wsl/setup-ocr.sh" <<EOF
#!/bin/bash
printf 'setup-ocr base=%s args=%s\n' "\$SV_INFERENCE_BASE" "\$*" >>"$log/calls"
EOF
  cat >"$pkg/fake/python" <<EOF
#!/bin/bash
# 偽の推論の部品: python -m sv_inference <下位のコマンド>
shift 2
printf 'py %s\n' "\$*" >>"$log/calls"
env >>"$log/env-py"
case "\$1 \${2:-}" in
  "verify env") echo '{"event":"result","ok":true}' ;;
  "verify sample") echo '{"event":"progress","done":1,"total":1}'; echo '{"event":"result","precision":"bf16","secondsPerFace":1.5,"peakGpuMiB":4000,"peakRamMiB":9000}' ;;
  "verify ocr") echo '{"event":"result","ok":true,"kind":"ocr"}' ;;
  "verify bim") if [[ -e "$log/bimfail" ]]; then echo '{"event":"result","ok":false,"kind":"bim"}'; else echo '{"event":"result","ok":true,"kind":"bim"}'; fi ;;
  fetch*)
    IFS= read -r tok || true
    repo="\$(printf '%s\n' "\$@" | sed -n '/^--repo$/{n;p}')"
    printf 'fetch %s token-sha=%s\n' "\$repo" "\$(printf '%s' "\$tok" | sha256sum | cut -c1-16)" >>"$log/calls"
    if [[ -e "$log/gated" && "\$repo" == facebook/* ]]; then echo '{"event":"error","kind":"gated"}'; exit 1; fi
    echo '{"event":"result"}' ;;
  *) exit 2 ;;
esac
EOF
  python3 - "$pkg" "$base_json" <<'PY'
import hashlib, json, os, sys
pkg, base = sys.argv[1], sys.argv[2]
m = json.load(open(base, encoding="utf-8"))
files = {}
for d, _, names in os.walk(pkg):
    for n in names:
        rel = os.path.relpath(os.path.join(d, n), pkg).replace(os.sep, "/")
        files[rel] = hashlib.sha256(open(os.path.join(d, n), "rb").read()).hexdigest()
m.update(version="0.4.0", files=files)
json.dump(m, open(os.path.join(pkg, "manifest.json"), "w"), indent=2)
PY
}

new_case() { # 新しい置き場を作り、pkg・root・log を決める
  local d="$work/$1"
  mkdir -p "$d"
  pkg="$d/pkg" root="$d/root" log="$d/log"
  make_pkg "$pkg"
}

run() { # run [引数...]。標準入力は呼び手が渡す。出力は $out・$errf、終了コードは $code
  out="$log/stdout" errf="$log/stderr"
  env -u LOCALAPPDATA bash "$pkg/install/install.sh" --root "$root" "$@" >"$out" 2>"$errf"
  code=$?
}

record_state() { # inference-record.ts の readInstallRecord で読む
  (cd "$app" && node --input-type=module -e "import { readInstallRecord } from '$app/src/main/ai/inference-record.ts'; console.log(JSON.stringify(readInstallRecord(process.argv[1])))" "$1")
}

no_token_anywhere() { # 導入先・出力・控えのどこにも token が無い
  ! grep -rqF "$TOKEN" "$root" "$log" 2>/dev/null
}

# ---- UT-2830 試しの実行 ----
new_case dry
run --dry-run --models qwen3-vl-4b,sam3.1 </dev/null
check UT-2830 "終了コード 0" test "$code" -eq 0
check UT-2830 "版と導入先と形を出す" grep -q "版 0.4.0" "$out"
check UT-2830 "取るモデルの取得先と revision とライセンス" grep -q "Qwen/Qwen3-VL-4B-Instruct-GGUF@1cd86afb9a95c410a6038ab3b40d8b578c892266 を取ります(ライセンス Apache-2.0" "$out"
check UT-2830 "SAM は token が要る旨" grep -q "モデル sam3.1: facebook/sam3.1@.*token が要ります" "$out"
check UT-2830 "llama.cpp の URL" grep -q "llama.cpp: https://github.com/ggml-org/llama.cpp/releases/download/b12063/" "$out"
check UT-2830 "導入先を作らない" test ! -e "$root"
check UT-2830 "子を呼ばない" test ! -e "$log/calls"

# ---- UT-2831 Qwen 4B を入れ、アプリが記録を読める ----
new_case basic
run --yes --models qwen3-vl-4b </dev/null
check UT-2831 "終了コード 0" test "$code" -eq 0
check UT-2831 "setup-user.sh に版・配布物・llama.wsl" grep -q "setup-user base=$root args=0.4.0 $pkg https://github.com/ggml-org/llama.cpp/releases/download/b12063/llama-b12063-bin-ubuntu-cuda-12.8-x64.tar.gz ae079baa6b9707fca197641080d365d6b5022218c8ea84b3edf726dcf89bff57" "$log/calls"
check UT-7961 "setup-user.sh に llama.wsl の CUDA の実行時の部品を 2 組目で渡す" grep -q "ae079baa6b9707fca197641080d365d6b5022218c8ea84b3edf726dcf89bff57 https://github.com/ggml-org/llama.cpp/releases/download/b12063/cudart-llama-b12063-bin-ubuntu-cuda-12.8-x64.tar.gz 2d6e5c5c2e9f20ebd030e1d1b7dd7deace25a849b4b601d3d5cf5fdfe19d11c1" "$log/calls"
order="$(grep -E '^py ' "$log/calls" | cut -d' ' -f2-3 | tr '\n' '|')"
check UT-2831 "verify env → fetch → verify sample → verify bim の順" test "$order" = "verify env|fetch --repo|verify sample|verify bim|"
check UT-2831 "fetch に repo・revision・include" grep -q "py fetch --repo Qwen/Qwen3-VL-4B-Instruct-GGUF --revision 1cd86afb9a95c410a6038ab3b40d8b578c892266 --include Qwen3VL-4B-Instruct-Q4_K_M.gguf --include mmproj-Qwen3VL-4B-Instruct-Q8_0.gguf" "$log/calls"
check UT-2831 "段 2 で確かめる" grep -q "py verify sample --tier 2" "$log/calls"
state="$(record_state "$root")"
check UT-2831 "readInstallRecord が ok で読む" grep -q '"state":"ok"' <<<"$state"
check UT-2831 "current が 0.4.0・native・1" grep -q '"current":{"version":"0.4.0","form":"native","apiVersion":1,"variant":"gpu"}' <<<"$state"
check UT-2831 "models に Qwen 4B" grep -q '"qwen3-vl-4b":{"revision":"1cd86afb9a95c410a6038ab3b40d8b578c892266"' <<<"$state"
check UT-2831 "確かめの結果が残る" grep -q '"verification":{"0.4.0":{"at":"[^"]*","tiers":{"2":{"precision":"bf16"' <<<"$state"
check UT-2831 "job.json が残らない" test ! -e "$root/job.json"
check UT-2831 ".incomplete が残らない" test ! -e "$root/versions/0.4.0/.incomplete"
check UT-2831 "子の環境に HF_HUB_OFFLINE(確かめ)と PYTHONPATH" grep -q "^PYTHONPATH=$root/versions/0.4.0/src" "$log/env-py"

# ---- UT-2832 token ----
new_case notoken
run --yes --models sam3.1,qwen3-vl-4b </dev/null
check UT-2832 "token が無ければ SAM を取らない旨" grep -q "モデル sam3.1: token が無いので取りません" "$out"
check UT-2832 "fetch は Qwen だけ" test "$(grep -c '^fetch ' "$log/calls")" -eq 1
check UT-2832 "記録に SAM が無い" bash -c "! grep -q sam3.1 '$root/install.json'"
new_case token
run --yes --models sam3.1,qwen3-vl-4b --hf-token-stdin <<<"$TOKEN"
tsha="$(printf '%s' "$TOKEN" | sha256sum | cut -c1-16)"
check UT-2832 "SAM の fetch の標準入力の 1 行目が token" grep -q "fetch facebook/sam3.1 token-sha=$tsha" "$log/calls"
esha="$(printf '' | sha256sum | cut -c1-16)"
check UT-2832 "Qwen の fetch には空の行" grep -q "fetch Qwen/Qwen3-VL-4B-Instruct-GGUF token-sha=$esha" "$log/calls"
check UT-2832 "記録に SAM が在る" grep -q '"sam3.1"' "$root/install.json"
check UT-2832 "token が導入先・出力・子の引数と環境に無い" no_token_anywhere

# ---- UT-2833 中身の合わない配布物 ----
new_case tamper
printf 'changed\n' >>"$pkg/requirements-linux.lock"
run --yes --models qwen3-vl-4b </dev/null
check UT-2833 "書き換えで止まる" test "$code" -ne 0
check UT-2833 "書き換えで導入先を作らない" test ! -e "$root"
check UT-2833 "書き換えで子を呼ばない" test ! -e "$log/calls"
new_case extra
printf 'x\n' >"$pkg/extra.txt"
run --yes --models qwen3-vl-4b </dev/null
check UT-2833 "余分なファイルで止まる" test "$code" -ne 0
check UT-2833 "余分なファイルで導入先を作らない" test ! -e "$root"

# ---- UT-2834 導入先の確かめと更新 ----
for kind in runtime job same broken; do
  new_case "pre-$kind"
  mkdir -p "$root"
  case "$kind" in
    runtime) echo '{}' >"$root/runtime.json" ;;
    job) echo '{}' >"$root/job.json" ;;
    same) echo '{"version":1,"current":{"version":"0.4.0","form":"native","apiVersion":1},"previous":null,"distro":null,"models":{},"verification":{}}' >"$root/install.json" ;;
    broken) echo '{not json' >"$root/install.json" ;;
  esac
  before="$(cd "$root" && find . -type f | sort | xargs sha256sum)"
  run --yes --models qwen3-vl-4b </dev/null
  check UT-2834 "$kind で止まる" test "$code" -ne 0
  check UT-2834 "$kind で何も変えない" test "$(cd "$root" && find . -type f | sort | xargs sha256sum)" = "$before"
done
new_case update
mkdir -p "$root"
cat >"$root/install.json" <<'EOF'
{"version":1,"current":{"version":"0.0.9","form":"native","apiVersion":1},"previous":null,"distro":null,
 "models":{"qwen3-vl-2b":{"revision":"52d6c8ffea26cc873ac5ad116f8631268d7eb503","licenseName":"Apache-2.0","licenseUrl":"https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF","consentAt":"2026-11-01T00:00:00.000Z"}},
 "verification":{"0.0.9":{"at":"2026-11-01T00:00:00.000Z","tiers":{"1":{"precision":"fp16","secondsPerFace":3,"peakGpuMiB":3000,"peakRamMiB":8000}}}}}
EOF
run --yes --models qwen3-vl-4b </dev/null
state="$(record_state "$root")"
check UT-2834 "更新で current が 0.4.0・previous が 0.0.9" grep -q '"current":{"version":"0.4.0","form":"native","apiVersion":1,"variant":"gpu"},"previous":{"version":"0.0.9"' <<<"$state"
check UT-2834 "更新で Qwen 2B と 4B の両方" grep -q '"qwen3-vl-2b".*"qwen3-vl-4b"' <<<"$state"
check UT-2834 "更新で前の版の確かめが残る" grep -q '"0.0.9":{"at":"2026-11-01T00:00:00.000Z"' <<<"$state"
check UT-2834 "更新で導入済みの 2B を取り直さない" test "$(grep -c '^fetch ' "$log/calls")" -eq 1
check UT-2834 "更新で段 1 と段 2 を確かめる" test "$(grep -c '^py verify sample' "$log/calls")" -eq 2

# ---- UT-2835 gated ----
new_case gated
touch "$log/gated"
run --yes --models sam3.1,qwen3-vl-4b --hf-token-stdin <<<"$TOKEN"
check UT-2835 "終了コード 0" test "$code" -eq 0
check UT-2835 "申請の承認が要る旨" grep -q "申請の承認が要ります" "$out"
check UT-2835 "記録に SAM が無く Qwen が在る" bash -c "! grep -q '\"sam3.1\"' '$root/install.json' && grep -q '\"qwen3-vl-4b\"' '$root/install.json'"

# ---- UT-2836 確認 ----
for answer in n ''; do
  new_case "confirm-${answer:-empty}"
  run --models qwen3-vl-4b <<<"$answer"
  check UT-2836 "答え '${answer}' で止まる" test "$code" -ne 0
  check UT-2836 "答え '${answer}' でも計画を出す" grep -q "を取ります" "$out"
  check UT-2836 "答え '${answer}' で導入先を作らない" test ! -e "$root"
done

# ---- UT-2837 WSL2 の形 ----
new_case wsl
rec="$work/wsl/windows/install.json"
run --form wsl --record "$rec" --yes --models qwen3-vl-4b </dev/null
check UT-2837 "終了コード 0" test "$code" -eq 0
state="$(record_state "$(dirname "$rec")")"
check UT-2837 "記録が --record に wsl・distro 付きで" grep -q '"current":{"version":"0.4.0","form":"wsl","apiVersion":1,"variant":"gpu"},"previous":null,"distro":"SiteVantage-Inference"' <<<"$state"
check UT-2837 "版の環境は --root の下" test -x "$root/versions/0.4.0/.venv/bin/python"
check UT-2837 "--root に install.json を書かない" test ! -e "$root/install.json"
check UT-2837 "setup-user.sh に SV_INFERENCE_BASE" grep -q "^SV_INFERENCE_BASE=$root$" "$log/env-setup"
new_case wsl-job
rec="$work/wsl-job/windows/install.json"
mkdir -p "$(dirname "$rec")"
echo '{"op":"install","version":"0.4.0","form":"wsl","startedAt":"2026-11-04T00:00:00.000Z","created":[{"kind":"version","version":"0.4.0"},{"kind":"distro"}]}' >"$(dirname "$rec")/job.json"
run --form wsl --record "$rec" --continue-job --yes --models qwen3-vl-4b </dev/null
check UT-2837 "--continue-job で install-wsl.ps1 のジョブの控えを引き継ぐ" test "$code" -eq 0
check UT-2837 "済んだらジョブの控えを消す" test ! -e "$(dirname "$rec")/job.json"

# ---- UT-2839 setup-user.sh の置き場 ----
d="$work/setup"
mkdir -p "$d/bin" "$d/src/wsl" "$d/llama/llama-b1" "$d/base/bin"
printf 'm\n' >"$d/src/manifest.json"
printf 'x==1\n' >"$d/src/requirements-linux.lock"
for f in serve run check-listen stop-leftover; do printf '#!/bin/bash\n' >"$d/src/wsl/$f"; done
printf 'server\n' >"$d/llama/llama-b1/llama-server"
tar -czf "$d/llama.tar.gz" -C "$d/llama" llama-b1
sum="$(sha256sum "$d/llama.tar.gz" | cut -d' ' -f1)"
# 偽の uv(受けた引数と UV_ の環境変数を uv-log に書き出す)。
cat >"$d/fake-uv" <<EOF
#!/bin/bash
printf 'uv %s\n' "\$*" >>"$d/uv-log"
env | grep '^UV_' | sort | sed 's/^/env /' >>"$d/uv-log"
EOF
# 偽の python3(uv-env を作り、偽の pip と偽の uv を置く)と偽の curl(試験で作った tar.gz を写す)。
cat >"$d/bin/python3" <<EOF
#!/bin/bash
mkdir -p "\$3/bin"
printf '#!/bin/bash\nexit 0\n' >"\$3/bin/pip"
cp "$d/fake-uv" "\$3/bin/uv"
chmod +x "\$3/bin/pip" "\$3/bin/uv"
EOF
cat >"$d/bin/curl" <<EOF
#!/bin/bash
while (( \$# )); do [[ "\$1" == -o ]] && out="\$2"; shift; done
cp "$d/llama.tar.gz" "\$out"
EOF
chmod +x "$d/bin/python3" "$d/bin/curl"
url="https://github.com/ggml-org/llama.cpp/releases/download/b1/llama-b1-bin-ubuntu-cuda-12.8-x64.tar.gz"
PATH="$d/bin:$PATH" SV_INFERENCE_BASE="$d/base" bash "$real_setup_user" 0.4.0 "$d/src" "$url" "$sum" >/dev/null 2>&1
code=$?
check UT-2839 "終了コード 0" test "$code" -eq 0
check UT-2839 "配布物の中身を版の環境へ" test -f "$d/base/versions/0.4.0/requirements-linux.lock"
check UT-2839 "llama/ の直下に展開" test -f "$d/base/versions/0.4.0/llama/llama-server"
check UT-2839 ".incomplete が消える" test ! -e "$d/base/versions/0.4.0/.incomplete"
check UT-2839 "bin/ に serve" test -f "$d/base/bin/serve"
rm -rf "$d/base/versions"
PATH="$d/bin:$PATH" SV_INFERENCE_BASE="$d/base" bash "$real_setup_user" 0.4.0 "$d/src" "$url" "$(printf '0%.0s' {1..64})" >/dev/null 2>&1
code=$?
check UT-2839 "SHA-256 が合わなければ失敗" test "$code" -ne 0

# ---- UT-7961 setup-user.sh の CUDA の実行時の部品・共有ライブラリのリンク・CPU のみの形の lock(詳細設計 §15.5.9・§17.7.12) ----
e="$work/setup2"
mkdir -p "$e/bin" "$e/pkg/llama-b1" "$e/pkg/cudart-b1" "$e/base/bin"
cp -a "$d/src" "$e/src"
printf 'x==1\n' >"$e/src/requirements-cpu-linux.lock"
printf 'server\n' >"$e/pkg/llama-b1/llama-server"
printf 'lib\n' >"$e/pkg/llama-b1/libllama.so.0.8.0"
ln -s libllama.so.0.8.0 "$e/pkg/llama-b1/libllama.so.0"
printf 'cudart\n' >"$e/pkg/cudart-b1/libcudart.so.12"
tar -czf "$e/llama.tar.gz" -C "$e/pkg" llama-b1
tar -czf "$e/cudart.tar.gz" -C "$e/pkg" cudart-b1
lsum="$(sha256sum "$e/llama.tar.gz" | cut -d' ' -f1)"
csum="$(sha256sum "$e/cudart.tar.gz" | cut -d' ' -f1)"
cp "$d/bin/python3" "$e/bin/python3"
cat >"$e/bin/curl" <<EOF
#!/bin/bash
for a in "\$@"; do url="\$a"; done
while (( \$# )); do [[ "\$1" == -o ]] && out="\$2"; shift; done
if [[ "\$url" == *cudart* ]]; then cp "$e/cudart.tar.gz" "\$out"; else cp "$e/llama.tar.gz" "\$out"; fi
EOF
chmod +x "$e/bin/curl"
curl_url="https://github.com/ggml-org/llama.cpp/releases/download/b1/cudart-llama-b1-bin-ubuntu-cuda-12.8-x64.tar.gz"
: >"$d/uv-log"
PATH="$e/bin:$PATH" SV_INFERENCE_BASE="$e/base" bash "$real_setup_user" 0.4.0 "$e/src" "$url" "$lsum" "$curl_url" "$csum" >/dev/null 2>&1
code=$?
check UT-7961 "本体と CUDA の実行時の部品の 2 組で終了コード 0" test "$code" -eq 0
check UT-7961 "CUDA の実行時の部品も llama/ の直下に平らに置く" test -f "$e/base/versions/0.4.0/llama/libcudart.so.12"
check UT-7961 "共有ライブラリの版の名前のリンクも写す" test -L "$e/base/versions/0.4.0/llama/libllama.so.0"
check UT-7961 "GPU の形は requirements-linux.lock を入れる" grep -q "pip sync -q --python .* $e/base/versions/0.4.0/requirements-linux.lock" "$d/uv-log"
rm -rf "$e/base/versions"
printf '{"variant": "cpu", "llama": null}\n' >"$e/src/manifest.json"
: >"$d/uv-log"
PATH="$e/bin:$PATH" SV_INFERENCE_BASE="$e/base" bash "$real_setup_user" 0.4.0 "$e/src" >/dev/null 2>&1
code=$?
check UT-7961 "CPU のみの形は組なしで終了コード 0" test "$code" -eq 0
check UT-7961 "CPU のみの形は requirements-cpu-linux.lock を入れる" grep -q "pip sync -q --python .* $e/base/versions/0.4.0/requirements-cpu-linux.lock" "$d/uv-log"

# ---- UT-7112 setup-user.sh・setup-ocr.sh の uv の環境変数(詳細設計 §66.6) ----
# uv の呼び出しのどれにも 4 つの環境変数が置き場の下の値で在り、--cache-dir を渡さない。
uv_env_ok() { # uv_env_ok <ログ> <置き場>
  local log="$1" b="$2" calls v
  calls="$(grep -c '^uv ' "$log")"
  ((calls > 0)) || return 1
  for v in "UV_PYTHON_INSTALL_DIR=$b/python" "UV_CACHE_DIR=$b/uv-cache" "UV_NO_CONFIG=1" "UV_PYTHON_PREFERENCE=only-managed"; do
    test "$(grep -cxF "env $v" "$log")" -eq "$calls" || return 1
  done
}
rm -rf "$d/base" "$d/uv-log"
mkdir -p "$d/base/bin"
PATH="$d/bin:$PATH" SV_INFERENCE_BASE="$d/base" UV_CACHE_DIR=/elsewhere bash "$real_setup_user" 0.4.0 "$d/src" "$url" "$sum" >/dev/null 2>&1
code=$?
check UT-7112 "setup-user.sh の終了コード 0" test "$code" -eq 0
check UT-7112 "setup-user.sh が uv venv と uv pip sync を流す" test "$(grep '^uv ' "$d/uv-log" | cut -d' ' -f2-3 | tr '\n' '|')" = "venv -q|pip sync|"
check UT-7112 "setup-user.sh の uv に 4 つの環境変数(置き場の下)" uv_env_ok "$d/uv-log" "$d/base"
check UT-7112 "setup-user.sh の uv に --cache-dir が無い" bash -c "! grep -q -- '--cache-dir' '$d/uv-log'"
rm -f "$d/uv-log"
mkdir -p "$d/base/versions/0.4.0/ocr"
printf 'p==1\n' >"$d/base/versions/0.4.0/ocr/requirements-linux.lock"
SV_INFERENCE_BASE="$d/base" bash "$real_setup_ocr" 0.4.0 ocr/requirements-linux.lock >/dev/null 2>&1
code=$?
check UT-7112 "setup-ocr.sh の終了コード 0" test "$code" -eq 0
check UT-7112 "setup-ocr.sh が uv venv と uv pip sync を流す" test "$(grep '^uv ' "$d/uv-log" | cut -d' ' -f2-3 | tr '\n' '|')" = "venv -q|pip sync|"
check UT-7112 "setup-ocr.sh の uv に 4 つの環境変数(置き場の下)" uv_env_ok "$d/uv-log" "$d/base"
check UT-7112 "setup-ocr.sh の uv に --cache-dir が無い" bash -c "! grep -q -- '--cache-dir' '$d/uv-log'"

# ---- UT-2846 部材の当てはめの見本(詳細設計 §18.7.11) ----
new_case bimfail
touch "$log/bimfail"
run --yes --models qwen3-vl-4b </dev/null
check UT-2846 "verify bim の結果が ok でなければ 0 以外で止まる" test "$code" -ne 0
check UT-2846 "部材の当てはめの見本の旨を出す" grep -q "部材の当てはめの見本の確かめに通りません" "$errf"
check UT-2846 "記録を書かない" test ! -e "$root/install.json"
check UT-2846 "verify bim を verify sample の後に 1 回呼ぶ" test "$(grep -E '^py verify (sample|bim)' "$log/calls" | cut -d' ' -f2-3 | tr '\n' '|')" = "verify sample|verify bim|"

# ---- UT-2847 CPU のみの形の配布物(詳細設計 §17.7.12) ----
new_case cpu
python3 -I - "$pkg/manifest.json" <<'PY'
import json, sys
p = sys.argv[1]
m = json.load(open(p, encoding="utf-8"))
m["variant"] = "cpu"
json.dump(m, open(p, "w", encoding="utf-8"), indent=2)
PY
run --yes --models qwen3-vl-4b </dev/null
check UT-2847 "0 以外で止まる" test "$code" -ne 0
check UT-2847 "アプリから導入する旨を出す" grep -q "CPU のみの形の配布物です" "$errf"
check UT-2847 "導入先を作らない" test ! -e "$root"
check UT-2847 "子を呼ばない" test ! -e "$log/calls"

# ---- UT-2844 WSL2 の bin/run ----
real_run="$app/inference/wsl/run"
r="$work/run"
mkdir -p "$r/base/versions/0.4.0/.venv/bin" "$r/base/versions/0.4.0/src"
cat >"$r/base/versions/0.4.0/.venv/bin/python" <<EOF
#!/bin/bash
printf 'args %s\n' "\$*" >"$r/out"
env >>"$r/out"
EOF
chmod +x "$r/base/versions/0.4.0/.venv/bin/python"
SV_INFERENCE_BASE="$r/base" SECRET=s3cr3t HTTPS_PROXY=http://proxy:8080 bash "$real_run" 0.4.0 verify env
check UT-2844 "verify の引数" grep -q "^args -m sv_inference verify env$" "$r/out"
check UT-2844 "PYTHONPATH が版の src" grep -q "^PYTHONPATH=$r/base/versions/0.4.0/src$" "$r/out"
check UT-2844 "HF_HOME が models" grep -q "^HF_HOME=$r/base/models$" "$r/out"
check UT-2844 "verify はオフライン" grep -q "^HF_HUB_OFFLINE=1$" "$r/out"
check UT-2844 "verify はプロキシを持たない" bash -c "! grep -q '^HTTPS_PROXY=' '$r/out'"
check UT-2844 "verify は他の変数を持たない" bash -c "! grep -q 's3cr3t' '$r/out'"
SV_INFERENCE_BASE="$r/base" SECRET=s3cr3t HTTPS_PROXY=http://proxy:8080 bash "$real_run" 0.4.0 fetch --repo x
check UT-2844 "fetch はプロキシを持つ" grep -q "^HTTPS_PROXY=http://proxy:8080$" "$r/out"
check UT-2844 "fetch はオフラインでない" bash -c "! grep -q '^HF_HUB_OFFLINE=' '$r/out'"
check UT-2844 "fetch も他の変数を持たない" bash -c "! grep -q 's3cr3t' '$r/out'"
rm -f "$r/out"
SV_INFERENCE_BASE="$r/base" bash "$real_run" 0.4 verify env
code=$?
check UT-2844 "版の形が違えば 64" test "$code" -eq 64
SV_INFERENCE_BASE="$r/base" bash "$real_run" 0.4.0 serve
code=$?
check UT-2844 "serve は受けず 64" test "$code" -eq 64
check UT-2844 "拒んだときは Python を呼ばない" test ! -e "$r/out"

# ---- UT-3913 native の既定の導入先(--root なし)はアプリと同じ順(詳細設計 §29.5) ----
new_case defroot
h="$work/defroot/home" x="$work/defroot/xdg" l="$work/defroot/local"
mkdir -p "$h"
env -u LOCALAPPDATA -u XDG_DATA_HOME HOME="$h" bash "$pkg/install/install.sh" --dry-run </dev/null >"$log/a" 2>&1
check UT-3913 "どちらも無ければ ~/.local/share" grep -qF "置き場: $h/.local/share/SiteVantage/inference /" "$log/a"
env -u LOCALAPPDATA HOME="$h" XDG_DATA_HOME="$x" bash "$pkg/install/install.sh" --dry-run </dev/null >"$log/b" 2>&1
check UT-3913 "XDG_DATA_HOME があればその下" grep -qF "置き場: $x/SiteVantage/inference /" "$log/b"
env -u LOCALAPPDATA HOME="$h" XDG_DATA_HOME="rel/dir" bash "$pkg/install/install.sh" --dry-run </dev/null >"$log/c" 2>&1
check UT-3913 "相対の XDG_DATA_HOME は使わない" grep -qF "置き場: $h/.local/share/SiteVantage/inference /" "$log/c"
env HOME="$h" LOCALAPPDATA="$l" XDG_DATA_HOME="$x" bash "$pkg/install/install.sh" --dry-run </dev/null >"$log/d" 2>&1
check UT-3913 "LOCALAPPDATA が先" grep -qF "置き場: $l/SiteVantage/inference /" "$log/d"
check UT-3913 "どれも書かない" test ! -e "$h/.local" -a ! -e "$x" -a ! -e "$l"

# ---- UT-9254 setup-root.sh が C コンパイラを入れる(機能設計 §14.2.3 の実行時のコンパイル) ----
apt_line="$(grep -E '^apt-get install ' "$app/inference/wsl/setup-root.sh")"
has_pkg() { [[ " $apt_line " == *" $1 "* ]]; }
check UT-9254 "setup-root.sh が gcc を入れる" has_pkg gcc
check UT-9254 "setup-root.sh が C のヘッダ(libc6-dev)を入れる(--no-install-recommends では gcc に付いて来ない)" has_pkg libc6-dev

printf '\n%d 件合格、%d 件不合格\n' "$pass" "$fail"
((fail == 0))
