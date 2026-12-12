#!/bin/bash
# Chạy trên VPS (root): phục vụ keno.com.vn qua Caddy, song song với dokeno.online (đi đường hầm Cloudflare).
# DNS: bản ghi A của keno.com.vn và www.keno.com.vn trỏ về IP của VPS.
set -e
export DEBIAN_FRONTEND=noninteractive
if ! command -v caddy >/dev/null; then
  apt-get -o DPkg::Lock::Timeout=300 update -q >/dev/null
  apt-get -o DPkg::Lock::Timeout=300 install -y -q caddy >/dev/null
fi
cat > /etc/caddy/Caddyfile <<'CADDY'
# chứng chỉ xin ở lượt truy cập HTTPS đầu tiên, nên không bị lỗi khi DNS chưa trỏ về
keno.com.vn {
	tls {
		on_demand
	}
	encode gzip
	reverse_proxy 127.0.0.1:3000
}
www.keno.com.vn {
	tls {
		on_demand
	}
	redir https://keno.com.vn{uri} permanent
}
CADDY
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | tail -1
systemctl enable caddy >/dev/null 2>&1
systemctl restart caddy
sleep 3
echo "caddy: $(systemctl is-active caddy)"
