// 同じWi-Fi内のスマホとパソコンで、URL・画像・ファイルを受け渡すサーバー
//   npm run dev -- --host              スマホからも開ける（ポート3000）
//   npm run dev                        このパソコンだけ（ポート3000）
//   npm run dev -- --host --port 3001  ポートを変える
const http = require('http');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { randomUUID } = require('crypto');
const { pipeline } = require('stream/promises');

const KEEP_MS = 3 * 60 * 1000; // 送ってから消えるまでの時間（3分）
const MAX_FILE = 4 * 1024 ** 3; // 1ファイルの上限（4GB）
const MAX_TEXT = 1024 * 1024; // 文字の上限（1MB）

const args = process.argv.slice(2);
const lan = args.includes('--host');
const port = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : 3000;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('--port には1〜65535の数字を指定してください。');
  process.exit(1);
}

const TMP = path.join(os.tmpdir(), `copy-transfer-${port}`);
const PAGES = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
};
// ブラウザ内でそのまま開いてよい形式。HTMLやSVGなどは必ずダウンロードにする
const INLINE = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', pdf: 'application/pdf',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', txt: 'text/plain; charset=utf-8',
};
const typeOf = name => INLINE[path.extname(name).slice(1).toLowerCase()];

// 画面のファイルが変わったら、開いている画面に読み直させるための印
const VERSION = Math.max(...Object.values(PAGES).map(([f]) => fs.statSync(path.join(__dirname, 'public', f)).mtimeMs));

const items = new Map();
const viewers = new Set();

const fail = (status, message) => Object.assign(new Error(message), { status });
const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const fileOf = id => path.join(TMP, id);
// スマホから開くためのアドレス
const phoneUrls = () => !lan ? [] : Object.values(os.networkInterfaces()).flat()
  .filter(n => n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.'))
  .map(n => `http://${n.address}${port === 80 ? '' : ':' + port}`);
const listing = () => {
  const now = Date.now();
  const list = [...items.values()].filter(x => x.expires > now).sort((a, b) => b.at - a.at);
  return `data: ${JSON.stringify({ now, keep: KEEP_MS, urls: phoneUrls(), version: VERSION, items: list })}\n\n`;
};
const announce = () => { const s = listing(); for (const v of viewers) v.write(s); };

function add(item) {
  const at = Date.now();
  const x = { id: randomUUID(), ...item, at, expires: at + KEEP_MS };
  items.set(x.id, x);
  announce();
  return x;
}
function remove(id) {
  const x = items.get(id);
  if (!x) return;
  items.delete(id);
  if (x.kind !== 'text') fs.rm(fileOf(id), { force: true }, () => {});
}
// スリープから復帰した直後でも確実に消えるよう、毎秒時刻を見て判断する
setInterval(() => {
  const old = [...items.values()].filter(x => x.expires <= Date.now());
  if (!old.length) return;
  old.forEach(x => remove(x.id));
  announce();
}, 1000);
setInterval(() => { for (const v of viewers) v.write(': ping\n\n'); }, 20000);

const deviceOf = req => {
  const ua = req.headers['user-agent'] || '';
  return /iPhone|iPod|Android.*Mobile/.test(ua) ? 'スマホ' : /iPad|Android/.test(ua) ? 'タブレット' : 'パソコン';
};

async function receiveText(req, res) {
  const parts = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_TEXT) throw fail(413, '文字が長すぎます。テキストファイルにして送ってください。');
    parts.push(c);
  }
  const text = Buffer.concat(parts).toString('utf8').trim();
  if (!text) throw fail(400, '文字が入力されていません。');
  json(res, 201, add({ kind: 'text', text, from: deviceOf(req) }));
}

async function receiveFile(req, res, url) {
  const name = (url.searchParams.get('name') || 'ファイル').replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 200);
  if (Number(req.headers['content-length']) > MAX_FILE) throw fail(413, '1つ4GBまで送れます。');
  const id = randomUUID();
  let bytes = 0;
  try {
    await pipeline(req, async function* (src) {
      for await (const c of src) {
        bytes += c.length;
        if (bytes > MAX_FILE) throw fail(413, '1つ4GBまで送れます。');
        yield c;
      }
    }, fs.createWriteStream(fileOf(id), { mode: 0o600 }));
  } catch (e) {
    fs.rm(fileOf(id), { force: true }, () => {});
    throw e.code === 'ENOSPC' ? fail(507, 'パソコンの空き容量が足りません。') : e;
  }
  const type = typeOf(name) || '';
  const kind = type.startsWith('image/') || /\.svg$/i.test(name) ? 'image' : 'file';
  json(res, 201, add({ id, kind, name, type, bytes, from: deviceOf(req) }));
}

