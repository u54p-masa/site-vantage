# install.ps1 と install-wsl.ps1 が共通に使う部品(詳細設計 §15.5.7)。単独では流さない(ドットで読み込む)。
# Windows PowerShell 5.1 と PowerShell 7 の両方で動く書き方に限る。
# 形は詳細設計 §15.5.1 の install.json・job.json と、§15.5.2 の manifest.json。token はここでは扱わない。

Set-StrictMode -Version 3.0

$script:Distro = 'SiteVantage-Inference'

function Write-Say([string]$Text) { [Console]::Out.WriteLine($Text) }

function Stop-Install([string]$Text, [int]$Code = 1) {
  [Console]::Error.WriteLine("install: $Text")
  exit $Code
}

# JSON の値を、順序付きの表・配列・文字列などの素の値にする(PowerShell 7 の ConvertFrom-Json が日時に変えた文字列を ISO 8601 に戻す)。
function ConvertTo-Plain($Value) {
  if ($null -eq $Value) { return $null }
  if ($Value -is [datetime]) { return $Value.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture) }
  if ($Value -is [string] -or $Value -is [bool] -or $Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal]) { return $Value }
  if ($Value -is [System.Collections.IEnumerable] -and -not ($Value -is [System.Management.Automation.PSCustomObject])) {
    $list = New-Object System.Collections.ArrayList
    foreach ($item in $Value) { [void]$list.Add((ConvertTo-Plain $item)) }
    return , $list.ToArray()
  }
  $out = [ordered]@{}
  foreach ($p in $Value.PSObject.Properties) { $out[$p.Name] = ConvertTo-Plain $p.Value }
  return $out
}

function Read-JsonFile([string]$Path) {
  $text = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
  return ConvertTo-Plain ($text | ConvertFrom-Json)
}

# 一時ファイルへ書いてから置き換える(UTF-8・BOM なし)。
function Write-JsonAtomic([string]$Path, $Value) {
  $json = ConvertTo-Json -InputObject $Value -Depth 12
  $tmp = "$Path.tmp"
  [System.IO.File]::WriteAllText($tmp, $json + "`n", (New-Object System.Text.UTF8Encoding($false)))
  if (Test-Path -LiteralPath $Path) { [System.IO.File]::Replace($tmp, $Path, $null) } else { [System.IO.File]::Move($tmp, $Path) }
}

function Get-NowIso { return (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture) }

# アプリと同じ導入先(inference-paths.ts の inferenceRoot)。
function Get-DefaultRoot {
  $local = $env:LOCALAPPDATA
  if ([string]::IsNullOrEmpty($local)) { $local = Join-Path $HOME 'AppData\Local' }
  return Join-Path (Join-Path $local 'SiteVantage') 'inference'
}

# Windows のパスを WSL の自動マウント(/mnt/<ドライブ>/)のパスにする(inference-paths.ts の toWslPath と同じ)。
function ConvertTo-WslPath([string]$Path) {
  if ($Path -notmatch '^([A-Za-z]):[\\/](.*)$') { Stop-Install "ドライブ文字の無いパスは WSL へ渡せません: $Path" }
  return '/mnt/' + $Matches[1].ToLowerInvariant() + '/' + ($Matches[2] -replace '\\', '/')
}

