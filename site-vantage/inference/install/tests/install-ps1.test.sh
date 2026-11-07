#!/bin/bash
# install.ps1・install-wsl.ps1・common.ps1 の試験(test-unit/ai-label-bundle.yml の UT-2838、test-unit/python-env.yml の UT-7113。詳細設計 §15.5.7・§66.6)。
# pwsh があれば構文を解析し、偽の配布物で install.ps1 -DryRun を流して計画を照合する。無ければ字句の確かめだけを行う
# (括弧の対応・引数の名前・token を環境変数やファイルへ書く式が無いこと・install-wsl.ps1 が install.sh を呼ぶこと)。外へ通信しない。
# 使い方: bash inference/install/tests/install-ps1.test.sh(site-vantage/ から。npm run test:install-scripts)
set -uo pipefail

dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
app="$(cd "$dir/../.." && pwd)"
pass=0
fail=0
ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
ng() { fail=$((fail + 1)); printf 'FAIL %s: %s\n' "$1" "$2"; }
check() {
  local what="$1"
  shift
  if "$@"; then ok "UT-2838: $what"; else ng UT-2838 "$what"; fi
}

# PowerShell の字句を読み、文字列とコメントの外の括弧の対応を確かめる(here-string・'' と ` のエスケープを扱う)。
balanced() {
  python3 -I - "$1" <<'PY'
import sys
s = open(sys.argv[1], encoding="utf-8").read()
i, n, stack = 0, len(s), []
pairs = {")": "(", "}": "{", "]": "["}
while i < n:
    c = s[i]
    if s.startswith("<#", i):
        j = s.find("#>", i + 2); i = n if j < 0 else j + 2; continue
    if c == "#":
        j = s.find("\n", i); i = n if j < 0 else j; continue
    if s.startswith("@'", i) or s.startswith('@"', i):
        q = s[i + 1]; j = s.find("\n" + q + "@", i + 2)
        if j < 0: sys.exit(2)
        i = j + 3; continue
    if c == "'":
        i += 1
        while i < n:
            if s[i] == "'" and i + 1 < n and s[i + 1] == "'": i += 2; continue
            if s[i] == "'": break
            i += 1
        i += 1; continue
    if c == '"':
        i += 1
        while i < n and s[i] != '"':
            i += 2 if s[i] == "`" else 1
        i += 1; continue
    if c == "`":
        i += 2; continue
    if c in "({[":
        stack.append(c)
    elif c in ")}]":
        if not stack or stack.pop() != pairs[c]: sys.exit(1)
    i += 1
sys.exit(0 if not stack else 1)
PY
}

for f in install.ps1 install-wsl.ps1 common.ps1; do
  check "$f の括弧が対応する" balanced "$dir/$f"
  # token を環境変数・ファイル・画面へ出す式が無い。
  check "$f に HF_TOKEN が無い" bash -c "! grep -q 'HF_TOKEN' '$dir/$f'"
  check "$f で token を環境変数やファイルや画面へ書かない" bash -c "! grep -iE '\\\$token' '$dir/$f' | grep -qiE 'env:|Set-Content|Add-Content|Out-File|WriteAllText|Write-Host|Write-Say|Write-Output|Start-Transcript|--hf-token '"
done
for f in install.ps1 install-wsl.ps1; do
  for p in Models Ocr HfTokenStdin Root Yes DryRun; do
    check "$f が引数 $p を持つ" grep -qE "^\s*\[(string|switch)\]\\\$$p\b" "$dir/$f"
  done
  check "$f が common.ps1 を読み込む" grep -q "\. (Join-Path \$PSScriptRoot 'common.ps1')" "$dir/$f"
  check "$f の token は Read-HfToken で受ける" grep -q 'Read-HfToken' "$dir/$f"
