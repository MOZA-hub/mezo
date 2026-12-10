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
let canWrite = false;
let busy = false;
let pending = null;      // { kind:'one', id } | { kind:'demo' }

const token = () => localStorage.getItem(TOKEN_KEY) || '';

/* ================= تخزين مؤقت على الجهاز (IndexedDB) =================
   عشان لو المتصفح عمل reload وانتِ بتختاري صورة (بيحصل جوه واتساب
   وفي الموبايلات اللي ذاكرتها قليلة) البيانات والصورة ما يضيعوش. */
const DB_NAME = 'mezo-admin', STORE = 'kv';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kvSet(k, v) {
  try {
    const db = await idb();
    return await new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(v, k);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch (e) { /* مفيش IndexedDB */ }
}
async function kvGet(k) {
  try {
    const db = await idb();
    return await new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readonly');
      const rq = tx.objectStore(STORE).get(k);
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
  } catch (e) { return undefined; }
}
async function kvDel(k) {
  try {
    const db = await idb();
    return await new Promise(res => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(k);
      tx.oncomplete = () => res();
    });
  } catch (e) {}
}

/* ================= حالة الفورم ================= */
const FORM_FIELDS = ['pid', 'name', 'price', 'oldPrice', 'cat', 'sizes', 'desc'];
let saveTimer = null;
function saveFormSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const o = {};
    FORM_FIELDS.forEach(f => { const el = $(f); if (el) o[f] = el.value; });
    o.available = $('available') ? $('available').checked : true;
    kvSet('form', o);
  }, 300);
}
async function restoreForm() {
  const o = await kvGet('form');
  if (!o) return false;
  let any = false;
  FORM_FIELDS.forEach(f => { const el = $(f); if (el && o[f]) { el.value = o[f]; any = true; } });
  if (typeof o.available === 'boolean' && $('available')) $('available').checked = o.available;
  if ($('pid') && $('pid').value) $('formTitle').textContent = 'تعديل منتج محفوظ';
  return any;
}
async function restorePhoto() {
  const saved = await kvGet('photo');
  if (saved && saved.b64) {
    photoB64 = saved.b64;
    $('photoPrev').src = 'data:image/jpeg;base64,' + saved.b64;
    setStatus('status', 'wait', 'الصورة اللي اخترتيها لسه محفوظة (' + (saved.kb || '?') + ' كيلوبايت). كمّلي بيانات المنتج واضغطي حفظ.');
    return true;
  }
  const raw = await kvGet('photoRaw');
  if (raw && raw.size) {
    try {
      setStatus('status', 'wait', 'بنجهّز الصورة اللي اخترتيها…');
      await handlePhoto(raw, true);
      return true;
    } catch (e) {}
  }
  return false;
}
async function clearDraft() {
  await kvDel('form'); await kvDel('photo'); await kvDel('photoRaw');
}

/* ================= رسائل ================= */
function setStatus(el, kind, text) {
  const n = $(el);
  if (!n) return;
  n.className = 'status ' + kind;
  n.textContent = text;
}
function clearStatus(el) {
  const n = $(el);
  if (!n) return;
  n.className = 'status';
  n.textContent = '';
}
function friendly(e) {
  const m = String((e && e.message) || e);
  if (/Requires authentication|Bad credentials/i.test(m)) return 'التوكن مش مقبول. امسحيه واربطي توكن جديد فيه صلاحية repo.';
  if (/not have permission|Forbidden|403/i.test(m)) return 'التوكن مش فيه صلاحية تعديل المخزن. لازم يكون فيه صلاحية repo (أو Contents: Read and write).';
  if (/sha|does not match|409|422/i.test(m)) return 'حد تاني عدّل المنتجات في نفس اللحظة. اسحبي الصفحة وحاولي تاني.';
  if (/Not Found|404/i.test(m)) return 'مش لاقي المخزن أو الملف. اتأكدي إن التوكن بتاع الحساب الصح.';
  if (/rate limit/i.test(m)) return 'جيت هاب بيقول استنى شوية (محاولات كتير). استني دقيقة وجربي.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'مفيش نت أو الاتصال بجيت هاب اتقطع. جربي تاني والنت شغال.';
  return 'مش عارف أكمل: ' + m;
}

