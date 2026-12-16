$repoRoot = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $repoRoot 'data'
$pidFile = Join-Path $dataDir 'service.pid'
$taskName = 'TodayBrief-Daemon'
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'TodayBrief.lnk'

if (Test-Path $pidFile) {
  try {
    $info = Get-Content $pidFile -Raw | ConvertFrom-Json
    foreach ($p in @($info.supervisorPid, $info.childPid)) {
      if ($p) {
        Stop-Process -Id ([int]$p) -Force -ErrorAction SilentlyContinue
      }
    }
  } catch {}
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}

if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
}

if (Test-Path $startupShortcut) {
  Remove-Item $startupShortcut -Force -ErrorAction SilentlyContinue
}

Write-Host "TodayBrief background service stopped and auto-start removed."