done
check "install-wsl.ps1 が install.sh を呼ぶ" grep -q "install\\\\install.sh" "$dir/install-wsl.ps1"
check "install-wsl.ps1 が setup-root.sh を流す" grep -q "wsl\\\\setup-root.sh" "$dir/install-wsl.ps1"
check "common.ps1 が画面に出さない入力で token を訊く" grep -q 'Read-Host -AsSecureString' "$dir/common.ps1"
check "install.ps1 の子の環境は許した変数だけ" grep -q 'EnvironmentVariables.Clear()' "$dir/install.ps1"
check "install.ps1 が段ごとの見本の後に verify bim を流す" grep -q "Invoke-Sidecar @('verify', 'bim')" "$dir/install.ps1"
check "install.ps1 が記録の current に variant gpu を書く" grep -q "variant = 'gpu'" "$dir/install.ps1"
check "common.ps1 が CPU のみの形の配布物を拒む" grep -q "CPU のみの形の配布物です" "$dir/common.ps1"
# UT-7961 llama.native の CUDA の実行時の部品を取って SHA-256 を確かめ、本体と同じ llama\ へ展開する(詳細設計 §15.5.9)。
if grep -qF "Get-Verified \$cudart['url'] \$cudart['sha256'] \$runtime" "$dir/install.ps1" && grep -qF -- "-x -f \$runtime -C \$llamaDir" "$dir/install.ps1"; then
  ok "UT-7961: install.ps1 が CUDA の実行時の部品を取って llama\\ へ展開する"
else
  ng UT-7961 "install.ps1 が CUDA の実行時の部品を取って llama\\ へ展開する"
fi

# ---- UT-7113 install.ps1 の uv の環境変数(詳細設計 §66.6) ----
check7113() {
  local what="$1"
  shift
  if "$@"; then ok "UT-7113: $what"; else ng UT-7113 "$what"; fi
}
ps1="$dir/install.ps1"
first_uv="$(grep -n '& uv venv' "$ps1" | head -1 | cut -d: -f1)"
for e in "UV_PYTHON_INSTALL_DIR = Join-Path \$Root 'python'" "UV_CACHE_DIR = \$uvCache" "UV_NO_CONFIG = '1'" "UV_PYTHON_PREFERENCE = 'only-managed'"; do
  at="$(grep -nF "\$env:$e" "$ps1" | head -1 | cut -d: -f1)"
  check7113 "uv venv の前に \$env:$e" test -n "$at" -a -n "$first_uv" -a "${at:-0}" -lt "${first_uv:-0}"
done
check7113 "uv-cache は導入先の下" grep -qF "\$uvCache = Join-Path \$Root 'uv-cache'" "$ps1"
check7113 "uv venv が版の環境と OCR の環境の 2 つ" test "$(grep -cE '^\s*& uv venv --python 3\.12 ' "$ps1")" -eq 2
check7113 "uv pip sync が版の環境と OCR の環境の 2 つ" test "$(grep -cE '^\s*& uv pip sync ' "$ps1")" -eq 2
check7113 "uv の行に --cache-dir が無い" bash -c "! grep -E '& uv ' '$ps1' | grep -q -- '--cache-dir'"
check7113 "uv はパスを付けず PATH の uv を呼ぶ" bash -c "! grep -E '&.*[\\\\/]uv(\\.exe)?' '$ps1' | grep -q ."

if command -v pwsh >/dev/null 2>&1; then
  for f in install.ps1 install-wsl.ps1 common.ps1; do
    out="$(pwsh -NoProfile -NonInteractive -Command "\$e=\$null; [void][System.Management.Automation.Language.Parser]::ParseFile('$dir/$f',[ref]\$null,[ref]\$e); \$e.Count")"
    check "$f の構文の誤りが 0(pwsh)" test "$out" = 0
  done
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  mkdir -p "$work/pkg/install" "$work/pkg/src"
  cp "$dir/install.ps1" "$dir/common.ps1" "$work/pkg/install/"
  printf 'x\n' >"$work/pkg/src/a.py"
  python3 -I - "$work/pkg" "$app/inference/manifest-base.json" <<'PY'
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
  plan="$(pwsh -NoProfile -NonInteractive -File "$work/pkg/install/install.ps1" -Models qwen3-vl-4b,sam3.1 -Root "$work/root" -DryRun 2>&1)"
  check "-DryRun が版を出す(pwsh)" grep -q "版 0.4.0" <<<"$plan"
  check "-DryRun が Qwen 4B の計画を出す(pwsh)" grep -q "Qwen/Qwen3-VL-4B-Instruct-GGUF@1cd86afb9a95c410a6038ab3b40d8b578c892266 を取ります" <<<"$plan"
  check "-DryRun が SAM に token が要る旨を出す(pwsh)" grep -q "token が要ります" <<<"$plan"
  check "-DryRun が導入先を作らない(pwsh)" test ! -e "$work/root"
else
  printf 'skip UT-2838: pwsh が無いので構文の解析と -DryRun は流しません(字句の確かめだけ)\n'
fi

printf '\n%d 件合格、%d 件不合格\n' "$pass" "$fail"
((fail == 0))
