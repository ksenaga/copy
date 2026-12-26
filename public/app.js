const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const size = b => b < 1024 ? b + ' B' : b < 1048576 ? Math.round(b / 1024) + ' KB' : b < 1073741824 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1073741824).toFixed(2) + ' GB';
const cards = new Map();
let loaded = false, skew = 0, keep = 180000, toastTimer;
const icon = name => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', '#i-' + name);
  s.append(u);
  return s;
};

function toast(s) {
  $('toast').textContent = s;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').hidden = true, 3500);
}
function job(s, bad) {
  const p = el('div', bad ? 'job err' : 'job'), label = el('span', '', s), b = el('button', 'btn', bad ? '閉じる' : '中止');
  b.type = 'button';
  b.onclick = () => p.remove();
  p.append(label, b);
  const bar = bad ? null : el('progress');
  if (bar) { bar.max = 1; bar.value = 0; p.append(bar); }
  $('jobs').append(p);
  return { p, label, b, bar };
}
// 押したボタン自体で結果を知らせる
function done(b, s) {
  const before = [...b.childNodes];
  if (b.dataset.busy) return;
  b.dataset.busy = 1;
  b.replaceChildren(icon('check'), s);
  setTimeout(() => { b.replaceChildren(...before); delete b.dataset.busy; }, 1600);
}

// ---- コピー ----
// http:// のページでは新しいコピー機能が使えないため、従来の方法も用意する
async function copyText(s, b) {
  try {
    if (navigator.clipboard && isSecureContext) await navigator.clipboard.writeText(s);
    else {
      const t = el('textarea', 'offscreen');
      t.value = s;
      t.readOnly = true;
      document.body.append(t);
      t.select();
      t.setSelectionRange(0, s.length);
      const ok = document.execCommand('copy');
      t.remove();
      if (!ok) throw 0;
    }
    done(b, 'コピーしました');
  } catch { toast('コピーできませんでした。文字を長押しして選択してください'); }
}
const canCopyImage = isSecureContext && 'ClipboardItem' in window;
async function copyImage(img, b) {
  try {
    const png = new Promise((ok, no) => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      c.toBlob(b => b ? ok(b) : no(), 'image/png');
    });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    done(b, 'コピーしました');
  } catch { toast('コピーできませんでした。画像を右クリックするか、ダウンロードしてください'); }
}

