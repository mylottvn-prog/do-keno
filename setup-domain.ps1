# Chạy MỘT LẦN: tạo đường hầm cố định "dokeno" và trỏ dokeno.online + www.dokeno.online về trang.
# Cần đã chạy "cloudflared tunnel login" (có file %USERPROFILE%\.cloudflared\cert.pem).
$ErrorActionPreference = 'Stop'
$exe = Join-Path $env:LOCALAPPDATA 'cloudflared\cloudflared.exe'
$cfDir = Join-Path $env:USERPROFILE '.cloudflared'
$name = 'dokeno'
$hosts = @('dokeno.online', 'www.dokeno.online')

if (-not (Test-Path (Join-Path $cfDir 'cert.pem'))) { throw 'Chưa đăng nhập: hãy chạy "cloudflared tunnel login" trước.' }

# 1. Tạo đường hầm (bỏ qua nếu đã có)
$list = & $exe tunnel list --output json | ConvertFrom-Json
$t = $list | Where-Object { $_.name -eq $name } | Select-Object -First 1
if (-not $t) {
    Write-Host "Tạo đường hầm '$name'..."
    & $exe tunnel create $name
    $list = & $exe tunnel list --output json | ConvertFrom-Json
    $t = $list | Where-Object { $_.name -eq $name } | Select-Object -First 1
}
if (-not $t) { throw 'Không tạo được đường hầm.' }
$id = $t.id
Write-Host "Đường hầm: $name ($id)"

# 2. Trỏ tên miền về đường hầm (CNAME do Cloudflare tạo)
foreach ($h in $hosts) {
    Write-Host "Trỏ $h ..."
    & $exe tunnel route dns --overwrite-dns $name $h
}

# 3. File cấu hình: tên miền -> http://localhost:3000
$cred = Join-Path $cfDir "$id.json"
$cfg = @"
tunnel: $id
credentials-file: $cred
ingress:
  - hostname: dokeno.online
    service: http://localhost:3000
  - hostname: www.dokeno.online
    service: http://localhost:3000
  - service: http_status:404
"@
$cfgPath = Join-Path $cfDir 'config.yml'
Set-Content -Path $cfgPath -Value $cfg -Encoding ascii
Write-Host "Đã ghi cấu hình: $cfgPath"
& $exe tunnel ingress validate
Write-Host 'XONG. Chạy trang bằng: node server.js  và  .\tunnel.ps1'
