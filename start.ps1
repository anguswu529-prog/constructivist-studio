<#
.SYNOPSIS
  啟動構成主義影像工坊本機 Web 伺服器並自動開啟瀏覽器
#>
param(
  [int]$Port = 4173
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Url = "http://127.0.0.1:$Port/"

Write-Host "啟動構成主義影像工坊 -> $Url" -ForegroundColor Yellow

Start-Job -ScriptBlock {
  param($targetUrl)
  Start-Sleep -Milliseconds 800
  Start-Process $targetUrl
} -ArgumentList $Url | Out-Null

if (Get-Command miniserve -ErrorAction SilentlyContinue) {
  & miniserve --index index.html --interfaces 127.0.0.1 --port $Port $Root
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
  Push-Location $Root
  try {
    & python -m http.server $Port --bind 127.0.0.1
  } finally {
    Pop-Location
  }
} else {
  Write-Error "找不到 miniserve 或 python，請安裝其中之一以啟動本機靜態伺服器。"
}
