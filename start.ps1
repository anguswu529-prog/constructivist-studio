<#
.SYNOPSIS
  啟動純數學藝術工坊本機 Web 伺服器並自動開啟瀏覽器
#>
param(
  [ValidateRange(1024, 65535)]
  [int]$Port = 4173
)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
$Url = "http://127.0.0.1:$Port/"

$server = $null
if (Get-Command miniserve -ErrorAction SilentlyContinue) {
  $server = "miniserve"
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
  $server = "python"
} else {
  Write-Error "找不到 miniserve 或 python，請安裝其中之一以啟動本機靜態伺服器。"
  exit 1
}

Write-Host "啟動純數學藝術工坊 -> $Url" -ForegroundColor Yellow

$job = Start-Job -ScriptBlock {
  param($targetUrl)
  Start-Sleep -Milliseconds 800
  Start-Process $targetUrl
} -ArgumentList $Url

try {
  if ($server -eq "miniserve") {
    & miniserve --index index.html --interfaces 127.0.0.1 --port $Port $Root
  } else {
    Push-Location $Root
    try {
      & python -m http.server $Port --bind 127.0.0.1
    } finally {
      Pop-Location
    }
  }
} finally {
  if ($job) {
    Stop-Job $job -ErrorAction SilentlyContinue | Out-Null
    Remove-Job $job -Force -ErrorAction SilentlyContinue | Out-Null
  }
}