/* ================= جيت هاب ================= */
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

/* ================= الكتالوج ================= */
async function loadCatalog() {
  try {
    const r = await fetch('catalog.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('remote ' + r.status);
    catalog = await r.json();
  } catch (e) {
    try {
      const local = JSON.parse(localStorage.getItem(CAT_KEY));
      catalog = local || { updated: null, products: [] };
    } catch (e2) { catalog = { updated: null, products: [] }; }
  }
  if (!Array.isArray(catalog.products)) catalog.products = [];
  localStorage.setItem(CAT_KEY, JSON.stringify(catalog));
  renderList();
}

function renderList() {
  const list = catalog.products || [];
  $('count').textContent = list.length;
  $('updated').textContent = catalog.updated
    ? 'آخر تحديث ' + new Date(catalog.updated).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })
    : '';
  $('alist').innerHTML = list.length ? list.map(rowHTML).join('')
    : `<div class="empty">لسه مفيش منتجات. ابدئي بمنتج جديد من الفورم اللي فوق.</div>`;

  const demoCount = list.filter(p => p.demo).length;
  $('clearDemoWrap').hidden = demoCount === 0;
  $('clearDemo').textContent = 'امسحي ' + demoCount + ' منتج تجريبي';
  const demoConfirm = pending && pending.kind === 'demo';
  $('clearDemo').hidden = demoConfirm;
  $('clearDemoYes').hidden = !demoConfirm;
  $('clearDemoNo').hidden = !demoConfirm;
  if (demoConfirm) $('clearDemoYes').textContent = 'متأكدة؟ امسحي ' + demoCount;
}

function rowHTML(p) {
  const confirming = pending && pending.kind === 'one' && pending.id === p.id;
  const buttons = confirming
    ? `<button class="mini del" data-act="del-yes">امسح</button>
       <button class="mini" data-act="del-no">إلغاء</button>`
    : `<button class="mini" data-act="edit">تعديل</button>
       <button class="mini del" data-act="del">حذف</button>`;
  return `<div class="arow" data-id="${esc(p.id)}">
      <img src="${esc(p.img || 'icons/placeholder.svg')}" alt="">
      <div class="t"><b>${esc(p.name)}</b><small>${esc(CATNAME[p.cat] || '')} · ${money(p.price)}${p.available === false ? ' · مش متاح' : ''}${p.demo ? ' · تجريبي' : ''}</small></div>
      ${buttons}
    </div>`;
}

/* ================= الصور ================= */
const MAX_SIDE = 1000;
const MAX_BYTES = 25 * 1024 * 1024;

function toB64(buf) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) s += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
  return btoa(s);
}

async function encodeCanvas(cv) {
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
  const buf = new Uint8Array(await blob.arrayBuffer());
  return { b64: toB64(buf), kb: Math.round(buf.length / 1024) };
}

function fit(w0, h0) {
  const sc = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  return { w: Math.max(1, Math.round(w0 * sc)), h: Math.max(1, Math.round(h0 * sc)) };
}

/* مسار ١: createImageBitmap مع تصغير أثناء الفك — أخف على الذاكرة */
async function shrinkBitmap(file) {
  if (typeof createImageBitmap !== 'function') throw new Error('no-bitmap');
  const opt = { resizeWidth: MAX_SIDE * 1.2, resizeQuality: 'high' };
  const bmp = await Promise.race([
    createImageBitmap(file, opt),
    new Promise((_, rej) => setTimeout(() => rej(new Error('bitmap-timeout')), 5000))
  ]);
  const { w, h } = fit(bmp.width, bmp.height);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return encodeCanvas(cv);
}

