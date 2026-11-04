<#
.SYNOPSIS
  SiteVantage の推論の部品を、アプリの外から WSL2 の形で入れる(詳細設計 §15.5.7、機能設計 §14.2.6・§14.2.8)。

.DESCRIPTION
  配布物を展開したフォルダの install\ から流す。専用のディストリビューション SiteVantage-Inference を作るところまで
  (Ubuntu 24.04 の WSL のイメージを取って SHA-256 を確かめ、wsl.exe --import し、wsl/setup-root.sh を root で流す)をここで行い、
  中の段取り(版の環境・確かめ・モデルの取得・記録)は install.sh を利用者 sv で流して任せる。
  導入先と記録はアプリと同じ(記録は Windows 側の導入先の install.json)。ジョブの控え job.json もアプリと同じ形で書くので、
  途中で止まった物はアプリの設定の「推論の部品」を開いたときに片付く。
  token は変数にだけ持ち、install.sh の標準入力へ渡すだけで、ファイル・環境変数・コマンド行・ログに書かない。

.PARAMETER Models
  取るモデルの ID(カンマ区切り)。install.ps1 と同じ。
.PARAMETER Ocr
  プレートの読み取りの OCR の環境とモデルも入れる。
.PARAMETER HfTokenStdin
  Hugging Face の token を標準入力の 1 行目から読む。-Yes と一緒に使う(確認を標準入力で受けられないため)。
  無ければ install.sh が WSL2 の中で画面に出さない入力で訊く。
.PARAMETER Root
  導入先(既定は %LOCALAPPDATA%\SiteVantage\inference)。
.PARAMETER Yes
  続けるかの確認を省く。
.PARAMETER DryRun
  何をするかを出すだけで、何も書かず、通信もしない(ディストリビューションが在れば install.sh --dry-run も流す)。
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
if ($HfTokenStdin -and -not $Yes -and -not $DryRun) { Stop-Install '-HfTokenStdin は -Yes と一緒に使ってください' 64 }
$Pkg = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).Path
$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
# wsl.exe 自身の出力を UTF-8 にする(既定は UTF-16LE。詳細設計 §15.4)。WSLENV は付けない。
$env:WSL_UTF8 = '1'
# プロキシの変数は WSLENV に名前(/u)を足して中へ渡す(詳細設計 §15.5.3。setup-root.sh の apt-get・uv・取得が使う)。token は渡さない。
$proxyNames = @('HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy') | Where-Object { -not [string]::IsNullOrEmpty([Environment]::GetEnvironmentVariable($_)) }
if (@($proxyNames).Count -gt 0) { $env:WSLENV = (@($proxyNames) | ForEach-Object { "$_/u" }) -join ':' }

# ---- 1. 配布物の確かめ ----
$manifest = Read-Package $Pkg
$version = $manifest['version']

# ---- 2. 導入先の確かめ ----
if ($Root -eq '') { $Root = Get-DefaultRoot }
$op = Get-InstallOp $Root $version
& $wsl --status *> $null
if ($LASTEXITCODE -ne 0) { Stop-Install 'WSL2 がありません(wsl.exe --status が失敗しました)。Microsoft の手順で WSL を入れてから流してください' }
$distros = @(& $wsl --list --quiet 2>$null | ForEach-Object { $_.Trim() })
$hasDistro = $distros -contains $script:Distro

# ---- 3. 計画(Windows の側) ----
$image = $manifest['wslImage']
$dir = Join-Path (Join-Path $Root 'versions') $version
Write-Say "== SiteVantage の推論の部品の導入(WSL2 の形・$op)"
Write-Say "配布物: $Pkg(版 $version)/ 導入先: $Root"
if ($hasDistro) { Write-Say "ディストリビューション $($script:Distro): 在るので使います" }
else {
  Write-Say ("ディストリビューション {0}: Ubuntu 24.04 の WSL のイメージ {1}(SHA-256 {2})を取り、{3} に作ります" -f $script:Distro, $image['url'], $image['sha256'], (Join-Path $Root 'wsl'))
  Write-Say '中の準備: wsl/setup-root.sh を root で流し、利用者 sv を作ります'
}
Write-Say "版の環境: 配布物を $dir に写し、install.sh を利用者 sv で流します(版の環境・確かめ・モデルの取得・記録)"

