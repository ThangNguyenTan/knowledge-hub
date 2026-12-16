$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $repoRoot 'data'
$pidFile = Join-Path $dataDir 'service.pid'
$vbsPath = Join-Path $PSScriptRoot 'start-hidden.vbs'
$taskName = 'TodayBrief-Daemon'
$startupShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'TodayBrief.lnk'

Set-Location $repoRoot

Write-Host "[1/4] Stopping any previous TodayBrief instance..."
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

# If dev Vite/API processes are holding ports 4810/4811, stop those node processes cleanly
foreach ($port in @(4810, 4811)) {
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    $proc = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq 'node') {
      Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
  }
}

Write-Host "[2/4] Building TodayBrief production bundle..."
npm run build
if ($LASTEXITCODE -ne 0) {
  throw "npm run build failed with exit code $LASTEXITCODE"
}

Write-Host "[3/4] Registering automatic startup at Windows logon..."
$autoStartMode = 'none'
try {
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//nologo `"$vbsPath`"" -WorkingDirectory $repoRoot
  $trigger = New-ScheduledTaskTrigger -AtLogOn
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Days 0)
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'TodayBrief Always-On Local Knowledge Hub' -Force | Out-Null
  $autoStartMode = "ScheduledTask ($taskName)"
} catch {
  $ws = New-Object -ComObject WScript.Shell
  $sc = $ws.CreateShortcut($startupShortcut)
  $sc.TargetPath = 'wscript.exe'
  $sc.Arguments = "//nologo `"$vbsPath`""
  $sc.WorkingDirectory = $repoRoot
  $sc.WindowStyle = 7
  $sc.Save()
  $autoStartMode = "StartupShortcut ($startupShortcut)"
}

Write-Host "[4/4] Starting background TodayBrief daemon..."
$launchedViaWmi = $false
try {
  $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine      = "wscript.exe //nologo `"$vbsPath`""
    CurrentDirectory = $repoRoot
  }
  if ($res.ReturnValue -eq 0) {
    $launchedViaWmi = $true
  }
} catch {}

if (-not $launchedViaWmi) {
  Start-Process -FilePath 'wscript.exe' -ArgumentList "//nologo `"$vbsPath`"" -WorkingDirectory $repoRoot
}

$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 500
  try {
    $resp = Invoke-WebRequest -Uri 'http://127.0.0.1:4810/api/health' -UseBasicParsing -TimeoutSec 2
    if ($resp.StatusCode -eq 200) {
      $healthy = $true
      break
    }
  } catch {}
}

if (-not $healthy) {
  throw "TodayBrief did not respond on http://localhost:4810/api/health within 15s. Check data/service.log"
}

Write-Host ""
Write-Host "TodayBrief is running permanently in the background!"
Write-Host "  URL:        http://localhost:4810"
Write-Host "  Auto-Start: $autoStartMode"
Write-Host "  PID File:   $pidFile"
Write-Host "  Logs:       $(Join-Path $dataDir 'service.log')"