/* مسار ٢: صورة + canvas (للمتصفحات القديمة) */
async function shrinkImg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('bad-image'));
      im.src = url;
    });
    const { w, h } = fit(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(img, 0, 0, w, h);
    return await encodeCanvas(cv);
  } finally { URL.revokeObjectURL(url); }
}

async function shrink(file) {
  if (!file) throw new Error('no-file');
  if (file.size > MAX_BYTES) throw new Error('too-big');
  if (file.size > 2.5 * 1024 * 1024) {
    try { return await shrinkBitmap(file); } catch (e) { /* نكمل بالطريقة التانية */ }
  }
  return shrinkImg(file);
}

/* معالجة الصورة مع حفظها قبل أي حاجة، واسترجاعها لو الصفحة اتعملت reload */
async function handlePhoto(file, silent) {
  await kvSet('photoRaw', file);           // نحفظ الأصل الأول
  if (!silent) setStatus('status', 'wait', 'بنجهّز الصورة…');
  let out;
  try {
    out = await shrink(file);
  } catch (e) {
    if (String(e.message) === 'too-big') {
      setStatus('status', 'err', 'الصورة كبيرة جدًا (أكبر من 25 ميجا). اختاري صورة أصغر.');
    } else {
      setStatus('status', 'err', 'مش عارف أقرا الصورة دي. جربي صورة تانية من الكاميرا أو المعرض.');
    }
    throw e;
  }
  photoB64 = out.b64;
  $('photoPrev').src = 'data:image/jpeg;base64,' + out.b64;
  await kvSet('photo', { b64: out.b64, kb: out.kb });
  await kvDel('photoRaw');
  setStatus('status', 'wait', 'الصورة جاهزة (' + out.kb + ' كيلوبايت). كمّلي البيانات واضغطي حفظ ونشر.');
  return out;
}

/* ================= الاتصال ================= */
async function checkConnection(silent) {
  if (!token()) { showConnected(false); return false; }
  try {
    const repo = await api(`/repos/${GH.owner}/${GH.repo}`);
    canWrite = !!(repo.permissions && repo.permissions.push);
    showConnected(true, repo.full_name + ' · ' + (repo.private ? 'خاص' : 'عام') + (canWrite ? '' : ' · التوكن للقراءة بس'));
    if (!canWrite) setStatus('connectStatus', 'err', 'التوكن شغال للقراءة بس. اعملي توكن فيه صلاحية repo عشان تقدري تنشري.');
    loadTeam();
    return true;
  } catch (e) {
    canWrite = false;
    showConnected(false);
    if (!silent) setStatus('connectStatus', 'err', friendly(e));
    return false;
  }
}

function showConnected(ok, line) {
  $('accountPanel').hidden = !ok;
  $('connectPanel').hidden = !!ok;
  $('teamPanel').hidden = !ok;
  if (ok && line) $('accountLine').textContent = line;
  $('saveBtn').disabled = !ok || !canWrite;
}

/* ================= نشر تغيير ================= */
async function publishChange(mutate, message, statusEl, okText) {
  if (!token()) { setStatus(statusEl, 'err', 'اربطي التوكن الأول من فوق.'); return; }
  if (!canWrite) { setStatus(statusEl, 'err', 'التوكن مش فيه صلاحية تعديل.'); return; }
  if (busy) { setStatus(statusEl, 'err', 'استني شوية، فيه عملية شغالة.'); return; }
  busy = true;
  try {
    setStatus(statusEl, 'wait', 'بنحفظ التغيير على جيت هاب…');
    mutate();
    catalog.updated = new Date().toISOString();
    await putFile('catalog.json', b64utf8(JSON.stringify(catalog, null, 1)), message);
    localStorage.setItem(CAT_KEY, JSON.stringify(catalog));
    pending = null;
    renderList();
    setStatus(statusEl, 'ok', okText + ' — المتجر هيتحدث خلال دقيقة.');
  } catch (e) {
    setStatus(statusEl, 'err', friendly(e));
    await loadCatalog();
  } finally {
    busy = false;
  }
}