$shArgs = @('--form', 'wsl', '--record', (ConvertTo-WslPath (Join-Path $Root 'install.json')), '--continue-job')
if ($Models -ne '') { $shArgs += @('--models', $Models) }
if ($Ocr) { $shArgs += '--ocr' }
if ($Yes) { $shArgs += '--yes' }
if ($HfTokenStdin) { $shArgs += '--hf-token-stdin' }

if ($DryRun) {
  if ($hasDistro) {
    $sh = (ConvertTo-WslPath (Join-Path $Pkg 'install\install.sh'))
    & $wsl -d $script:Distro -u sv --cd /home/sv --exec /bin/bash $sh @(@('--form', 'wsl', '--record', (ConvertTo-WslPath (Join-Path $Root 'install.json'))) + $(if ($Models -ne '') { @('--models', $Models) } else { @() }) + $(if ($Ocr) { @('--ocr') } else { @() }) + @('--dry-run'))
  } else {
    Write-Say ('install.sh の引数: {0}' -f ($shArgs -join ' '))
  }
  Write-Say '(試しの実行のため、ここで終わります。何も書いていません)'
  exit 0
}
$token = ''
if ($HfTokenStdin) { $token = Read-HfToken $true }
Confirm-Continue $Yes.IsPresent

# ---- 4. ジョブの控え・配布物の写し・ディストリビューション ----
New-Item -ItemType Directory -Force -Path $Root | Out-Null
$created = @([ordered]@{ kind = 'version'; version = $version })
if (-not $hasDistro) { $created += [ordered]@{ kind = 'distro' } }
Write-JobRecord $Root $op $version 'wsl' $created
if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item -Path (Join-Path $Pkg '*') -Destination $dir -Recurse -Force
if (-not $hasDistro) {
  $downloads = Join-Path $Root 'downloads'
  New-Item -ItemType Directory -Force -Path $downloads | Out-Null
  $tarball = Join-Path $downloads 'wsl-image.tar.gz'
  Get-Verified $image['url'] $image['sha256'] $tarball
  $disk = Join-Path $Root 'wsl'
  New-Item -ItemType Directory -Force -Path $disk | Out-Null
  & $wsl --import $script:Distro $disk $tarball --version 2
  if ($LASTEXITCODE -ne 0) { Stop-Install 'ディストリビューションを作れません(wsl.exe --import)' }
  Remove-Item -LiteralPath $tarball -Force
  & $wsl -d $script:Distro -u root --exec /bin/bash (ConvertTo-WslPath (Join-Path $dir 'wsl\setup-root.sh'))
  if ($LASTEXITCODE -ne 0) { Stop-Install 'ディストリビューションの中を整えられません(wsl/setup-root.sh)' }
  # wsl.conf の既定の利用者を効かせるため、一度止める。
  & $wsl --terminate $script:Distro | Out-Null
}
& $wsl -d $script:Distro --exec nvidia-smi -L *> $null
if ($LASTEXITCODE -ne 0) { Stop-Install 'WSL2 の中で GPU が見えません(nvidia-smi -L が失敗しました)。Windows 側の NVIDIA のドライバを確かめてください' }

# ---- 5〜7. 中の段取りは install.sh(写した配布物から流す) ----
$sh = ConvertTo-WslPath (Join-Path $dir 'install\install.sh')
if ($HfTokenStdin) {
  $token | & $wsl -d $script:Distro -u sv --cd /home/sv --exec /bin/bash $sh @shArgs
} else {
  & $wsl -d $script:Distro -u sv --cd /home/sv --exec /bin/bash $sh @shArgs
}
$code = $LASTEXITCODE
$token = $null
if ($code -ne 0) { Stop-Install "WSL2 の中の導入が止まりました(install.sh の終了コード $code)。途中の物はアプリの設定の「推論の部品」を開くと片付きます" $code }
exit 0