// ---- 一覧 ----
function linkify(p, s) {
  let at = 0;
  for (const m of s.matchAll(/https?:\/\/[^\s<>"「」『』、。（）]+/g)) {
    const a = el('a', '', m[0]);
    a.href = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer';
    p.append(s.slice(at, m.index), a);
    at = m.index + m[0].length;
  }
  p.append(s.slice(at));
}
const COLORS = {
  pdf: ['#ff8d7a', '#b3261e'],
  'doc docx pages txt md rtf': ['#6db3ff', '#1c4fa8'],
  'xls xlsx csv numbers': ['#5fd39a', '#0f6b42'],
  'ppt pptx key': ['#ffb36b', '#b14a10'],
  'zip rar 7z gz dmg': ['#e2c26a', '#7b5a12'],
  'mp3 m4a wav aac': ['#f58fc0', '#9a2261'],
  'mp4 mov webm m4v': ['#8f9bff', '#3a3aa6'],
};
function tile(text, key, cls = '') {
  const t = el('span', 'tile ' + cls, text);
  const c = Object.entries(COLORS).find(([k]) => k.split(' ').includes(key))?.[1];
  if (c) { t.style.setProperty('--a', c[0]); t.style.setProperty('--b', c[1]); }
  return t;
}
function timer() {
  const t = el('div', 'timer'), left = el('span');
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 58 58');
  const circle = cls => {
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    for (const [k, v] of Object.entries({ cx: 29, cy: 29, r: 25.5, pathLength: 100, class: cls })) c.setAttribute(k, v);
    s.append(c);
    return c;
  };
  circle('track');
  const arc = circle('arc');
  t.title = '消えるまでの時間';
  t.append(s, left);
  return { t, left, arc };
}
function card(d) {
  const c = el('article', 'new'), body = el('div', 'body'), head = el('div', 'head'), about = el('div', 'about');
  const actions = el('div', 'actions'), src = '/files/' + d.id, { t, left, arc } = timer();
  const button = (s, i, f, cls = '') => {
    const b = el('button', 'btn ' + cls);
    b.type = 'button';
    b.append(icon(i), s);
    b.onclick = () => f(b);
    actions.append(b);
    return b;
  };
  const link = (s, i, href, cls = '') => {
    const a = el('a', 'btn ' + cls);
    a.href = href;
    a.append(icon(i), s);
    actions.append(a);
    return a;
  };
  const newTab = a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; };
  const info = (name, meta) => about.append(el('p', 'name', name), el('p', 'meta', meta));
  const media = m => { const w = el('div', 'media'); w.append(m); c.append(w); return w; };

  if (d.kind === 'text') {
    const p = el('p', 'txt');
    linkify(p, d.text);
    const links = p.querySelectorAll('a'), one = links.length === 1 && links[0];
    const site = one && one.hostname.replace(/^www\./, '');
    head.append(site ? tile(site[0].toUpperCase(), '', 'site') : tile('文字', 'txt'), about, t);
    info(site || '文字', d.from + 'から');
    body.append(head, p);
    button('コピー', 'copy', b => copyText(d.text, b), 'primary');
    if (one) newTab(link('開く', 'open', one.href));
  } else {
    const ext = d.name.match(/\.([^.]{1,4})$/)?.[1] || '', mark = tile(ext.toUpperCase() || 'FILE', ext.toLowerCase());
    let img;
    if (d.kind === 'image') {
      img = el('img');
      img.alt = d.name; img.src = src;
      mark.hidden = true;
      const box = media(img);
      img.onerror = () => { box.hidden = true; mark.hidden = false; }; // この端末で表示できない形式
    } else if (d.type?.startsWith('video/')) {
      const v = el('video');
      v.controls = v.playsInline = true; v.preload = 'metadata'; v.src = src;
      media(v);
    }
    head.append(mark, about, t);
    info(d.name, `${d.from}から ${size(d.bytes)}`);
    body.append(head);
    link('ダウンロード', 'down', src + '?download', 'primary').download = d.name;
    if (img && canCopyImage) button('コピー', 'copy', b => copyImage(img, b));
    if (d.type) newTab(link('開く', 'open', src));
  }
  const del = button('', 'trash', async b => {
    b.disabled = true;
    try { if (!(await fetch('/api/items/' + d.id, { method: 'DELETE' })).ok) throw 0; }
    catch { b.disabled = false; toast('削除できませんでした。接続を確認してください'); }
  }, 'del');
  del.title = '削除';
  del.setAttribute('aria-label', `${d.name || '文字'}を削除`);
  body.append(actions);
  c.append(body);
  return { c, d, left, arc };
}
// ---- コピーするもの（URL・文字）と、ダウンロードするもの（写真・ファイル）を分ける ----
const groupOf = d => d.kind === 'text' ? 'copy' : 'down';
let view = 'all';
function setView(v) {
  view = v;
  for (const b of document.querySelectorAll('.views button')) b.setAttribute('aria-pressed', b.dataset.view === v);
  $('lists').dataset.view = v;
}
for (const b of document.querySelectorAll('.views button')) b.onclick = () => { setView(b.dataset.view); scrollTo({ top: 0 }); };
function empty() {
  for (const g of ['copy', 'down']) {
    const n = $('list-' + g).children.length;
    for (const e of document.querySelectorAll('.n-' + g)) e.textContent = n;
    $('g-' + g).classList.toggle('nothing', !n);
  }
  $('lists').hidden = !cards.size;
  document.body.classList.toggle('is-empty', loaded && !cards.size);
  $('empty').hidden = loaded && cards.size > 0;
  if (!loaded || cards.size) return;
  const m = keep / 60000;
  $('empty').replaceChildren(el('strong', '', 'まだ何も届いていません'),
    el('p', '', `URLを貼り付けるか、写真やファイルを選んで送ってください。同じページを開いている端末すべてに届き、${Number.isInteger(m) ? m + '分' : Math.round(keep / 1000) + '秒'}で消えます。`));
}
function showAddress(urls) {
  $('address').hidden = !urls.length;
  if ($('urls').dataset.now === urls.join()) return;
  $('urls').dataset.now = urls.join();
  $('urls').replaceChildren(...urls.map(u => {
    const b = el('button');
    b.append(icon('copy'), u);
    b.type = 'button'; b.title = 'アドレスをコピー';
    b.onclick = () => copyText(u, b);
    return b;
  }));
}
function drop(id) { cards.get(id)?.c.remove(); cards.delete(id); }
let version;
function show({ now, keep: k = 180000, urls = [], version: v, items }) {
  // サーバーが新しくなったら画面も読み直す（入力中・送信中は待つ）
  if (version && v !== version && !$('text').value && !$('jobs').children.length) return location.reload();
  version ||= v;
  keep = k;
  showAddress(urls);
  skew = now - Date.now();
  loaded = true;
  const ids = new Set(items.map(d => d.id));
  for (const id of [...cards.keys()]) if (!ids.has(id)) drop(id);
  const at = { copy: 0, down: 0 };
  for (const d of items) {
    const g = groupOf(d), list = $('list-' + g), i = at[g]++;
    if (!cards.has(d.id)) {
      cards.set(d.id, card(d));
      if (view !== 'all' && view !== g) setView('all'); // 新しく届いたものを隠さない
    }
    const { c } = cards.get(d.id);
    if (list.children[i] !== c) list.insertBefore(c, list.children[i] || null);
  }
  empty();
  tick();
}
function tick() {
  let gone = false;
  for (const [id, { c, d, left, arc }] of cards) {
    const ms = d.expires - Date.now() - skew, s = Math.ceil(ms / 1000);
    if (s <= 0) { drop(id); gone = true; continue; }
    left.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    arc.style.strokeDashoffset = 100 - 100 * Math.min(1, ms / keep);
    c.classList.toggle('soon', s <= 30);
  }
  if (gone) empty();
}
setInterval(tick, 1000);

// ---- 送信 ----
function upload(f, name, j) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/files?name=' + encodeURIComponent(name));
    x.upload.onprogress = e => { 
      if (!e.lengthComputable) return;
      j.bar.value = e.loaded / e.total;
      j.label.textContent = `${name} を送っています ${Math.floor(e.loaded / e.total * 100)}%`;
    };
    x.onload = () => {
      if (x.status === 201) return ok();
      let m; try { m = JSON.parse(x.responseText).error; } catch {}
      no(m || '送れませんでした。');
    };
    x.onerror = () => no('接続が切れました。パソコン側が起動しているか確認してください。');
    x.onabort = () => no(null);
    j.b.onclick = () => x.abort();
    x.send(f);
  });
}
// 送ったものは一覧の先頭に出るので、そこまで戻す
const onPhone = /iPhone|iPad|Android/.test(navigator.userAgent);
const showTop = () => {
  scrollTo({ top: 0 });
  const s = $('scene').classList;
  s.remove('fly');
  s.toggle('back', onPhone);
  requestAnimationFrame(() => requestAnimationFrame(() => s.add('fly')));
};
let queue = Promise.resolve();
function addFiles(list) {
  for (const f of [...list]) {
    const n = new Date(), p = v => String(v).padStart(2, '0');
    const name = f.name && !/^image\.\w+$/i.test(f.name) ? f.name
      : `画像-${p(n.getMonth() + 1)}${p(n.getDate())}-${p(n.getHours())}${p(n.getMinutes())}${p(n.getSeconds())}.${(f.name || '').split('.')[1] || f.type.split('/')[1] || 'bin'}`;
    const j = job(`${name} は順番待ちです`);
    let cancelled = false;
    j.b.onclick = () => { cancelled = true; j.p.remove(); };
    queue = queue.then(async () => {
      if (cancelled) return;
      try { await upload(f, name, j); showTop(); }
      catch (m) { if (m) job(`${name}：${m}`, true); }
      j.p.remove();
    });
  }
}
// 入力に合わせて欄の高さと送るボタンを変える
function fit() {
  const t = $('text');
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 'px';
  $('send').disabled = !t.value.trim();
}
function setText(s) { $('text').value = s; fit(); }
async function sendText() {
  const s = $('text').value;
  if (!s.trim()) return;
  $('send').disabled = true;
  try {
    const r = await fetch('/api/text', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: s });
    if (!r.ok) throw new Error((await r.json()).error);
    if ($('text').value === s) setText('');
    showTop();
  } catch (e) { job(e instanceof TypeError ? '送れませんでした。パソコン側が起動しているか確認してください。' : e.message, true); }
  fit();
}