# 配布物の確かめ: manifest.json の files の全部が在って SHA-256 が合い、余分なファイル・リンクが無い(install-job.ts の verifyPackageFiles と同じ規則)。
function Test-Package([string]$Pkg, $Manifest) {
  $files = $Manifest['files']
  $present = @()
  foreach ($f in Get-ChildItem -LiteralPath $Pkg -Recurse -Force -File) {
    if ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $false }
    $rel = $f.FullName.Substring($Pkg.Length).TrimStart('\', '/') -replace '\\', '/'
    if ($rel -eq 'manifest.json' -or $rel -eq '.incomplete') { continue }
    $present += $rel
  }
  if ($present.Count -ne $files.Count) { return $false }
  foreach ($rel in $present) {
    if (-not $files.Contains($rel)) { return $false }
    $hash = (Get-FileHash -LiteralPath (Join-Path $Pkg ($rel -replace '/', '\')) -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne $files[$rel]) { return $false }
  }
  return $true
}

# 配布物を読み、確かめて、manifest を返す。合わなければ止める。
function Read-Package([string]$Pkg) {
  $path = Join-Path $Pkg 'manifest.json'
  if (-not (Test-Path -LiteralPath $path)) { Stop-Install "配布物の manifest.json がありません: $Pkg" }
  $manifest = Read-JsonFile $path
  if (-not (Test-Package $Pkg $manifest)) { Stop-Install '配布物の中身が manifest.json のハッシュの一覧と合いません(配布物を展開し直してください)' }
  if ($manifest['version'] -notmatch '^\d{1,4}\.\d{1,4}\.\d{1,4}$') { Stop-Install '配布物の版の形が違います' }
  # CPU のみの形の配布物(詳細設計 §17.7.12)はアプリの設定から導入する(このスクリプトは GPU を使う形だけを入れる)。
  if ($manifest.Contains('variant') -and $manifest['variant'] -ne 'gpu') { Stop-Install 'CPU のみの形の配布物です。アプリの設定の「推論の部品」から導入してください' }
  return $manifest
}

# 導入先の確かめ(§15.5.7 の 2)。'install' か 'update' を返す。止めるときは止める。
function Get-InstallOp([string]$Root, [string]$Version) {
  if (Test-Path -LiteralPath (Join-Path $Root 'runtime.json')) { Stop-Install '推論の部品が動いています。アプリを閉じてから流してください' }
  if (Test-Path -LiteralPath (Join-Path $Root 'job.json')) { Stop-Install 'アプリの導入のジョブか、途中で止まった導入があります。アプリの設定の「推論の部品」を一度開いて片付けてから流してください' }
  $path = Join-Path $Root 'install.json'
  if (-not (Test-Path -LiteralPath $path)) { return 'install' }
  try {
    $r = Read-JsonFile $path
    if ($r['version'] -ne 1 -or $null -eq $r['current']) { throw 'shape' }
  } catch {
    Stop-Install "導入の記録 $path を読めません。アプリの設定から取り除いてから流してください"
  }
  $prev = $r['previous']
  if ($r['current']['version'] -eq $Version -or ($null -ne $prev -and $prev['version'] -eq $Version)) { Stop-Install "版 $Version はもう導入されています(今の版か 1 つ前の版)" }
  return 'update'
}

# 記録に在り、配布物の revision と同じモデルの ID。
function Get-HaveModels([string]$Root, $Manifest) {
  $path = Join-Path $Root 'install.json'
  $have = @()
  if (-not (Test-Path -LiteralPath $path)) { return , $have }
  $models = (Read-JsonFile $path)['models']
  foreach ($m in $Manifest['models']) {
    if ($null -ne $models -and $models.Contains($m['id']) -and $models[$m['id']]['revision'] -eq $m['revision']) { $have += $m['id'] }
  }
  return , $have
}

# 取るモデルの行を選ぶ。-Models に書いた ID(ライセンスへの同意とみなす)、無ければ対話でモデルごとに訊く(-Yes だけなら取らない)。OCR は -Ocr で 3 つとも。
function Select-Models($Manifest, [string]$Models, [bool]$Ocr, [bool]$Yes, [bool]$DryRun, $Have) {
  $chosen = @()
  $rows = @($Manifest['models'])
  if ($Models -ne '') {
    foreach ($id in ($Models -split ',')) {
      if ($id -eq '') { continue }
      $row = $rows | Where-Object { $_['id'] -eq $id -and -not $_.Contains('kind') }
      if ($null -eq $row) { Stop-Install "配布物に無いモデルの ID です: $id(OCR のモデルは -Ocr で入れます)" 64 }
      $chosen += $row
    }
  } elseif (-not $Yes -and -not $DryRun) {
    foreach ($row in $rows) {
      if ($row.Contains('kind') -or $Have -contains $row['id']) { continue }
      $gb = '{0:N1}' -f ($row['sizeBytes'] / 1GB)
      $ans = Read-Host ("{0}({1}、{2}、{3} GB)を取りますか。ライセンス {4}({5})に同意したことになります [y/N]" -f $row['id'], $row['repo'], $row['revision'].Substring(0, 12), $gb, $row['licenseName'], $row['licenseUrl'])
      if ($ans -match '^[yY]') { $chosen += $row }
    }
  }
  if ($Ocr) { $chosen += @($rows | Where-Object { $_.Contains('kind') -and $_['kind'] -eq 'ocr' }) }
  return , $chosen
}

# Hugging Face の token を受ける。-HfTokenStdin なら標準入力の 1 行目、無ければ画面に出さない入力。空なら空の文字列。
# 値は呼び手の変数にだけ置き、ファイル・環境変数・ログに書かない。
function Read-HfToken([bool]$FromStdin) {
  $token = ''
  if ($FromStdin) {
    $line = [Console]::In.ReadLine()
    if ($null -ne $line) { $token = $line.Trim() }
  } else {
    $secure = Read-Host -AsSecureString 'Hugging Face の token(申請が承認されたアカウントのもの。空なら申請の要るモデルを取りません)'
    $token = (New-Object System.Net.NetworkCredential('', $secure)).Password
  }
  if ($token -ne '' -and $token -notmatch '^[A-Za-z0-9_-]{8,256}$') { Stop-Install 'token の形が違います(8〜256 字の英数字・_・-)' }
  return $token
}

function Confirm-Continue([bool]$Yes) {
  if ($Yes) { return }
  $ans = Read-Host '続けますか [y/N]'
  if ($ans -notmatch '^[yY]') { Stop-Install 'やめました。何も変えていません' }
}

# ジョブの控え job.json(§15.5.1)。created は作る前に書き足す。
function Write-JobRecord([string]$Root, [string]$Op, [string]$Version, [string]$Form, $Created) {
  $job = [ordered]@{ op = $Op; version = $Version; form = $Form; startedAt = (Get-NowIso); created = @($Created) }
  Write-JsonAtomic (Join-Path $Root 'job.json') $job
}

function Add-JobCreated([string]$Root, $Item) {
  $path = Join-Path $Root 'job.json'
  $job = Read-JsonFile $path
  $job['created'] = @($job['created']) + @($Item)
  Write-JsonAtomic $path $job
}

# curl.exe で取り SHA-256 を確かめる(install-job.ts の #download と同じ)。合わなければ消して止める。
function Get-Verified([string]$Url, [string]$Sha256, [string]$Dest) {
  if (Test-Path -LiteralPath $Dest) { Remove-Item -LiteralPath $Dest -Force }
  $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
  & $curl --fail --location --silent --show-error --proto '=https' --output $Dest $Url
  if ($LASTEXITCODE -ne 0) { Stop-Install "取得できません: $Url" }
  $hash = (Get-FileHash -LiteralPath $Dest -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($hash -ne $Sha256) {
    Remove-Item -LiteralPath $Dest -Force
    Stop-Install "SHA-256 が合いません: $Url"
  }
}

# 計画のうちモデルの行を出す。取る行の列を返す(token が無い申請の要るモデルは外す)。
function Write-ModelPlan($Chosen, $Have, [bool]$DryRun, [string]$Token) {
  $fetch = @()
  foreach ($row in $Chosen) {
    $id = $row['id']
    if ($Have -contains $id) { Write-Say "モデル ${id}: 導入済み(同じ revision)なので取りません"; continue }
    if ($row['gated']) {
      if ($DryRun) { Write-Say ("モデル {0}: {1}@{2}({3} {4})。申請の要るモデルで、取るときに同意と Hugging Face の token が要ります(試しの実行では token を読みません)" -f $id, $row['repo'], $row['revision'], $row['licenseName'], $row['licenseUrl']); continue }
      $noToken = $Token -eq ''
      if ($noToken) { Write-Say ("モデル {0}: token が無いので取りません(申請の要るモデル。{1})" -f $id, $row['licenseUrl']); continue }
    }
    Write-Say ("モデル {0}: {1}@{2} を取ります(ライセンス {3} {4}、{5:N1} GB)" -f $id, $row['repo'], $row['revision'], $row['licenseName'], $row['licenseUrl'], ($row['sizeBytes'] / 1GB))
    $fetch += $row
  }
  if ($fetch.Count -eq 0) { Write-Say 'モデル: 取りません' }
  return , $fetch
}
