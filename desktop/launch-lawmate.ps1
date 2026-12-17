$ErrorActionPreference = 'SilentlyContinue'

$appDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverScript = Join-Path $appDir 'serve-dist.mjs'
$url = 'http://127.0.0.1:41735'
$healthUrl = "$url/__health"
$profileDir = Join-Path $env:LOCALAPPDATA 'LawMateDesktop'

function Test-ServerReady {
  try {
    $resp = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 1
    return $resp.StatusCode -eq 200
  } catch {
    return $false
  }
}

if (-not (Test-ServerReady)) {
  $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $nodeExe) {
    $fallbackNode = 'C:\Users\hamster\AppData\Local\hermes\node\node.exe'
    if (Test-Path $fallbackNode) { $nodeExe = $fallbackNode }
  }
  if ($nodeExe) {
    Start-Process -FilePath $nodeExe -ArgumentList "`"$serverScript`"" -WindowStyle Hidden
    for ($i = 0; $i -lt 30; $i++) {
      Start-Sleep -Milliseconds 150
      if (Test-ServerReady) { break }
    }
  }
}

$edgeExe = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$chromeExe = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$browserExe = if (Test-Path $edgeExe) { $edgeExe } elseif (Test-Path $chromeExe) { $chromeExe } else { $null }

if ($browserExe) {
  Start-Process -FilePath $browserExe -ArgumentList @(
    "--app=$url",
    "--user-data-dir=`"$profileDir`"",
    '--high-dpi-support=1',
    '--window-size=1320,860',
    '--no-first-run',
    '--no-default-browser-check'
  )
} else {
  Start-Process $url
}
