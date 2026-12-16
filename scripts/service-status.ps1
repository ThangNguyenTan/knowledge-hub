$repoRoot = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $repoRoot 'data'
$pidFile = Join-Path $dataDir 'service.pid'
$logFile = Join-Path $dataDir 'service.log'
$taskName = 'TodayBrief-Daemon'
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'TodayBrief.lnk'

Write-Host "=== TodayBrief Service Status ==="
if (Test-Path $pidFile) {
  $info = Get-Content $pidFile -Raw | ConvertFrom-Json
  $supAlive = $null -ne (Get-Process -Id ([int]$info.supervisorPid) -ErrorAction SilentlyContinue)
  $childAlive = $null -ne (Get-Process -Id ([int]$info.childPid) -ErrorAction SilentlyContinue)
  Write-Host "Supervisor PID: $($info.supervisorPid) (alive=$supAlive)"
  Write-Host "Server PID:     $($info.childPid) (alive=$childAlive)"
  Write-Host "Started At:     $($info.startedAt)"
} else {
  Write-Host "PID File:       not found ($pidFile)"
}

$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
  Write-Host "Auto-Start:     ScheduledTask '$taskName' ($($task.State))"
} elseif (Test-Path $startupShortcut) {
  Write-Host "Auto-Start:     Startup Shortcut ($startupShortcut)"
} else {
  Write-Host "Auto-Start:     not registered"
}

try {
  $health = Invoke-WebRequest -Uri 'http://localhost:4810/api/health' -UseBasicParsing -TimeoutSec 2
  Write-Host "Health Check:   HTTP $($health.StatusCode) -> $($health.Content)"
} catch {
  Write-Host "Health Check:   UNREACHABLE at http://localhost:4810/api/health"
}

if (Test-Path $logFile) {
  Write-Host "`n--- Recent service.log ---"
  Get-Content $logFile -Tail 15
}