/* ================= حفظ المنتج ================= */
async function saveProduct(ev) {
  ev.preventDefault();
  const name = $('name').value.trim();
  const price = Number($('price').value);
  if (!name || !(price >= 0)) { setStatus('status', 'err', 'اكتبي اسم المنتج والسعر.'); return; }
  if (!token()) { setStatus('status', 'err', 'اربطي الأدمن الأول من فوق.'); return; }
  if (busy) return;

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
    createdAt: new Date().toISOString()
  };
  const existing = catalog.products.find(p => p.id === id);
  if (existing) {
    prod.img = existing.img;
    prod.createdAt = existing.createdAt || prod.createdAt;
    if (existing.demo) prod.demo = true;
  }

  busy = true;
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
    await clearDraft();
    setStatus('status', 'ok', 'تم ✅ المنتج اتنشر. هيظهر في المتجر خلال دقيقة.');
    resetForm(true);
    renderList();
  } catch (e) {
    setStatus('status', 'err', friendly(e));
    await loadCatalog();
  } finally {
    busy = false;
    $('saveBtn').disabled = !token() || !canWrite;
  }
}

function resetForm(keepStatus) {
  $('pid').value = '';
  $('productForm').reset();
  $('available').checked = true;
  $('photoPrev').src = 'icons/placeholder.svg';
  photoB64 = null;
  $('formTitle').textContent = '2) منتج جديد';
  if (!keepStatus) clearStatus('status');
}

/* ================= الحذف ================= */
function doDelete(id) {
  const p = catalog.products.find(x => x.id === id);
  if (!p) return;
  publishChange(
    () => { catalog.products = catalog.products.filter(x => x.id !== id); },
    'حذف منتج: ' + p.name,
    'listStatus',
    'اتحذف «' + p.name + '» ✅'
  );
}