function sendFile(req, res, id, url) {
  const x = items.get(id);
  if (!x || x.kind === 'text' || x.expires <= Date.now()) throw fail(404, 'このファイルは時間が過ぎたため消えました。');
  const svg = /\.svg$/i.test(x.name);
  const type = typeOf(x.name) || (svg ? 'image/svg+xml' : 'application/octet-stream');
  const inline = typeOf(x.name) && !url.searchParams.has('download');
  const encoded = encodeURIComponent(x.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const head = {
    'Content-Type': type,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  if (!inline) head['Content-Security-Policy'] = 'sandbox';
  let start = 0, end = x.bytes - 1, status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
    else start = Math.max(0, x.bytes - Number(m[2]));
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${x.bytes}` }); return res.end(); }
    status = 206;
    head['Content-Range'] = `bytes ${start}-${end}/${x.bytes}`;
  }
  head['Content-Length'] = x.bytes ? end - start + 1 : 0;
  res.writeHead(status, head);
  if (req.method === 'HEAD' || !x.bytes) return res.end();
  pipeline(fs.createReadStream(fileOf(id), { start, end }), res).catch(() => res.destroy());
}

async function handle(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  // 外部サイトを経由した読み書きを防ぐ
  const host = req.headers.host || '';
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!net.isIP(name) && name !== 'localhost' && !name.endsWith('.local')) throw fail(403, 'このアドレスからは使えません。');
  const { origin } = req.headers;
  if (origin && origin !== `http://${host}`) throw fail(403, '別のサイトからは操作できません。');

  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const id = p.match(/^\/(?:files|api\/items)\/([\w-]{36})$/)?.[1];
  const read = req.method === 'GET' || req.method === 'HEAD';

  if (read && PAGES[p]) {
    const [file, type] = PAGES[p];
    res.writeHead(200, {
      'Content-Type': `${type}; charset=utf-8`,
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'",
    });
    return res.end(fs.readFileSync(path.join(__dirname, 'public', file)));
  }
  if (req.method === 'GET' && p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    res.write('retry: 1500\n' + listing());
    viewers.add(res);
    return res.on('close', () => viewers.delete(res));
  }
  if (read && p.startsWith('/files/') && id) return sendFile(req, res, id, url);
  if (req.method === 'POST' && p === '/api/text') return receiveText(req, res);
  if (req.method === 'POST' && p === '/api/files') return receiveFile(req, res, url);
  if (req.method === 'DELETE' && p.startsWith('/api/items/') && id) {
    remove(id);
    announce();
    return json(res, 200, { ok: true });
  }
  throw fail(404, '見つかりません。');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(e => {
    if (!e.status && !req.destroyed) console.error(e);
    if (res.headersSent || res.destroyed) return res.destroy();
    res.setHeader('Connection', 'close');
    json(res, e.status || 500, { error: e.status ? e.message : 'サーバーでエラーが起きました。' });
  });
});
server.requestTimeout = 0; // 大きなファイルの送信を途中で切らない

server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`ポート${port}は使用中です。すでに起動していないか確認するか、--port 3001 のように別の番号を指定してください。`);
  else if (e.code === 'EACCES') console.error(`ポート${port}を使う権限がありません。--port 3001 のように別の番号を指定してください。`);
  else console.error(e.message);
  process.exit(1);
});

server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  fs.rmSync(TMP, { recursive: true, force: true }); // 前回の残りを消す
  fs.mkdirSync(TMP, { mode: 0o700 });
  const tail = port === 80 ? '' : `:${port}`;
  console.log(`\n  受け渡しページを起動しました（送ったものは${KEEP_MS / 60000}分後に消えます）\n`);
  console.log(`  このパソコン  http://localhost${tail}`);
  if (lan) {
    const urls = phoneUrls();
    for (const u of urls) console.log(`  スマホ        ${u}`);
    if (!urls.length) console.log('  スマホ        Wi-Fiにつながっていません');
  } else console.log('  スマホ        npm run dev -- --host で起動すると使えます');
  if (lan) console.log('\n  スマホでは http:// から番号まで、すべて入力してください（https では開けません）');
  console.log('\n  終了は Ctrl + C\n');
});

for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => {
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(0);
});
