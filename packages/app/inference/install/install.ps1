<#
.SYNOPSIS
  SiteVantage の推論の部品を、アプリの外から Windows で直接の形で入れる(詳細設計 §15.5.7、機能設計 §14.2.8)。

.DESCRIPTION
  配布物(site-vantage-inference-<版>.zip)を展開したフォルダの install\ から流す。アプリと同じ導入先・同じ導入の記録(install.json)の
  形で入れるので、入れた後はアプリが導入済みとして扱う。確かめとモデルの取得は推論の部品の下位のコマンド
  (python -m sv_inference verify・fetch)を呼んで行う。WSL2 の形は install-wsl.ps1 を使う。
  token は変数にだけ持ち、取得のコマンドの標準入力へ渡すだけで、ファイル・環境変数・コマンド行・ログに書かない。
  要るもの: uv(PATH に在ること)、Windows の curl.exe と tar.exe(System32)、NVIDIA のドライバ。

.PARAMETER Models
  取るモデルの ID(カンマ区切り。配布物の manifest.json の models の id)。書いた ID は、計画に出すライセンスへの同意とみなす。
  無ければ対話でモデルごとに訊く(-Yes だけのときはモデルを取らない)。
.PARAMETER Ocr
  プレートの読み取りの OCR の環境とモデルも入れる。
.PARAMETER HfTokenStdin
  Hugging Face の token を標準入力の 1 行目から読む(申請の要るモデル SAM 3.1 を取るとき)。無ければ画面に出さない入力で訊く。
.PARAMETER Root
  導入先(既定は %LOCALAPPDATA%\SiteVantage\inference。アプリと同じ)。
.PARAMETER Yes
  続けるかの確認を省く。
.PARAMETER DryRun
  何をするかを出すだけで、何も書かず、通信もしない。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install\install.ps1 -Models qwen3-vl-4b -DryRun
#>
[CmdletBinding()]
param(
  [string]$Models = '',
  [switch]$Ocr,
  [switch]$HfTokenStdin,
  [string]$Root = '',
  [switch]$Yes,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

if ($Models -notmatch '^[A-Za-z0-9._,-]*$') { Stop-Install '-Models の ID の形が違います' 64 }
$Pkg = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).Path

# ---- 1. 配布物の確かめ ----
$manifest = Read-Package $Pkg
$version = $manifest['version']

# ---- 2. 導入先の確かめ ----
if ($Root -eq '') { $Root = Get-DefaultRoot }
$op = Get-InstallOp $Root $version
$have = Get-HaveModels $Root $manifest
$chosen = Select-Models $manifest $Models $Ocr.IsPresent $Yes.IsPresent $DryRun.IsPresent $have
$token = ''
if (-not $DryRun -and @($chosen | Where-Object { $_['gated'] -and $have -notcontains $_['id'] }).Count -gt 0) { $token = Read-HfToken $HfTokenStdin.IsPresent }

# ---- 3. 計画 ----
$llama = $manifest['llama']['native']
Write-Say "== SiteVantage の推論の部品の導入($op)"
Write-Say "配布物: $Pkg(版 $version)"
Write-Say "形: native(Windows で直接)/ 導入先: $Root"
Write-Say ("llama.cpp: {0}(SHA-256 {1})" -f $llama['url'], $llama['sha256'])
# 同じリリースの CUDA の実行時の部品(cudart・cuBLAS の DLL。詳細設計 §15.5.9)。配布物に無ければ取らない。
$cudart = if ($llama.Contains('cudart')) { $llama['cudart'] } else { $null }
if ($null -ne $cudart) { Write-Say ("llama.cpp の CUDA の実行時の部品: {0}(SHA-256 {1})" -f $cudart['url'], $cudart['sha256']) }
Write-Say 'Python の環境: uv で Python 3.12 と requirements-win.lock を入れます(PyTorch の CUDA 版を含み、数 GB を取ります)'
$fetch = Write-ModelPlan $chosen $have $DryRun.IsPresent $token
if ($Ocr) { Write-Say ('OCR: OCR の環境({0})を作ります' -f $manifest['ocr']['requirements']['native']) }
if ($DryRun) {
  Write-Say '(試しの実行のため、ここで終わります。何も書いていません)'
  exit 0
}
Confirm-Continue $Yes.IsPresent

