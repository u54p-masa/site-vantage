#!/bin/bash
# SiteVantage の推論の部品を、アプリの外から入れる(詳細設計 §15.5.7、機能設計 §14.2.8)。
# WSL2 の専用のディストリビューション SiteVantage-Inference の中(install-wsl.ps1 が呼ぶ)か、Linux で流す。
# アプリと同じ導入先・同じ導入の記録(install.json)の形で入れるので、入れた後はアプリが導入済みとして扱う。
# 版の環境は配布物の wsl/setup-user.sh(と wsl/setup-ocr.sh)、確かめとモデルの取得は推論の部品の下位のコマンド
# (python -m sv_inference verify・fetch)を呼んで行い、同じ処理をここに持たない。
#
# 使い方: install.sh [--models <ID,...>] [--ocr] [--hf-token-stdin] [--root <置き場>] [--form native|wsl]
#                    [--record <install.json のパス>] [--continue-job] [--yes] [--dry-run]
#   --models          取るモデルの ID(配布物の manifest.json の models の id)。書いた ID は、計画に出すライセンスへの同意とみなす。
#                     無ければ対話でモデルごとに訊く(--yes だけのときはモデルを取らない)。
#   --ocr             プレートの読み取りの OCR の環境とモデルも入れる。
#   --hf-token-stdin  Hugging Face の token を標準入力の 1 行目から読む(申請の要るモデル SAM 3.1 を取るとき)。
#                     無ければ、申請の要るモデルを取るときだけ画面に出さない入力で訊く。空なら申請の要るモデルを取らない。
#   --root            版の環境とモデルの置き場。既定は native が $LOCALAPPDATA か ${XDG_DATA_HOME:-$HOME/.local/share} の下の SiteVantage/inference、
#                     wsl が /home/sv/inference。
#   --form            記録に書く形(既定 native)。wsl は --record が要る(Windows 側の導入先の install.json)。
#   --continue-job    install-wsl.ps1 が書いた同じ版・同じ形のジョブの控え(job.json)を引き継ぐ。
#   --yes             続けるかの確認を省く。
#   --dry-run         何をするかを出すだけで、何も書かず、通信もしない。
# token は変数にだけ持ち、取得のコマンドの標準入力へ渡すだけで、ファイル・環境変数・コマンド行・ログに書かない。
# 終了コード: 0 は済んだ(試しの実行を含む)、1 は止めた・失敗した、64 は引数の誤り。
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pkg="$(cd "$here/.." && pwd)"
models_arg="" ocr=0 token_stdin=0 root="" form=native record="" continue_job=0 yes=0 dry=0
DISTRO=SiteVantage-Inference

say() { printf '%s\n' "$*"; }
die() {
  printf 'install.sh: %s\n' "$1" >&2
  exit "${2:-1}"
}

while (($#)); do
  case "$1" in
    --models) models_arg="${2:-}"; shift 2 || die "--models に値がありません" 64 ;;
    --ocr) ocr=1; shift ;;
    --hf-token-stdin) token_stdin=1; shift ;;
    --root) root="${2:-}"; shift 2 || die "--root に値がありません" 64 ;;
    --form) form="${2:-}"; shift 2 || die "--form に値がありません" 64 ;;
    --record) record="${2:-}"; shift 2 || die "--record に値がありません" 64 ;;
    --continue-job) continue_job=1; shift ;;
    --yes) yes=1; shift ;;
    --dry-run) dry=1; shift ;;
    -h | --help) sed -n '2,24p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "知らない引数です: $1" 64 ;;
  esac
done
[[ "$form" == native || "$form" == wsl ]] || die "--form は native か wsl です" 64
[[ "$models_arg" =~ ^[A-Za-z0-9._,-]*$ ]] || die "--models の ID の形が違います" 64
command -v python3 >/dev/null || die "python3 が要ります"

