# Chay ngam trang Do Keno: may chu Node (localhost:3000) + duong ham Cloudflare (dokeno.online).
# Tu khoi dong lai neu mot trong hai bi tat. Nhat ky nam trong thu muc logs\.
$ErrorActionPreference = 'Continue'
$root = $PSScriptRoot
$logs = Join-Path $root 'logs'
New-Item -ItemType Directory -Force $logs | Out-Null
$cf = Join-Path $env:LOCALAPPDATA 'cloudflared\cloudflared.exe'
$cfg = Join-Path $env:USERPROFILE '.cloudflared\config.yml'
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Add-Content (Join-Path $logs 'watchdog.log') "$(Get-Date -f s) Khong tim thay node"; exit 1 }

# Chi cho phep 1 ban chay cung luc
$mutex = New-Object Threading.Mutex($false, 'Global\DoKenoWatchdog')
if (-not $mutex.WaitOne(0)) { exit 0 }

function Log($m) { Add-Content (Join-Path $logs 'watchdog.log') "$(Get-Date -f s) $m" }
function Start-Node {
    Log 'Khoi dong may chu Node'
    Start-Process -FilePath $node -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logs 'server.log') -RedirectStandardError (Join-Path $logs 'server.err.log')
}
function Start-Tunnel {
    Log 'Khoi dong duong ham dokeno.online'
    Start-Process -FilePath $cf -ArgumentList @('tunnel', '--no-autoupdate', '--config', "`"$cfg`"", 'run', 'dokeno') -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logs 'tunnel.log') -RedirectStandardError (Join-Path $logs 'tunnel.err.log')
}

$pNode = $null; $pTun = $null
while ($true) {
    $portBusy = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
    if ((-not $pNode -or $pNode.HasExited) -and -not $portBusy) { $pNode = Start-Node }
    if ((Test-Path $cf) -and (Test-Path $cfg) -and (-not $pTun -or $pTun.HasExited)) {
        $running = Get-Process cloudflared -ErrorAction SilentlyContinue
        if (-not $running) { $pTun = Start-Tunnel }
    }
    Start-Sleep -Seconds 30
}