# ---- 4. ジョブの控えと版の環境 ----
$dir = Join-Path (Join-Path $Root 'versions') $version
$models = Join-Path $Root 'models'
$uvCache = Join-Path $Root 'uv-cache'
# Python の本体と uv のキャッシュを導入先の中に置き、uv の設定ファイルと PC の Python を使わない(詳細設計 §66.6)。
$env:UV_PYTHON_INSTALL_DIR = Join-Path $Root 'python'
$env:UV_CACHE_DIR = $uvCache
$env:UV_NO_CONFIG = '1'
$env:UV_PYTHON_PREFERENCE = 'only-managed'
$downloads = Join-Path $Root 'downloads'
foreach ($d in @($Root, $models, $downloads)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
Write-JobRecord $Root $op $version 'native' @([ordered]@{ kind = 'version'; version = $version })
if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $dir | Out-Null
[System.IO.File]::WriteAllText((Join-Path $dir '.incomplete'), '')
Copy-Item -Path (Join-Path $Pkg '*') -Destination $dir -Recurse -Force
$python = Join-Path $dir '.venv\Scripts\python.exe'
Push-Location $dir
try {
  & uv venv --python 3.12 (Join-Path $dir '.venv')
  if ($LASTEXITCODE -ne 0) { Stop-Install '版の環境を作れません(uv venv)' }
  & uv pip sync requirements-win.lock --python $python
  if ($LASTEXITCODE -ne 0) { Stop-Install '版の環境を作れません(uv pip sync)' }
} finally { Pop-Location }
$archive = Join-Path $downloads ('llama-{0}.zip' -f $llama['tag'])
Get-Verified $llama['url'] $llama['sha256'] $archive
$llamaDir = Join-Path $dir 'llama'
New-Item -ItemType Directory -Force -Path $llamaDir | Out-Null
& (Join-Path $env:SystemRoot 'System32\tar.exe') -x -f $archive -C $llamaDir
if ($LASTEXITCODE -ne 0) { Stop-Install 'llama.cpp を展開できません' }
Remove-Item -LiteralPath $archive -Force
if ($null -ne $cudart) {
  # zip は最上位にフォルダを持たないので、DLL は本体と同じ llama\ の直下に並ぶ。
  $runtime = Join-Path $downloads ('cudart-{0}.zip' -f $llama['tag'])
  Get-Verified $cudart['url'] $cudart['sha256'] $runtime
  & (Join-Path $env:SystemRoot 'System32\tar.exe') -x -f $runtime -C $llamaDir
  if ($LASTEXITCODE -ne 0) { Stop-Install 'llama.cpp の CUDA の実行時の部品を展開できません' }
  Remove-Item -LiteralPath $runtime -Force
}

# 推論の部品の下位のコマンド。環境は許した変数だけで作る(詳細設計 §15.3.1)。返すのは最初の error の kind か、最後の result。
function Invoke-Sidecar([string[]]$Sub, [string]$InputLine, [bool]$Offline) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $python
  $psi.Arguments = (@('-m', 'sv_inference') + $Sub | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' }) -join ' '
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables.Clear()
  $psi.EnvironmentVariables['SystemRoot'] = $env:SystemRoot
  $psi.EnvironmentVariables['TEMP'] = $env:TEMP
  $psi.EnvironmentVariables['TMP'] = $env:TMP
  $psi.EnvironmentVariables['PATH'] = (Join-Path $dir '.venv\Scripts') + ';' + (Join-Path $env:SystemRoot 'System32')
  $psi.EnvironmentVariables['HF_HOME'] = $models
  $psi.EnvironmentVariables['HF_HUB_DISABLE_TELEMETRY'] = '1'
  $psi.EnvironmentVariables['PYTHONUNBUFFERED'] = '1'
  $psi.EnvironmentVariables['PYTHONPATH'] = Join-Path $dir 'src'
  if ($Offline) {
    $psi.EnvironmentVariables['HF_HUB_OFFLINE'] = '1'
    $psi.EnvironmentVariables['TRANSFORMERS_OFFLINE'] = '1'
  } else {
    # 取得はプロキシの環境変数だけを写す(token は渡さない)。
    foreach ($name in @('HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY')) {
      $value = [Environment]::GetEnvironmentVariable($name)
      if (-not [string]::IsNullOrEmpty($value)) { $psi.EnvironmentVariables[$name] = $value }
    }
  }
  $p = [System.Diagnostics.Process]::Start($psi)
  $errTask = $p.StandardError.ReadToEndAsync()
  $p.StandardInput.WriteLine($InputLine)
  $p.StandardInput.Close()
  $out = $p.StandardOutput.ReadToEnd()
  $p.WaitForExit()
  [void]$errTask.Result
  $kind = $null
  $result = $null
  foreach ($line in ($out -split "`r?`n")) {
    if ($line.Length -eq 0 -or $line.Length -gt 4096) { continue }
    try { $v = ConvertTo-Plain ($line | ConvertFrom-Json) } catch { continue }
    if ($v -isnot [System.Collections.Specialized.OrderedDictionary]) { continue }
    if ($v['event'] -eq 'error' -and $null -eq $kind) { $kind = [string]$v['kind'] }
    if ($v['event'] -eq 'result') { $result = $v }
  }
  if ($null -eq $kind -and $null -eq $result -and $p.ExitCode -ne 0) { $kind = 'failed' }
  return @{ kind = $kind; result = $result }
}

# ---- 5. 版の環境の確かめと OCR の環境 ----
$r = Invoke-Sidecar @('verify', 'env') '' $true
if ($null -ne $r.kind) { Stop-Install ('版の環境の確かめに通りません({0})。install-wsl.ps1 で WSL2 の形を試してください' -f $r.kind) }
if ($Ocr) {
  $ocrVenv = Join-Path $dir 'ocr\.venv'
  Push-Location $dir
  try {
    & uv venv --python 3.12 $ocrVenv
    if ($LASTEXITCODE -ne 0) { Stop-Install 'OCR の環境を作れません(uv venv)' }
    & uv pip sync $manifest['ocr']['requirements']['native'] --python (Join-Path $ocrVenv 'Scripts\python.exe')
    if ($LASTEXITCODE -ne 0) { Stop-Install 'OCR の環境を作れません(uv pip sync)' }
  } finally { Pop-Location }
}

# ---- 6. モデルの取得と見本の確かめ ----
$fetched = @()
$skipped = @()
foreach ($row in $fetch) {
  Add-JobCreated $Root ([ordered]@{ kind = 'model'; id = $row['id']; repo = $row['repo'] })
  $sub = @('fetch', '--repo', $row['repo'], '--revision', $row['revision'])
  if ($row.Contains('include') -and $null -ne $row['include']) { foreach ($n in $row['include']) { $sub += @('--include', $n) } }
  Write-Say ('取得: {0}' -f $row['id'])
  $line = ''
  if ($row['gated']) { $line = $token }
  $r = Invoke-Sidecar $sub $line $false
  if ($r.kind -eq 'gated' -and $row['gated']) {
    Write-Say ('モデル {0}: 申請の承認が要ります。Hugging Face で利用を申請し、承認された後に流し直してください。ほかのモデルは続けます' -f $row['id'])
    $skipped += $row['id']
    continue
  }
  if ($null -ne $r.kind) { Stop-Install ('モデル {0} を取れません({1})' -f $row['id'], $r.kind) }
  $fetched += $row
}
$token = $null

$all = @($have) + @($fetched | ForEach-Object { $_['id'] })
$tiers = [ordered]@{}
foreach ($t in @($manifest['tiers'] | Sort-Object { $_['tier'] })) {
  if ($all -notcontains $t['qwen']) { continue }
  Write-Say ('見本で確かめます: 段 {0}' -f $t['tier'])
  $r = Invoke-Sidecar @('verify', 'sample', '--tier', [string]$t['tier']) '' $true
  if ($null -eq $r.result) { Stop-Install ('見本の確かめに通りません(段 {0}: {1})' -f $t['tier'], $r.kind) }
  $v = $r.result
  $tiers[[string]$t['tier']] = [ordered]@{ precision = $v['precision']; secondsPerFace = $v['secondsPerFace']; peakGpuMiB = $v['peakGpuMiB']; peakRamMiB = $v['peakRamMiB'] }
}
# 部材の当てはめの見本(詳細設計 §18.7.11)。段ごとの見本の後に 1 回流す。
Write-Say '部材の当てはめの見本で確かめます'
$r = Invoke-Sidecar @('verify', 'bim') '' $true
if ($null -eq $r.result -or $r.result['ok'] -ne $true) { Stop-Install ('部材の当てはめの見本の確かめに通りません({0})' -f $r.kind) }
if ($Ocr) {
  $r = Invoke-Sidecar @('verify', 'ocr') '' $true
  if ($null -eq $r.result) { Stop-Install ('OCR の見本の確かめに通りません({0})' -f $r.kind) }
}

# ---- 7. 記録(§15.5.1 の形) ----
$recordPath = Join-Path $Root 'install.json'
$before = $null
if (Test-Path -LiteralPath $recordPath) { $before = Read-JsonFile $recordPath }
$at = Get-NowIso
$installed = [ordered]@{}
if ($null -ne $before -and $null -ne $before['models']) { foreach ($k in $before['models'].Keys) { $installed[$k] = $before['models'][$k] } }
foreach ($row in $fetched) { $installed[$row['id']] = [ordered]@{ revision = $row['revision']; licenseName = $row['licenseName']; licenseUrl = $row['licenseUrl']; consentAt = $at } }
$verification = [ordered]@{}
if ($null -ne $before -and $null -ne $before['verification']) { foreach ($k in $before['verification'].Keys) { $verification[$k] = $before['verification'][$k] } }
$verification[$version] = [ordered]@{ at = $at; tiers = $tiers }
$ocrRecord = $null
if ($Ocr) { $ocrRecord = [ordered]@{ version = $version; models = @($manifest['ocr']['models']) } }
elseif ($null -ne $before -and $before.Contains('ocr')) { $ocrRecord = $before['ocr'] }
$distro = $null
if ($null -ne $before -and $before['distro'] -eq $script:Distro) { $distro = $script:Distro }
$record = [ordered]@{
  version = 1
  current = [ordered]@{ version = $version; form = 'native'; apiVersion = $manifest['apiVersion']; variant = 'gpu' }
  previous = $(if ($null -ne $before) { $before['current'] } else { $null })
  distro = $distro
  models = $installed
  verification = $verification
  ocr = $ocrRecord
}
Write-JsonAtomic $recordPath $record
Remove-Item -LiteralPath (Join-Path $dir '.incomplete') -Force
Remove-Item -LiteralPath (Join-Path $Root 'job.json') -Force
Write-Say "== 済みました。版 $version を記録しました($recordPath)"
if ($skipped.Count -gt 0) { Write-Say ('取らなかった申請の要るモデル: {0}(token を用意して流し直すか、アプリの設定から取れます)' -f ($skipped -join ', ')) }
exit 0
