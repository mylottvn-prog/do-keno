# Mở link HTTPS công khai cho trang Dò Keno đang chạy ở http://localhost:3000
# bằng Cloudflare Quick Tunnel (miễn phí, không cần tài khoản).
# Link dạng https://xxxx.trycloudflare.com — đổi mỗi lần chạy lại.
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA 'cloudflared'
$exe = Join-Path $dir 'cloudflared.exe'

if (-not (Test-Path $exe)) {
    Write-Host 'Đang tải cloudflared (~53 MB) từ GitHub chính thức của Cloudflare...'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $exe
}

$sig = Get-AuthenticodeSignature $exe
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O="?Cloudflare, Inc\.') {
    Remove-Item $exe -Force
    throw "Chữ ký số của cloudflared không hợp lệ ($($sig.Status)) — đã xóa file, không chạy."
}
Write-Host "cloudflared: chữ ký hợp lệ của Cloudflare, Inc."

try { Invoke-WebRequest -UseBasicParsing 'http://localhost:3000/' -TimeoutSec 5 | Out-Null }
catch { Write-Warning 'Trang chưa chạy ở http://localhost:3000 — hãy chạy "node server.js" trước.' }

$cfg = Join-Path $env:USERPROFILE '.cloudflared\config.yml'
if (Test-Path $cfg) {
    # Đường hầm cố định (đã chạy setup-domain.ps1): https://dokeno.online
    Write-Host 'Đang mở đường hầm cố định: https://dokeno.online  (giữ cửa sổ này mở)'
    & $exe tunnel --no-autoupdate --config $cfg run dokeno
} else {
    Write-Host 'Đang mở đường hầm tạm... tìm dòng có https://....trycloudflare.com bên dưới.'
    & $exe tunnel --no-autoupdate --url http://localhost:3000
}