function doClearDemo() {
  const n = catalog.products.filter(p => p.demo).length;
  publishChange(
    () => { catalog.products = catalog.products.filter(p => !p.demo); },
    'مسح المنتجات التجريبية',
    'listStatus',
    'اتشالوا ' + n + ' منتج تجريبي ✅'
  );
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
  pending = null;
  saveFormSoon();
  renderList();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ================= الأدمن التاني ================= */
async function loadTeam() {
  try {
    const raw = await api(`/repos/${GH.owner}/${GH.repo}/collaborators`);
    const collabs = Array.isArray(raw) ? raw : [];
    let invites = [];
    try {
      const inv = await api(`/repos/${GH.owner}/${GH.repo}/invitations`);
      invites = Array.isArray(inv) ? inv : [];
    } catch (e) { invites = []; }
    const pendingNames = invites.map(i => i.invitee && i.invitee.login).filter(Boolean);
    const rows = collabs.map(c => {
      const perm = c.permissions && c.permissions.admin ? 'أدمن كامل' : (c.permissions && c.permissions.push ? 'يقدر ينشر منتجات' : 'قراءة بس');
      const isPending = pendingNames.includes(c.login);
      return `<div class="arow" style="padding:8px 10px">
        <div class="t"><b>${esc(c.login)}</b><small>${perm}${isPending ? ' · الدعوة لسه معلقة' : ''}</small></div>
      </div>`;
    });
    $('teamList').innerHTML = rows.length ? rows.join('') : '<div class="empty">لسه مفيش حد تاني.</div>';
  } catch (e) {
    $('teamList').innerHTML = '<div class="empty">مش عارف أجيب القائمة (' + esc(friendly(e)) + ')</div>';
  }
}

async function addAdmin() {
  const user = $('collabUser').value.trim().replace(/^@/, '');
  if (!user) { setStatus('collabStatus', 'err', 'اكتبي اسم المستخدم على جيت هاب.'); return; }
  if (!canWrite) { setStatus('collabStatus', 'err', 'التوكن مش فيه صلاحية تعديل.'); return; }
  try {
    setStatus('collabStatus', 'wait', 'بنبعت الدعوة…');
    await api(`/repos/${GH.owner}/${GH.repo}/collaborators/${encodeURIComponent(user)}`, {
      method: 'PUT',
      body: JSON.stringify({ permission: 'push' })
    });
    setStatus('collabStatus', 'ok', 'اتبعتت دعوة لـ ' + user + '. لازم يقبلها من الإيميل أو إشعارات جيت هاب، وبعد كده يفتح صفحة الأدمن ويحط توكن خاص بحسابه.');
    $('collabUser').value = '';
    loadTeam();
  } catch (e) {
    setStatus('collabStatus', 'err', friendly(e) + ' (اتأكدي إن اسم المستخدم مكتوب صح)');
  }
}

/* ================= جوه واتساب / فيسبوك ================= */
function inAppBrowser() {
  const ua = navigator.userAgent || '';
  return /\bwv\b|WhatsApp|FBAN|FBAV|Instagram|Line\/|Twitter/i.test(ua);
}
function showWebViewHint() {
  const el = $('wvHint');
  if (!el) return;
  if (!inAppBrowser()) { el.hidden = true; return; }
  el.hidden = false;
  const a = $('openChrome');
  if (a) {
    a.href = 'intent://moza-hub.github.io/mezo/admin.html#Intent;scheme=https;package=com.android.chrome;end';
  }
}

/* ================= ربط الأحداث ================= */
document.addEventListener('DOMContentLoaded', async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  showWebViewHint();

  $('connectBtn').addEventListener('click', async () => {
    const t = $('token').value.trim();
    if (!t) { setStatus('connectStatus', 'err', 'الصقي التوكن الأول.'); return; }
    localStorage.setItem(TOKEN_KEY, t);
    setStatus('connectStatus', 'wait', 'بنتأكد من الاتصال…');
    const ok = await checkConnection();
    if (ok) setStatus('connectStatus', 'ok', canWrite ? 'تمام، الأدمن متصل ويقدر ينشر.' : 'متصل، بس التوكن للقراءة بس.');
    $('token').value = '';
  });

  $('logoutBtn').addEventListener('click', () => {
    localStorage.removeItem(TOKEN_KEY);
    canWrite = false;
    showConnected(false);
    setStatus('connectStatus', 'wait', 'اتشال المفتاح من الجهاز.');
  });

  $('photo').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try { await handlePhoto(f); } catch (err) { /* الرسالة ظهرت */ }
  });

  $('productForm').addEventListener('input', saveFormSoon);
  $('productForm').addEventListener('change', saveFormSoon);
  $('productForm').addEventListener('submit', saveProduct);
  $('resetBtn').addEventListener('click', async () => { resetForm(); await clearDraft(); });

  $('alist').addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const row = btn.closest('.arow');
    const id = row && row.dataset.id;
    const act = btn.dataset.act;
    if (act === 'del') { pending = { kind: 'one', id }; clearStatus('listStatus'); renderList(); }
    else if (act === 'del-no') { pending = null; renderList(); }
    else if (act === 'del-yes') { doDelete(id); }
    else if (act === 'edit') { editProduct(id); }
  });

  $('clearDemo').addEventListener('click', () => { pending = { kind: 'demo' }; clearStatus('listStatus'); renderList(); });
  $('clearDemoNo').addEventListener('click', () => { pending = null; renderList(); });
  $('clearDemoYes').addEventListener('click', () => doClearDemo());

  $('collabBtn').addEventListener('click', addAdmin);

  /* استرجاع اللي كان مكتوب/متختار قبل أي reload */
  const hadForm = await restoreForm();
  const hadPhoto = await restorePhoto();
  if (hadForm || hadPhoto) {
    setStatus('status', 'wait', 'رجّعت اللي كنتي كاتباه' + (hadPhoto ? ' والصورة اللي اخترتيها' : '') + ' بعد ما الصفحة اتحملت. كمّلي واضغطي حفظ ونشر.');
  }

  const ok = await checkConnection(true);
  showConnected(ok);
  await loadCatalog();
});
