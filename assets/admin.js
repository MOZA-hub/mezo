/* متجر MEZO — الأدمن: إضافة وتعديل المنتجات ورفعها على جيت هاب */
const GH = { owner: 'MOZA-hub', repo: 'mezo', branch: 'main' };
const API = window.MEZO_API_BASE || 'https://api.github.com';
const TOKEN_KEY = 'mezo.gh.token';
const CAT_KEY = 'mezo.catalog';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => new Intl.NumberFormat('en-US').format(Number(n) || 0) + ' ج.م';
const CATNAME = { women: 'حريمي', youth: 'شبابي', men: 'رجالي', kids: 'أطفالي', acc: 'إكسسوارات' };

let catalog = { updated: null, products: [] };
let photoB64 = null;

const token = () => localStorage.getItem(TOKEN_KEY) || '';
const setStatus = (el, kind, text) => { const n = $(el); n.className = 'status ' + kind; n.textContent = text; };

/* ---------- جيت هاب ---------- */
async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: {
      'Accept': 'application/vnd.github+json',
      'Authorization': 'token ' + token(),
      'Content-Type': 'application/json',
      ...(opts.headers || {})
    }
  });
  if (!res.ok) {
    let msg = '';
    try { const j = await res.json(); msg = j.message || ''; } catch (e) {}
    throw new Error(msg || ('HTTP ' + res.status));
  }
  return res.status === 204 ? null : res.json();
}

const b64utf8 = str => btoa(unescape(encodeURIComponent(str)));

async function putFile(path, contentBase64, message) {
  let sha = null;
  try {
    const cur = await api(`/repos/${GH.owner}/${GH.repo}/contents/${path}?ref=${GH.branch}`);
    sha = cur.sha;
  } catch (e) { /* الملف جديد */ }
  const body = { message, content: contentBase64, branch: GH.branch };
  if (sha) body.sha = sha;
  return api(`/repos/${GH.owner}/${GH.repo}/contents/${path}`, { method: 'PUT', body: JSON.stringify(body) });
}

/* ---------- الكتالوج ---------- */
async function loadCatalog() {
  try {
    const r = await fetch('catalog.json?t=' + Date.now(), { cache: 'no-store' });
    if (r.ok) { catalog = await r.json(); }
    else throw new Error('no remote');
  } catch (e) {
    try {
      const local = JSON.parse(localStorage.getItem(CAT_KEY));
      if (local) catalog = local;
      else {
        const r2 = await fetch('catalog.json', { cache: 'no-store' });
        catalog = await r2.json();
      }
    } catch (e2) { catalog = { updated: null, products: [] }; }
  }
  if (!Array.isArray(catalog.products)) catalog.products = [];
  localStorage.setItem(CAT_KEY, JSON.stringify(catalog));
  renderList();
}

function renderList() {
  const list = catalog.products || [];
  $('count').textContent = list.length;
  $('alist').innerHTML = list.length ? list.map(p => `
    <div class="arow" data-id="${esc(p.id)}">
      <img src="${esc(p.img || 'icons/placeholder.svg')}" alt="">
      <div class="t"><b>${esc(p.name)}</b><small>${esc(CATNAME[p.cat] || '')} · ${money(p.price)}${p.available === false ? ' · مش متاح' : ''}</small></div>
      <button class="mini" data-act="edit">تعديل</button>
      <button class="mini del" data-act="del">حذف</button>
    </div>`).join('') : `<div class="empty">لسه مفيش منتجات. ابدئي بمنتج جديد من الفورم اللي فوق.</div>`;
  $('clearDemo').hidden = !list.some(p => p.demo);
}

/* ---------- الصور ---------- */
function fileToBase64Chunks(buf) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) s += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
  return btoa(s);
}

function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => res({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('bad image')); };
    img.src = url;
  });
}

async function shrink(file) {
  const { img, url } = await loadImage(file);
  const w0 = img.naturalWidth || img.width;
  const h0 = img.naturalHeight || img.height;
  const max = 1000;
  const sc = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * sc));
  const h = Math.max(1, Math.round(h0 * sc));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(url);
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
  const buf = new Uint8Array(await blob.arrayBuffer());
  return { b64: fileToBase64Chunks(buf), preview: URL.createObjectURL(blob), kb: Math.round(buf.length / 1024) };
}

/* ---------- الاتصال ---------- */
async function checkConnection(silent) {
  if (!token()) { showConnected(false); return false; }
  try {
    const repo = await api(`/repos/${GH.owner}/${GH.repo}`);
    showConnected(true, repo.full_name + ' · ' + (repo.private ? 'خاص' : 'عام'));
    return true;
  } catch (e) {
    showConnected(false);
    if (!silent) setStatus('connectStatus', 'err', 'التوكن مش شغال أو المخزن لسه مش موجود (' + e.message + ')');
    return false;
  }
}

function showConnected(ok, line) {
  $('accountPanel').hidden = !ok;
  $('connectPanel').hidden = !!ok;
  if (ok && line) $('accountLine').textContent = line;
  $('saveBtn').disabled = !ok;
}

