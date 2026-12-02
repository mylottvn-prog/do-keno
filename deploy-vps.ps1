# Cai / cap nhat Do Keno len VPS Linux (Ubuntu) qua SSH bang khoa dokeno.
#   - Node.js + ma nguon tai /opt/dokeno, chay nen bang systemd (dokeno.service)
#   - Duong ham Cloudflare co dinh "dokeno" (dokeno.online) chay nen (cloudflared-dokeno.service)
# Chay lai script bat ky luc nao de cap nhat ma nguon len VPS.
param([string]$ip = '103.159.51.224', [switch]$SkipTunnel)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$key = Join-Path $env:USERPROFILE '.ssh\dokeno_vultr'
$ssh = @('-i', $key, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'BatchMode=yes')
function Invoke-Remote([string]$script) {
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($script -replace "`r", '')))
    ssh @ssh "root@$ip" "echo $b64 | base64 -d | bash"
    if ($LASTEXITCODE -ne 0) { throw "Lenh tren VPS loi (ma $LASTEXITCODE)" }
}

Write-Host '== 1) Cai Node.js va chuan bi thu muc ==' -ForegroundColor Cyan
Invoke-Remote @'
set -e
export DEBIAN_FRONTEND=noninteractive
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  apt-get update -qq -o DPkg::Lock::Timeout=600
  apt-get install -y -qq -o DPkg::Lock::Timeout=600 ca-certificates curl gnupg >/dev/null
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
echo "Node: $(node -v)"
mkdir -p /opt/dokeno/public /opt/dokeno/data
'@

Write-Host '== 2) Chep ma nguon len VPS ==' -ForegroundColor Cyan
scp @ssh -q (Join-Path $root 'server.js') (Join-Path $root 'package.json') "root@${ip}:/opt/dokeno/"
scp @ssh -q -r (Join-Path $root 'public\*') "root@${ip}:/opt/dokeno/public/"
if (Test-Path (Join-Path $root 'data\keno-cache.json')) { scp @ssh -q (Join-Path $root 'data\keno-cache.json') "root@${ip}:/opt/dokeno/data/" }
if ($LASTEXITCODE -ne 0) { throw 'Chep file loi' }

Write-Host '== 3) Dich vu chay nen dokeno.service ==' -ForegroundColor Cyan
Invoke-Remote @'
set -e
id dokeno >/dev/null 2>&1 || useradd --system --home /opt/dokeno --shell /usr/sbin/nologin dokeno
chown -R dokeno:dokeno /opt/dokeno
cat > /etc/systemd/system/dokeno.service <<'EOF'
[Unit]
Description=Do Keno web server
After=network-online.target
Wants=network-online.target

[Service]
User=dokeno
WorkingDirectory=/opt/dokeno
Environment=PORT=3000
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now dokeno.service >/dev/null 2>&1
systemctl restart dokeno.service
sleep 4
echo -n "Trang tren VPS: HTTP "; curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/latest
'@

if (-not $SkipTunnel) {
    Write-Host '== 4) Duong ham dokeno.online tren VPS ==' -ForegroundColor Cyan
    $cfDir = Join-Path $env:USERPROFILE '.cloudflared'
    $cfgText = Get-Content (Join-Path $cfDir 'config.yml') -Raw
    $tid = ([regex]::Match($cfgText, 'tunnel:\s*([0-9a-f-]{36})')).Groups[1].Value
    if (-not $tid) { throw 'Khong tim thay ID duong ham trong config.yml (da chay setup-domain.ps1 chua?)' }
    Invoke-Remote 'mkdir -p /etc/cloudflared && chmod 700 /etc/cloudflared'
    scp @ssh -q (Join-Path $cfDir "$tid.json") "root@${ip}:/etc/cloudflared/$tid.json"
    if ($LASTEXITCODE -ne 0) { throw 'Chep khoa duong ham loi' }
    $remote = @'
set -e
export DEBIAN_FRONTEND=noninteractive
CF=/usr/local/bin/cloudflared
if [ ! -x "$CF" ]; then
  # tai file chay chinh thuc (khong qua apt/dpkg nen khong phai cho khoa cap nhat cua Ubuntu)
  curl -fsSL -o "$CF.tmp" https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
  chmod 755 "$CF.tmp" && mv "$CF.tmp" "$CF"
fi
chmod 600 /etc/cloudflared/__TID__.json
cat > /etc/cloudflared/config.yml <<'EOF'
tunnel: __TID__
credentials-file: /etc/cloudflared/__TID__.json
ingress:
  - hostname: dokeno.online
    service: http://localhost:3000
  - hostname: www.dokeno.online
    service: http://localhost:3000
  - service: http_status:404
EOF
cat > /etc/systemd/system/cloudflared-dokeno.service <<'EOF'
[Unit]
Description=Cloudflare Tunnel dokeno.online
After=network-online.target dokeno.service
Wants=network-online.target

[Service]
ExecStart=/usr/local/bin/cloudflared tunnel --no-autoupdate --config /etc/cloudflared/config.yml run dokeno
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now cloudflared-dokeno.service >/dev/null 2>&1
systemctl restart cloudflared-dokeno.service
sleep 6
echo "cloudflared: $($CF --version | head -1)"
systemctl is-active cloudflared-dokeno.service
'@
    Invoke-Remote ($remote -replace '__TID__', $tid)
}
Write-Host 'XONG: Do Keno da chay tren VPS.' -ForegroundColor Green
