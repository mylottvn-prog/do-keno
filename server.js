// Máy chủ dò kết quả Keno — lấy dữ liệu từ vietlott.vn, không cần cài thư viện.
// Chạy:  node server.js   rồi mở http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const BASE = 'https://vietlott.vn';
const REFERER = BASE + '/vi/trung-thuong/ket-qua-trung-thuong/winning-number-keno';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const PAGE_SIZE = 6;            // số kỳ mỗi trang trên vietlott.vn
const DRAWS_PER_DAY = 119;      // 06:08 → 21:52, 8 phút/kỳ
const MAX_RANGE = 100;
const CACHE_FILE = path.join(__dirname, 'data', 'keno-cache.json');

// ---------- bộ nhớ đệm ----------
const draws = new Map();        // id(số) -> {id, date, numbers}
const days = new Map();         // 'dd/mm/yyyy' -> {firstId, count}
try {
  const c = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  for (const d of c.draws || []) draws.set(d.id, d);
  for (const [k, v] of Object.entries(c.days || {})) days.set(k, v);
  console.log(`Đã nạp ${draws.size} kỳ từ bộ nhớ đệm`);
} catch { /* chưa có cache */ }
let saveTimer = null;
function saveCache() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    const keep = [...draws.values()].sort((a, b) => b.id - a.id).slice(0, 20000);
    fs.writeFile(CACHE_FILE, JSON.stringify({ draws: keep, days: Object.fromEntries(days) }), () => {});
  }, 1000);
}