$('form').onsubmit = e => { e.preventDefault(); sendText(); };
$('text').oninput = fit;
$('text').onkeydown = e => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); sendText(); }
};
for (const id of ['pics', 'files']) $(id).onchange = e => { addFiles(e.target.files); e.target.value = ''; };
addEventListener('paste', e => {
  const text = e.clipboardData.getData('text/plain');
  if (e.clipboardData.files.length && !text) { e.preventDefault(); addFiles(e.clipboardData.files); }
  else if (text && !e.target.closest?.('input,textarea')) { e.preventDefault(); setText($('text').value + text); $('text').focus(); }
});
addEventListener('dragover', e => { e.preventDefault(); $('dropzone').hidden = false; });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('dropzone').hidden = true; });
addEventListener('drop', e => {
  e.preventDefault();
  $('dropzone').hidden = true;
  if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  else setText($('text').value + e.dataTransfer.getData('text/plain'));
});
fit();
// 下に浮いた送信欄に一覧の最後が隠れないようにする
new ResizeObserver(() => document.body.style.setProperty('--dock', $('composer').offsetHeight + 'px')).observe($('composer'));

// ---- 自動更新 ----
let events;
function connect() {
  events?.close();
  events = new EventSource('/api/events');
  events.onmessage = e => { $('offline').hidden = true; 
    try { show(JSON.parse(e.data)); }
    catch (err) { console.error(err); toast('一覧を表示できませんでした。ページを読み込み直してください'); }
  };
  events.onerror = () => { $('offline').hidden = false; };
}
connect();
// スマホで画面を開き直したときは、すぐにつなぎ直す
document.addEventListener('visibilitychange', () => { if (!document.hidden) connect(); });