# manifest.json・install.json・job.json の読み書き(標準ライブラリだけ。形は詳細設計 §15.5.1・§15.5.2)。
read -r -d '' PYHELP <<'PY' || true
import hashlib, json, os, sys, datetime
cmd, args = sys.argv[1], sys.argv[2:]
def load(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)
def manifest(pkg):
    return load(os.path.join(pkg, "manifest.json"))
def write_atomic(path, value):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, path)
def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
if cmd == "verify":
    pkg = args[0]
    files = manifest(pkg).get("files") or {}
    present = []
    for d, dirs, names in os.walk(pkg):
        for n in names:
            rel = os.path.relpath(os.path.join(d, n), pkg).replace(os.sep, "/")
            if rel in ("manifest.json", ".incomplete"):
                continue
            if os.path.islink(os.path.join(d, n)):
                sys.exit(3)
            present.append(rel)
    if sorted(present) != sorted(files):
        sys.exit(3)
    for rel, want in files.items():
        h = hashlib.sha256()
        with open(os.path.join(pkg, *rel.split("/")), "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        if h.hexdigest() != want:
            sys.exit(3)
elif cmd == "field":
    m = manifest(args[0])
    key = args[1]
    if key == "llama-wsl":
        # 本体と CUDA の実行時の部品の URL と SHA-256 の組(詳細設計 §15.5.9)。
        l = (m.get("llama") or {}).get("wsl")
        c = None if l is None else l.get("cudart")
        print("" if l is None else " ".join([l["url"], l["sha256"]] + ([] if c is None else [c["url"], c["sha256"]])))
    elif key == "ocr-lock-wsl":
        print(((m.get("ocr") or {}).get("requirements") or {}).get("wsl", ""))
    elif key == "variant":
        print(m.get("variant") or "gpu")
    else:
        print(m[key])
elif cmd == "models":
    # 一覧: ID<TAB>repo<TAB>revision<TAB>ライセンス<TAB>原文<TAB>gated<TAB>大きさ<TAB>kind<TAB>include(空白区切り)
    for r in manifest(args[0]).get("models", []):
        print("\t".join([r["id"], r["repo"], r["revision"], r["licenseName"], r["licenseUrl"], "1" if r["gated"] else "0",
                         str(r["sizeBytes"]), r.get("kind") or "-", " ".join(r.get("include") or [])]))
elif cmd == "tiers":
    # 段の番号のうち、qwen が have(カンマ区切り)にあるもの。
    have = set(filter(None, args[1].split(",")))
    for t in sorted(manifest(args[0]).get("tiers", []), key=lambda t: t["tier"]):
        if t["qwen"] in have:
            print(t["tier"])
elif cmd == "record-state":
    path, version = args
    if not os.path.exists(path):
        print("missing"); sys.exit(0)
    try:
        r = load(path)
        cur, prev = r["current"], r.get("previous")
        assert r.get("version") == 1 and isinstance(cur, dict) and isinstance(r.get("models"), dict)
    except Exception:
        print("broken"); sys.exit(0)
    if cur.get("version") == version or (isinstance(prev, dict) and prev.get("version") == version):
        print("same")
    else:
        print("update " + str(cur.get("version")))
elif cmd == "have":
    # 記録に在り、配布物の revision と同じモデルの ID(カンマ区切り)。
    path, pkg = args
    rows = {m["id"]: m["revision"] for m in manifest(pkg).get("models", [])}
    try:
        got = load(path).get("models") or {}
    except Exception:
        got = {}
    print(",".join(i for i, v in got.items() if rows.get(i) == (v or {}).get("revision")))
elif cmd == "job-check":
    path, version, form = args
    try:
        j = load(path)
        ok = j.get("version") == version and j.get("form") == form and j.get("op") in ("install", "update")
    except Exception:
        ok = False
    sys.exit(0 if ok else 3)
elif cmd == "job-write":
    path, op, version, form = args[:4]
    created = [{"kind": "version", "version": version}]
    if os.path.exists(path):
        created = load(path).get("created") or created
    write_atomic(path, {"op": op, "version": version, "form": form, "startedAt": now(), "created": created})
elif cmd == "job-add":
    path, item = args
    j = load(path)
    it = json.loads(item)
    if it not in j["created"]:
        j["created"].append(it)
    write_atomic(path, j)
elif cmd == "event":
    # 子の標準出力(ファイル)から、最後の result の行の JSON か、最初の error の kind を出す(1 行 4 KiB まで)。
    kind, res = None, None
    with open(args[0], encoding="utf-8", errors="replace") as f:
        for line in f:
            if len(line.encode()) > 4097:
                continue
            try:
                v = json.loads(line)
            except Exception:
                continue
            if not isinstance(v, dict):
                continue
            if v.get("event") == "error" and kind is None and isinstance(v.get("kind"), str):
                kind = v["kind"]
            if v.get("event") == "result":
                res = v
    if kind is not None:
        print("error " + kind)
    elif res is not None:
        print("result " + json.dumps(res, separators=(",", ":")))
    else:
        print("none")
elif cmd == "record-write":
    path, pkg, version, form, fetched, verification, ocr = args
    m = manifest(pkg)
    rows = {r["id"]: r for r in m["models"]}
    before = load(path) if os.path.exists(path) else None
    at = now()
    models = dict((before or {}).get("models") or {})
    for i in filter(None, fetched.split(",")):
        r = rows[i]
        models[i] = {"revision": r["revision"], "licenseName": r["licenseName"], "licenseUrl": r["licenseUrl"], "consentAt": at}
    tiers = {}
    for line in filter(None, verification.split("\n")):
        tier, value = line.split(" ", 1)
        v = json.loads(value)
        tiers[tier] = {k: v[k] for k in ("precision", "secondsPerFace", "peakGpuMiB", "peakRamMiB")}
    ver = dict((before or {}).get("verification") or {})
    ver[version] = {"at": at, "tiers": tiers}
    ocr_ids = (m.get("ocr") or {}).get("models") or []
    record = {
        "version": 1,
        "current": {"version": version, "form": form, "apiVersion": m["apiVersion"], "variant": "gpu"},
        "previous": before["current"] if before else None,
        "distro": "SiteVantage-Inference" if form == "wsl" or (before or {}).get("distro") == "SiteVantage-Inference" else None,
        "models": models,
        "verification": ver,
        "ocr": {"version": version, "models": ocr_ids} if ocr == "1" else (before or {}).get("ocr"),
    }
    write_atomic(path, record)
else:
    sys.exit(64)
PY
py() { python3 -I -c "$PYHELP" "$@"; }

# ---- 1. 配布物の確かめ ----
[[ -f "$pkg/manifest.json" ]] || die "配布物の manifest.json がありません: $pkg"
py verify "$pkg" || die "配布物の中身が manifest.json のハッシュの一覧と合いません(配布物を展開し直してください)"
version="$(py field "$pkg" version)"
[[ "$version" =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]] || die "配布物の版の形が違います"
# CPU のみの形の配布物(詳細設計 §17.7.12)はアプリの設定から導入する(このスクリプトは GPU を使う形だけを入れる)。
[[ "$(py field "$pkg" variant)" == gpu ]] || die "CPU のみの形の配布物です。アプリの設定の「推論の部品」から導入してください"

# ---- 2. 導入先の確かめ ----
if [[ "$form" == native ]]; then
  # 既定はアプリと同じ順(詳細設計 §29.5): LOCALAPPDATA、XDG_DATA_HOME(絶対パスのときだけ)、~/.local/share。
  if [[ -n "${LOCALAPPDATA:-}" ]]; then
    default_base="$LOCALAPPDATA/SiteVantage/inference"
  elif [[ "${XDG_DATA_HOME:-}" == /* ]]; then
    default_base="$XDG_DATA_HOME/SiteVantage/inference"
  else
    default_base="$HOME/.local/share/SiteVantage/inference"
  fi
  base="${root:-$default_base}"
  record="${record:-$base/install.json}"
else
  base="${root:-/home/sv/inference}"
  [[ -n "$record" ]] || die "--form wsl には --record(Windows 側の導入先の install.json)が要ります" 64
fi
recdir="$(dirname "$record")"
[[ ! -e "$recdir/runtime.json" ]] || die "推論の部品が動いています。アプリを閉じてから流してください"
if [[ -e "$recdir/job.json" ]]; then
  if ((continue_job)) && py job-check "$recdir/job.json" "$version" "$form"; then :; else
    die "アプリの導入のジョブか、途中で止まった導入があります。アプリの設定の「推論の部品」を一度開いて片付けてから流してください"
  fi
fi
state="$(py record-state "$record" "$version")"
case "$state" in
  missing) op=install ;;
  update*) op=update ;;
  same) die "版 $version はもう導入されています(今の版か 1 つ前の版)" ;;
  *) die "導入の記録 $record を読めません。アプリの設定から取り除いてから流してください" ;;
esac
have="$(py have "$record" "$pkg")"

# ---- モデルの選び方 ----
declare -a rows=()
while IFS= read -r line; do rows+=("$line"); done < <(py models "$pkg")
declare -A chosen=()
if [[ -n "$models_arg" ]]; then
  IFS=',' read -r -a want <<<"$models_arg"
  for id in "${want[@]}"; do
    [[ -n "$id" ]] || continue
    found=0
    for r in "${rows[@]}"; do
      IFS=$'\t' read -r rid _ _ _ _ _ _ kind _ <<<"$r"
      [[ "$rid" == "$id" && "$kind" == - ]] && found=1
    done
    ((found)) || die "配布物に無いモデルの ID です: $id(OCR のモデルは --ocr で入れます)" 64
    chosen["$id"]=1
  done
elif ((!yes && !dry)); then
  for r in "${rows[@]}"; do
    IFS=$'\t' read -r rid repo rev lic url gated size kind _ <<<"$r"
    [[ "$kind" == - && ",$have," != *",$rid,"* ]] || continue
    printf '%s(%s、%s、%.1f GB)を取りますか。ライセンス %s(%s)に同意したことになります [y/N] ' "$rid" "$repo" "${rev:0:12}" "$(awk "BEGIN{print $size/1073741824}")" "$lic" "$url"
    ans=""
    read -r ans || true
    [[ "$ans" =~ ^[yY] ]] && chosen["$rid"]=1
  done
fi
if ((ocr)); then
  for r in "${rows[@]}"; do
    IFS=$'\t' read -r rid _ _ _ _ _ _ kind _ <<<"$r"
    [[ "$kind" == ocr ]] && chosen["$rid"]=1
  done
fi

# ---- token(申請の要るモデルを選んだときだけ。試しの実行では読まない) ----
token=""
need_token=0
for r in "${rows[@]}"; do
  IFS=$'\t' read -r rid _ _ _ _ gated _ _ _ <<<"$r"
  [[ -n "${chosen[$rid]:-}" && "$gated" == 1 ]] && need_token=1
done
if ((need_token && !dry)); then
  if ((token_stdin)); then
    IFS= read -r token || true
  elif [[ -t 0 ]]; then
    IFS= read -r -s -p "Hugging Face の token(申請が承認されたアカウントのもの。空なら申請の要るモデルを取りません): " token || true
    printf '\n'
  fi
  token="${token%$'\r'}"
  [[ -z "$token" || "$token" =~ ^[A-Za-z0-9_-]{8,256}$ ]] || die "token の形が違います(8〜256 字の英数字・_・-)"
fi

# ---- 3. 計画 ----
say "== SiteVantage の推論の部品の導入(${op})"
say "配布物: $pkg(版 $version)"
say "形: $form / 版の環境とモデルの置き場: $base / 記録: $record"
if [[ "$op" == update ]]; then say "更新: 今の版 ${state#update } を 1 つ前の版にします"; fi
llama="$(py field "$pkg" llama-wsl)"
read -r -a llama_args <<<"$llama"
((${#llama_args[@]} == 2 || ${#llama_args[@]} == 4)) || llama_args=()
if ((${#llama_args[@]} >= 2)); then say "llama.cpp: ${llama_args[0]}(SHA-256 ${llama_args[1]})"; fi
if ((${#llama_args[@]} == 4)); then say "llama.cpp の CUDA の実行時の部品: ${llama_args[2]}(SHA-256 ${llama_args[3]})"; fi
say "Python の環境: uv で Python 3.12 と requirements-linux.lock を入れます(PyTorch の CUDA 版を含み、数 GB を取ります)"
skipped_gated=()
fetch_ids=()
for r in "${rows[@]}"; do
  IFS=$'\t' read -r rid repo rev lic url gated size kind _ <<<"$r"
  [[ -n "${chosen[$rid]:-}" ]] || continue
  if [[ ",$have," == *",$rid,"* ]]; then
    say "モデル $rid: 導入済み(同じ revision)なので取りません"
    continue
  fi
  if [[ "$gated" == 1 ]]; then
    if ((dry)); then
      say "モデル $rid: $repo@$rev($lic $url)。申請の要るモデルで、取るときに同意と Hugging Face の token が要ります(試しの実行では token を読みません)"
      continue
    elif [[ -z "$token" ]]; then
      say "モデル $rid: token が無いので取りません(申請の要るモデル。$url)"
      skipped_gated+=("$rid")
      continue
    fi
  fi
  say "モデル $rid: $repo@$rev を取ります(ライセンス $lic $url、$(awk "BEGIN{printf \"%.1f\", $size/1073741824}") GB)"
  fetch_ids+=("$rid")
done
((${#fetch_ids[@]} > 0)) || say "モデル: 取りません"
((ocr)) && say "OCR: OCR の環境($(py field "$pkg" ocr-lock-wsl))を作ります"
if ((dry)); then
  say "(試しの実行のため、ここで終わります。何も書いていません)"
  exit 0
fi
if ((!yes)); then
  printf '続けますか [y/N] '
  ans=""
  read -r ans || true
  [[ "$ans" =~ ^[yY] ]] || die "やめました。何も変えていません"
fi

# ---- 4. ジョブの控えと版の環境 ----
dir="$base/versions/$version"
mkdir -p "$base/bin" "$base/versions" "$base/models" "$recdir"
py job-write "$recdir/job.json" "$op" "$version" "$form"
SV_INFERENCE_BASE="$base" bash "$pkg/wsl/setup-user.sh" "$version" "$pkg" "${llama_args[@]}" || die "版の環境を作れません(wsl/setup-user.sh)"
# 記録を書くまでは作りかけの印を置く(アプリの未完の片付けの対象。詳細設計 §15.5.4)。
touch "$dir/.incomplete"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# 推論の部品の下位のコマンド。環境は許した変数だけで作る(詳細設計 §15.3.1)。$1 が offline なら取得の機能を止め、online ならプロキシの変数を写す。
sidecar() {
  local mode="$1"
  shift
  local extra=() v
  if [[ "$mode" == offline ]]; then
    extra=(HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1)
  else
    # 取得はプロキシの環境変数だけを写す(token は渡さない)。
    for v in HTTPS_PROXY HTTP_PROXY NO_PROXY https_proxy http_proxy no_proxy; do
      [[ -n "${!v:-}" ]] && extra+=("$v=${!v}")
    done
  fi
  env -i HOME="$HOME" PATH="$dir/.venv/bin:/usr/local/bin:/usr/bin:/bin" TMP=/tmp TEMP=/tmp HF_HOME="$base/models" \
    HF_HUB_DISABLE_TELEMETRY=1 PYTHONUNBUFFERED=1 PYTHONPATH="$dir/src" "${extra[@]}" \
    "$dir/.venv/bin/python" -m sv_inference "$@"
}
# 子を流して結果の行を返す(error <kind> / result <JSON> / none)。標準エラーは捨てる。
run_sidecar() {
  local mode="$1" input="$2"
  shift 2
  local out="$tmp/out" code=0
  printf '%s\n' "$input" | sidecar "$mode" "$@" >"$out" 2>/dev/null || code=$?
  local ev
  ev="$(py event "$out")"
  rm -f "$out"
  if [[ "$ev" == none && $code -ne 0 ]]; then ev="error failed"; fi
  printf '%s\n' "$ev"
}

# ---- 5. 版の環境の確かめと OCR の環境 ----
ev="$(run_sidecar offline "" verify env)"
[[ "$ev" != error* ]] || die "版の環境の確かめに通りません(${ev#error })。Windows では install-wsl.ps1 で WSL2 の形を試してください"
if ((ocr)); then
  SV_INFERENCE_BASE="$base" bash "$pkg/wsl/setup-ocr.sh" "$version" "$(py field "$pkg" ocr-lock-wsl)" || die "OCR の環境を作れません(wsl/setup-ocr.sh)"
fi

# ---- 6. モデルの取得と見本の確かめ ----
fetched=()
for id in "${fetch_ids[@]}"; do
  for r in "${rows[@]}"; do
    IFS=$'\t' read -r rid repo rev _ _ gated _ _ include <<<"$r"
    [[ "$rid" == "$id" ]] || continue
    py job-add "$recdir/job.json" "{\"kind\":\"model\",\"id\":\"$rid\",\"repo\":\"$repo\"}"
    args=(fetch --repo "$repo" --revision "$rev")
    for name in $include; do args+=(--include "$name"); done
    say "取得: $rid"
    if [[ "$gated" == 1 ]]; then ev="$(run_sidecar online "$token" "${args[@]}")"; else ev="$(run_sidecar online "" "${args[@]}")"; fi
    if [[ "$ev" == "error gated" && "$gated" == 1 ]]; then
      say "モデル $rid: 申請の承認が要ります。Hugging Face で利用を申請し、承認された後に流し直してください。ほかのモデルは続けます"
      skipped_gated+=("$rid")
      continue
    fi
    [[ "$ev" != error* ]] || die "モデル $rid を取れません(${ev#error })"
    fetched+=("$rid")
  done
done
token=""
unset token

all="$have"
for id in "${fetched[@]}"; do all="$all,$id"; done
verification=""
while IFS= read -r tier; do
  [[ -n "$tier" ]] || continue
  say "見本で確かめます: 段 $tier"
  ev="$(run_sidecar offline "" verify sample --tier "$tier")"
  [[ "$ev" == result* ]] || die "見本の確かめに通りません(段 $tier: ${ev#error })"
  verification+="$tier ${ev#result }"$'\n'
done < <(py tiers "$pkg" "$all")
# 部材の当てはめの見本(詳細設計 §18.7.11)。段ごとの見本の後に 1 回流す。
say "部材の当てはめの見本で確かめます"
ev="$(run_sidecar offline "" verify bim)"
[[ "$ev" == result* && "$ev" == *'"ok":true'* ]] || die "部材の当てはめの見本の確かめに通りません(${ev#error })"
if ((ocr)); then
  ev="$(run_sidecar offline "" verify ocr)"
  [[ "$ev" == result* ]] || die "OCR の見本の確かめに通りません(${ev#error })"
fi

# ---- 7. 記録 ----
fetched_csv="$(IFS=,; printf '%s' "${fetched[*]:-}")"
py record-write "$record" "$pkg" "$version" "$form" "$fetched_csv" "$verification" "$ocr"
rm -f "$dir/.incomplete" "$recdir/job.json"
say "== 済みました。版 $version を記録しました($record)"
((${#skipped_gated[@]} == 0)) || say "取らなかった申請の要るモデル: ${skipped_gated[*]}(token を用意して流し直すか、アプリの設定から取れます)"
exit 0