// ---------- gọi AjaxPro của vietlott ----------
let cookie = '';
let renderInfo = null;
async function ajax(cls, method, body) {
  const res = await fetch(`${BASE}/ajaxpro/${cls}.ashx`, {
    method: 'POST',
    headers: {
      'User-Agent': UA, Referer: REFERER, 'X-AjaxPro-Method': method,
      'Content-Type': 'text/plain; charset=utf-8', ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const sc = res.headers.getSetCookie?.() || [];
  if (sc.length) cookie = sc.map(s => s.split(';')[0]).join('; ');
  if (!res.ok) throw new Error(`vietlott.vn trả về HTTP ${res.status}`);
  const j = JSON.parse(await res.text());
  if (!j.value) throw new Error('Phản hồi không hợp lệ từ vietlott.vn');
  return j.value;
}
async function getRenderInfo() {
  if (!renderInfo) {
    renderInfo = await ajax('Vietlott.Utility.WebEnvironments,Vietlott.Utility',
      'ServerSideFrontEndCreateRenderInfo', { SiteId: 'main.frontend.vi' });
    renderInfo.SiteLang = 'vi';
  }
  return renderInfo;
}
const pad7 = n => String(n).padStart(7, '0');

function parseRows(html) {
  const out = [];
  const rows = html.split(/<tr[\s>]/i).slice(1);
  for (const r of rows) {
    const idm = r.match(/#(\d{7})/);
    const dm = r.match(/(\d{2}\/\d{2}\/\d{4})/);
    const nums = [...r.matchAll(/class="bong_tron[^"]*">\s*(\d{1,2})\s*</g)].map(m => +m[1]);
    if (idm && dm && nums.length === 20) out.push({ id: +idm[1], date: dm[1], numbers: nums });
  }
  return out;
}

async function search({ drawNo = '', date = '', page = 0, total = 0 }) {
  const ri = await getRenderInfo();
  let v;
  try {
    v = await ajax('Vietlott.PlugIn.WebParts.GameKenoCompareWebPart,Vietlott.PlugIn.WebParts', 'ServerSideDrawResult', {
      ORenderInfo: ri, GameId: '6', GameDrawNo: drawNo ? pad7(drawNo) : '', number: '', DrawDate: date,
      ProcessType: 0, OddEven: 2, UpperLower: 2, PageIndex: page, TotalRow: total,
    });
  } catch (e) { renderInfo = null; throw e; }
  if (v.Error) throw new Error(v.InfoMessage || 'Lỗi tra cứu');
  const rows = parseRows(v.HtmlContent || '');
  for (const d of rows) draws.set(d.id, d);
  if (rows.length) saveCache();
  return { rows, total: v.RetNumber || 0 };
}

// ---------- kỳ mới nhất ----------
let latest = null, latestAt = 0, totalRows = 0, latestPromise = null, changedAt = 0;
// Đang trong lúc chờ kết quả? Các kỳ quay cách nhau 8 phút, từ 06:08 đến 21:52 (giờ VN).
function awaitingDraw() {
  const now = Date.now(), day = (now + 7 * 3600e3) % 86400e3, start = 6 * 3600e3 + 8 * 60e3;
  if (day < start || day > 22 * 3600e3) return false;
  return changedAt < now - (day - start) % (8 * 60e3);   // chưa có kỳ mới kể từ giờ quay gần nhất
}
// Trang chủ vietlott.vn đăng kết quả sớm hơn trang tra cứu khoảng 1–2 phút
async function homeRows() {
  const res = await fetch(BASE + '/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`vietlott.vn trả về HTTP ${res.status}`);
  return parseRows(await res.text());
}
async function getLatest(force = false) {
  const hot = awaitingDraw();
  // dùng chung cho mọi người xem: tối đa 1 lượt hỏi / 4 giây khi chờ kết quả, còn lại 8–20 giây
  if (latest && Date.now() - latestAt < (hot ? 4000 : force ? 8000 : 20000)) return latest;
  if (latestPromise) return latestPromise;
  latestPromise = (async () => {
    const [list, home] = await Promise.allSettled([search({ page: 0 }), hot ? homeRows() : []]);
    const rows = [...(list.value?.rows || []), ...(home.value || [])].sort((a, b) => b.id - a.id);
    if (!rows.length) throw list.reason || new Error('Không đọc được kết quả từ vietlott.vn');
    if (list.value) totalRows = list.value.total;
    latestAt = Date.now();
    if (!latest || rows[0].id > latest.id) {             // không bao giờ lùi về kỳ cũ hơn
      if (latest) changedAt = Date.now();
      latest = rows[0];
      if (!draws.has(latest.id)) { draws.set(latest.id, latest); saveCache(); }
    }
    return latest;
  })().finally(() => { latestPromise = null; });
  return latestPromise;
}

// ---------- giờ quay ----------
function vnToday() {
  const d = new Date(Date.now() + 7 * 3600e3);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}
async function dayInfo(date) {
  const today = date === vnToday();
  const c = days.get(date);
  if (c && (!today || latest == null || c.firstId + c.count - 1 >= latest.id || c._at > Date.now() - 20000)) return c;
  const { rows, total } = await search({ date });
  if (!rows.length) return null;
  const info = { firstId: rows[0].id - total + 1, count: total };
  if (today) info._at = Date.now();
  days.set(date, info); saveCache();
  return info;
}
const timeOf = pos => { const m = 360 + 8 * pos; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
function addDays(date, n) {
  const [d, m, y] = date.split('/').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${String(t.getUTCDate()).padStart(2, '0')}/${String(t.getUTCMonth() + 1).padStart(2, '0')}/${t.getUTCFullYear()}`;
}

async function pool(items, limit, fn) {
  const q = [...items]; const workers = [];
  for (let i = 0; i < Math.min(limit, q.length); i++) workers.push((async () => { while (q.length) await fn(q.shift()); })());
  await Promise.all(workers);
}

async function getRange(from, to) {
  const lt = await getLatest();
  const pastIds = [];
  for (let id = from; id <= Math.min(to, lt.id); id++) if (!draws.has(id)) pastIds.push(id);
  // tải theo trang (6 kỳ/trang), sau đó tra từng kỳ còn thiếu
  const pages = [...new Set(pastIds.map(id => Math.floor((lt.id - id) / PAGE_SIZE)))];
  await pool(pages, 4, p => search({ page: p, total: totalRows }).catch(() => {}));
  await pool(pastIds.filter(id => !draws.has(id)), 4, id => search({ drawNo: id }).catch(() => {}));

  // giờ quay
  const dates = new Set();
  for (let id = from; id <= Math.min(to, lt.id); id++) if (draws.has(id)) dates.add(draws.get(id).date);
  dates.add(lt.date);
  const info = {};
  await pool([...dates], 3, async d => { info[d] = await dayInfo(d).catch(() => null); });
  const ltInfo = info[lt.date];
  const ltPos = ltInfo ? lt.id - ltInfo.firstId + 1 : null;

  const list = [];
  for (let id = from; id <= to; id++) {
    if (id <= lt.id) {
      const d = draws.get(id);
      if (!d) { list.push({ id: pad7(id), status: 'missing' }); continue; }
      const di = info[d.date];
      const pos = di ? id - di.firstId + 1 : null;
      list.push({ id: pad7(id), status: 'drawn', date: d.date, time: pos && pos <= DRAWS_PER_DAY ? timeOf(pos) : null, numbers: d.numbers });
    } else {
      let est = null;
      if (ltPos) {
        let pos = ltPos + (id - lt.id), day = 0;
        while (pos > DRAWS_PER_DAY) { pos -= DRAWS_PER_DAY; day++; }
        est = { date: addDays(lt.date, day), time: timeOf(pos) };
      }
      list.push({ id: pad7(id), status: 'pending', estimate: est });
    }
  }
  return { latest: { id: pad7(lt.id), date: lt.date, numbers: lt.numbers, time: ltPos ? timeOf(ltPos) : null }, draws: list };
}

// ---------- bảng cơ cấu trả thưởng (đọc từ vietlott.vn) ----------
const PAYTABLE_URL = BASE + '/vi/choi/keno/gioi-thieu-san-pham-keno';
// Bảng dự phòng — chép từ trang trên, chỉ dùng khi không tải được vietlott.vn
const DEFAULT_PAY = {
  10: { 10: '2 Tỷ*', 9: '150 tr', 8: '8 tr', 7: '710.000', 6: '80.000', 5: '20.000', 0: '10.000' },
  9: { 9: '800 tr *', 8: '12 tr', 7: '1,5 tr', 6: '150.000', 5: '30.000', 4: '10.000', 0: '10.000' },
  8: { 8: '200 tr *', 7: '5 tr', 6: '500.000', 5: '50.000', 4: '10.000', 0: '10.000' },
  7: { 7: '40 tr', 6: '1,2 tr', 5: '100.000', 4: '20.000', 3: '10.000' },
  6: { 6: '12,5 tr', 5: '450.000', 4: '40.000', 3: '10.000' },
  5: { 5: '4,4 tr', 4: '150.000', 3: '10.000' },
  4: { 4: '400.000', 3: '50.000', 2: '10.000' },
  3: { 3: '200.000', 2: '20.000' },
  2: { 2: '90.000' },
  1: { 1: '20.000' },
};
function parseMoney(label) {
  const t = label.replace(/\*/g, '').trim().toLowerCase();
  const m = t.match(/^([\d.,]+)\s*(tỷ|ty|tr|triệu)?$/);
  if (!m) return null;
  const unit = !m[2] ? 1 : (m[2] === 'tr' || m[2] === 'triệu') ? 1e6 : 1e9;
  // kiểu Việt Nam: dấu chấm ngăn nghìn, dấu phẩy thập phân
  return Math.round(parseFloat(m[1].replace(/\./g, '').replace(',', '.')) * unit);
}
function toPay(labels) {
  const pay = {};
  for (const [lvl, row] of Object.entries(labels)) {
    pay[lvl] = {};
    for (const [mt, lab] of Object.entries(row)) pay[lvl][mt] = parseMoney(lab);
  }
  return pay;
}
function parsePaytable(html) {
  const tm = html.match(/<table[^>]*CssTableKeno[^>]*>([\s\S]*?)<\/table>/i);
  if (!tm) return null;
  const rows = tm[1].split(/<tr[\s>]/i).slice(1).map(r =>
    [...r.matchAll(/<(t[hd])[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(c => c[2].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim()));
  if (rows.length < 2) return null;
  const levels = rows[0].slice(1).map(Number);              // 10..1
  if (levels.length !== 10 || levels.some(n => !(n >= 1 && n <= 10))) return null;
  const labels = {};
  for (const l of levels) labels[l] = {};
  for (const r of rows.slice(1)) {
    const match = Number(r[0]);
    if (!(match >= 0 && match <= 10)) continue;
    r.slice(1).forEach((cell, i) => { if (cell) labels[levels[i]][match] = cell; });
  }
  // kiểm tra hợp lệ: đủ 10 bậc, mọi ô đều đọc được thành số tiền, trùng hết số luôn có thưởng
  for (let l = 1; l <= 10; l++) {
    if (!labels[l] || !labels[l][l]) return null;
    for (const lab of Object.values(labels[l])) if (!(parseMoney(lab) > 0)) return null;
  }
  return labels;
}
let paytable = null, paytableAt = 0;
async function getPaytable() {
  if (paytable && Date.now() - paytableAt < 6 * 3600e3) return paytable;
  try {
    const res = await fetch(PAYTABLE_URL, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    const labels = parsePaytable(await res.text());
    if (!labels) throw new Error('Không đọc được bảng trả thưởng trên trang Vietlott');
    paytable = { source: 'vietlott', url: PAYTABLE_URL, fetchedAt: new Date().toISOString(), labels, pay: toPay(labels) };
    paytableAt = Date.now();
  } catch (e) {
    console.error('Bảng trả thưởng:', e.message);
    if (!paytable) paytable = { source: 'default', url: PAYTABLE_URL, fetchedAt: null, labels: DEFAULT_PAY, pay: toPay(DEFAULT_PAY), error: e.message };
    paytableAt = Date.now() - 5.5 * 3600e3; // thử lại sau ~30 phút
  }
  return paytable;
}

// ---------- Người đang truy cập ----------
// Mỗi trình duyệt gửi /api/presence?id=<mã ngẫu nhiên> khoảng 25 giây/lần khi đang mở trang.
// Chỉ lưu mã ngẫu nhiên + thời điểm, không lưu IP hay thông tin cá nhân.
const ONLINE_WINDOW = 60e3;
const presence = new Map();          // id -> lần cuối thấy (ms)
let today = { date: vnToday(), ids: new Set(), peak: 0 };
function presenceTouch(id) {
  const now = Date.now();
  if (today.date !== vnToday()) today = { date: vnToday(), ids: new Set(), peak: 0 };
  if (id) {
    if (!presence.has(id) && presence.size >= 50000) return; // chặn spam
    presence.set(id, now);
    if (today.ids.size < 200000) today.ids.add(id);
  }
  for (const [k, t] of presence) if (now - t > ONLINE_WINDOW) presence.delete(k);
  today.peak = Math.max(today.peak, presence.size);
  return { online: presence.size, today: today.ids.size, peak: today.peak };
}
setInterval(() => presenceTouch(null), 30e3);

// ---------- HTTP ----------
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json; charset=utf-8' };
const SITE = 'https://keno.com.vn';   // tên miền chính: Google, ảnh chia sẻ và sitemap đều trỏ về đây
const ALIAS = new Set(['dokeno.online', 'www.dokeno.online']);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].toLowerCase();
  // Tên miền phụ: chuyển trang về tên miền chính (API vẫn trả lời để tab đang mở không bị lỗi)
  if (ALIAS.has(host) && (req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/')
      && (url.pathname === '/' || /\.html$|^\/(robots\.txt|sitemap\.xml)$/.test(url.pathname))) {
    res.writeHead(301, { Location: SITE + url.pathname + url.search, 'Cache-Control': 'public, max-age=86400' });
    return res.end();
  }
  if (url.pathname === '/robots.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
    return res.end(`User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`);
  }
  if (url.pathname === '/sitemap.xml') {
    const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    return res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${SITE}/</loc><lastmod>${today}</lastmod><changefreq>always</changefreq><priority>1.0</priority></url>\n</urlset>\n`);
  }
  try {
    if (url.pathname === '/api/latest') {
      const lt = await getLatest(url.searchParams.has('force'));
      const r = await getRange(lt.id + 1, lt.id + 1).catch(() => null);
      if (!r) return send(res, 200, { id: pad7(lt.id), date: lt.date, numbers: lt.numbers });
      const nx = r.draws[0];
      return send(res, 200, { ...r.latest, next: { id: nx.id, ...(nx.estimate || {}) }, serverTime: Date.now() });
    }
    if (url.pathname === '/api/paytable') return send(res, 200, await getPaytable());
    if (url.pathname === '/api/recent') {
      // N kỳ đã quay gần nhất (mới nhất trước) cho bảng thống kê
      const n = Math.max(5, Math.min(MAX_RANGE, parseInt(url.searchParams.get('n'), 10) || 100));
      const lt = await getLatest();
      const r = await getRange(lt.id - n + 1, lt.id);
      return send(res, 200, { latest: r.latest, draws: r.draws.filter(d => d.status === 'drawn').reverse() });
    }
    if (url.pathname === '/api/presence') {
      const id = url.searchParams.get('id') || '';
      if (url.searchParams.has('leave') && /^[a-z0-9]{8,40}$/.test(id)) presence.delete(id);
      return send(res, 200, presenceTouch(/^[a-z0-9]{8,40}$/.test(id) && !url.searchParams.has('leave') ? id : null));
    }
    if (url.pathname === '/api/draws') {
      const from = parseInt(url.searchParams.get('from'), 10), to = parseInt(url.searchParams.get('to'), 10);
      if (!(from > 0) || !(to > 0)) return send(res, 400, { error: 'Kỳ bắt đầu/kết thúc không hợp lệ' });
      if (to < from) return send(res, 400, { error: 'Kỳ kết thúc phải lớn hơn hoặc bằng kỳ bắt đầu' });
      if (to - from + 1 > MAX_RANGE) return send(res, 400, { error: `Tối đa ${MAX_RANGE} kỳ mỗi lần dò` });
      return send(res, 200, await getRange(from, to));
    }
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const fp = path.join(__dirname, 'public', path.normalize(file).replace(/^([/\\])+/, ''));
    if (!fp.startsWith(path.join(__dirname, 'public'))) return send(res, 403, { error: 'forbidden' });
    fs.readFile(fp, (err, buf) => {
      if (err) return send(res, 404, { error: 'Không tìm thấy' });
      const head = { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' };
      if (/\.(png|jpg|svg|webmanifest)$/.test(fp)) head['Cache-Control'] = 'public, max-age=86400';
      if (fp.endsWith('.mp3')) {
        Object.assign(head, { 'Cache-Control': 'public, max-age=604800', 'Accept-Ranges': 'bytes' });
        const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');   // iPhone/Safari chỉ phát nhạc khi máy chủ trả được từng đoạn
        if (m && (m[1] || m[2])) {
          const a = m[1] ? +m[1] : Math.max(0, buf.length - +m[2]);
          const b = m[1] && m[2] ? Math.min(+m[2], buf.length - 1) : buf.length - 1;
          if (a > b) { res.writeHead(416, { 'Content-Range': `bytes */${buf.length}` }); return res.end(); }
          res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${buf.length}`, 'Content-Length': b - a + 1 });
          return res.end(buf.subarray(a, b + 1));
        }
      }
      res.writeHead(200, { ...head, 'Content-Length': buf.length });
      res.end(buf);
    });
  } catch (e) {
    console.error(e);
    send(res, 502, { error: 'Không lấy được dữ liệu từ vietlott.vn: ' + e.message });
  }
}).listen(PORT, () => console.log(`Dò Keno đang chạy: http://localhost:${PORT}`));

// làm mới kỳ mới nhất liên tục ở nền
setInterval(() => getLatest(true).catch(() => {}), 30000);