/* ---------- الحفظ ---------- */
async function saveProduct(ev) {
  ev.preventDefault();
  const name = $('name').value.trim();
  const price = Number($('price').value);
  if (!name || !(price >= 0)) { setStatus('status', 'err', 'اكتبي اسم المنتج والسعر.'); return; }
  if (!token()) { setStatus('status', 'err', 'اربطي الأدمن الأول من فوق.'); return; }

  const id = $('pid').value || ('p' + Date.now().toString(36));
  const prod = {
    id,
    name,
    price,
    oldPrice: $('oldPrice').value ? Number($('oldPrice').value) : null,
    cat: $('cat').value,
    sizes: $('sizes').value.split(/[,،]/).map(s => s.trim()).filter(Boolean),
    desc: $('desc').value.trim(),
    available: $('available').checked,
    isNew: true,
    createdAt: new Date().toISOString()
  };
  const existing = catalog.products.find(p => p.id === id);
  if (existing && existing.img) prod.img = existing.img;

  $('saveBtn').disabled = true;
  try {
    if (photoB64) {
      setStatus('status', 'wait', 'بترفع الصورة…');
      await putFile(`img/${id}.jpg`, photoB64, 'صورة منتج: ' + name);
      prod.img = `img/${id}.jpg?v=` + Date.now();
    }
    if (!prod.img) prod.img = 'icons/placeholder.svg';

    setStatus('status', 'wait', 'بنشر المنتج…');
    const idx = catalog.products.findIndex(p => p.id === id);
    if (idx >= 0) catalog.products[idx] = { ...catalog.products[idx], ...prod };
    else catalog.products.unshift(prod);
    catalog.updated = new Date().toISOString();

    await putFile('catalog.json', b64utf8(JSON.stringify(catalog, null, 1)), 'منتج: ' + name);
    localStorage.setItem(CAT_KEY, JSON.stringify(catalog));
    setStatus('status', 'ok', 'تم ✅ المنتج اتنشر. هيظهر في المتجر خلال دقيقة تقريبًا.');
    resetForm();
    renderList();
  } catch (e) {
    setStatus('status', 'err', 'مش عارف أنشر: ' + e.message);
  } finally {
    $('saveBtn').disabled = !token();
  }
}

function resetForm() {
  $('pid').value = '';
  $('productForm').reset();
  $('available').checked = true;
  $('photoPrev').src = 'icons/placeholder.svg';
  photoB64 = null;
  $('formTitle').textContent = '2) منتج جديد';
}

async function removeProduct(id) {
  const p = catalog.products.find(x => x.id === id);
  if (!p) return;
  if (!confirm('تحذفي «' + p.name + '»؟')) return;
  try {
    catalog.products = catalog.products.filter(x => x.id !== id);
    catalog.updated = new Date().toISOString();
    setStatus('listStatus', 'wait', 'بنحذف…');
    await putFile('catalog.json', b64utf8(JSON.stringify(catalog, null, 1)), 'حذف منتج: ' + p.name);
    localStorage.setItem(CAT_KEY, JSON.stringify(catalog));
    setStatus('listStatus', 'ok', 'اتحذف ✅');
    renderList();
  } catch (e) { setStatus('listStatus', 'err', 'مش عارف أحذف: ' + e.message); }
}

function editProduct(id) {
  const p = catalog.products.find(x => x.id === id);
  if (!p) return;
  $('pid').value = p.id;
  $('name').value = p.name || '';
  $('price').value = p.price ?? '';
  $('oldPrice').value = p.oldPrice || '';
  $('cat').value = p.cat || 'women';
  $('sizes').value = (p.sizes || []).join(', ');
  $('desc').value = p.desc || '';
  $('available').checked = p.available !== false;
  $('photoPrev').src = p.img || 'icons/placeholder.svg';
  photoB64 = null;
  $('formTitle').textContent = 'تعديل: ' + p.name;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------- ربط الأحداث ---------- */
document.addEventListener('DOMContentLoaded', async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  $('connectBtn').addEventListener('click', async () => {
    const t = $('token').value.trim();
    if (!t) { setStatus('connectStatus', 'err', 'الصقي التوكن الأول.'); return; }
    localStorage.setItem(TOKEN_KEY, t);
    setStatus('connectStatus', 'wait', 'بنتأكد من الاتصال…');
    const ok = await checkConnection();
    if (ok) setStatus('connectStatus', 'ok', 'تمام، الأدمن متصل.');
    $('token').value = '';
  });

  $('logoutBtn').addEventListener('click', () => {
    localStorage.removeItem(TOKEN_KEY);
    showConnected(false);
    setStatus('connectStatus', 'wait', 'اتشال المفتاح من الجهاز.');
  });

  $('photo').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const out = await shrink(f);
      photoB64 = out.b64;
      $('photoPrev').src = out.preview;
      setStatus('status', 'wait', 'الصورة اتظبطت (' + out.kb + ' كيلوبايت).');
    } catch (err) { setStatus('status', 'err', 'مش عارف أقرا الصورة دي.'); }
  });

  $('productForm').addEventListener('submit', saveProduct);
  $('resetBtn').addEventListener('click', resetForm);

  $('alist').addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = btn.closest('.arow').dataset.id;
    if (btn.dataset.act === 'del') removeProduct(id);
    else editProduct(id);
  });

  $('clearDemo').addEventListener('click', async () => {
    if (!confirm('نمسح كل المنتجات التجريبية؟')) return;
    try {
      catalog.products = catalog.products.filter(p => !p.demo);
      catalog.updated = new Date().toISOString();
      await putFile('catalog.json', b64utf8(JSON.stringify(catalog, null, 1)), 'مسح المنتجات التجريبية');
      localStorage.setItem(CAT_KEY, JSON.stringify(catalog));
      setStatus('listStatus', 'ok', 'المنتجات التجريبية اتشالت ✅');
      renderList();
    } catch (e) { setStatus('listStatus', 'err', 'مش عارف: ' + e.message); }
  });

  const ok = await checkConnection(true);
  showConnected(ok);
  await loadCatalog();
});
