/* متجر MEZO — المتجر (الواجهة) */
const CFG = { wa: '201276840850' };
const CATALOG_URL = 'catalog.json';

const CATS = [
  { id: 'women', name: 'حريمي',   sub: 'فساتين · بلوزات · عبايات', ico: '👗' },
  { id: 'youth', name: 'شبابي',   sub: 'تيشيرتات · هودي · بناطيل',  ico: '🧢' },
  { id: 'men',   name: 'رجالي',   sub: 'قمصان · بناطيل · جاكيت',    ico: '👔' },
  { id: 'kids',  name: 'أطفالي',  sub: 'لبس أطفال · أحذية',         ico: '🧸' },
  { id: 'acc',   name: 'إكسسوارات', sub: 'شنط · ساعات · مجوهرات',   ico: '👜' }
];

const money = n => new Intl.NumberFormat('en-US').format(Number(n) || 0) + ' ج.م';
const catName = id => (CATS.find(c => c.id === id) || {}).name || 'منتجات';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function readCache() {
  try { return JSON.parse(localStorage.getItem('mezo.catalog')); } catch (e) { return null; }
}
function writeCache(c) {
  try { localStorage.setItem('mezo.catalog', JSON.stringify(c)); } catch (e) {}
}

async function getCatalog() {
  let local = readCache();
  if (local) paint(local);
  try {
    const r = await fetch(CATALOG_URL + '?t=' + Date.now(), { cache: 'no-store' });
    if (r.ok) {
      const c = await r.json();
      if (!local || c.updated !== local.updated) { writeCache(c); paint(c); }
      else if (!local) paint(c);
      askSWtoCacheImages(c);
      return c;
    }
  } catch (e) { /* أوفلاين */ }
  if (!local) {
    try {
      const r = await fetch(CATALOG_URL, { cache: 'no-store' });
      const c = await r.json();
      writeCache(c); paint(c); return c;
    } catch (e) {}
  }
  return local;
}

function askSWtoCacheImages(c) {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
  const urls = (c.products || []).map(p => p.img).filter(Boolean).slice(0, 60);
  if (urls.length) navigator.serviceWorker.controller.postMessage({ type: 'cache-images', urls });
}

const visible = c => (c.products || []).filter(p => p.available !== false);

function isFresh(p) {
  if (p.createdAt) return (Date.now() - Date.parse(p.createdAt)) < 21 * 864e5;
  return !!p.isNew;
}

function cardHTML(p) {
  const img = esc(p.img || 'icons/placeholder.svg');
  return `<a class="card" href="product.html?id=${encodeURIComponent(p.id)}">
    <div class="card-img"><img src="${img}" alt="${esc(p.name)}" loading="lazy" decoding="async">
      ${isFresh(p) ? '<span class="badge">جديد</span>' : ''}</div>
    <div class="card-body">
      <p class="card-name">${esc(p.name)}</p>
      <p class="card-price"><b>${money(p.price)}</b>${p.oldPrice ? `<s>${money(p.oldPrice)}</s>` : ''}</p>
      <span class="card-cat">${esc(catName(p.cat))}</span>
    </div></a>`;
}

function paint(c) {
  const page = document.body.dataset.page;
  if (page === 'home') {
    const host = document.getElementById('newest');
    if (!host) return;
    const list = visible(c).slice(0, 6);
    host.innerHTML = list.length ? list.map(cardHTML).join('')
      : `<div class="empty" style="grid-column:1/-1">لسه مفيش منتجات. أول ما تتضاف منتجات من صفحة الأدمن هتظهر هنا.</div>`;
    const counts = {};
    (c.products || []).forEach(p => { counts[p.cat] = (counts[p.cat] || 0) + 1; });
    CATS.forEach(k => {
      const el = document.querySelector(`[data-count="${k.id}"]`);
      if (el) { const n = counts[k.id] || 0; el.textContent = n ? `${n} منتج` : k.sub; }
    });
  }
  if (page === 'category') {
    const id = new URLSearchParams(location.search).get('c') || 'women';
    const nm = catName(id);
    const t1 = document.getElementById('catTitle'); if (t1) t1.textContent = nm;
    const t2 = document.getElementById('catCrumb'); if (t2) t2.textContent = nm;
    document.title = nm + ' · متجر MEZO';
    const list = visible(c).filter(p => p.cat === id);
    const host = document.getElementById('list');
    host.innerHTML = list.length ? list.map(cardHTML).join('')
      : `<div class="empty" style="grid-column:1/-1">مفيش منتجات في القسم ده لسه.</div>`;
  }
  if (page === 'product') {
    const id = new URLSearchParams(location.search).get('id');
    const p = (c.products || []).find(x => x.id === id);
    const host = document.getElementById('pdp');
    if (!p) { host.innerHTML = `<div class="empty" style="margin-top:18px">المنتج مش موجود. <a href="index.html" style="color:#0b7a4f">ارجع للمتجر</a></div>`; return; }
    document.title = p.name + ' · متجر MEZO';
    const sizes = (p.sizes || []).length ? `<div class="chips">${p.sizes.map(s => `<span>${esc(s)}</span>`).join('')}</div>` : '';
    const colors = (Array.isArray(p.colors) ? p.colors : []).map(c => typeof c === 'string' ? { name: c } : c);
    const colorPick = colors.length ? `<div class="chips colors" role="group" aria-label="اللون">${colors.map((c, i) => `<button type="button" class="chip${i ? '' : ' on'}" data-color="${i}">${esc(c.name)}</button>`).join('')}</div>` : '';
    host.innerHTML = `
      <div class="pdp-img"><img src="${esc(p.img || 'icons/placeholder.svg')}" alt="${esc(p.name)}"></div>
      <h1>${esc(p.name)}</h1>
      <p class="pdp-price">${money(p.price)}${p.oldPrice ? `<s>${money(p.oldPrice)}</s>` : ''}</p>
      <p class="pdp-meta">${esc(catName(p.cat))}${p.available === false ? ' · خلص من المخزن' : ''}</p>
      ${sizes}
      ${colorPick}
      ${p.desc ? `<p class="pdp-desc">${esc(p.desc)}</p>` : ''}`;
    const wa = document.getElementById('orderBtn');
    const setOrder = c => {
      const price = c && c.price != null ? c.price : p.price;
      const old = c && c.oldPrice != null ? c.oldPrice : p.oldPrice;
      const offer = old ? ` بدل ${money(old)}` : '';
      const line = c ? `\nاللون: ${c.name}` : '';
      const msg = `أطلب من متجر MEZO:\n${p.name}${line}\nالسعر: ${money(price)}${offer}\nرابط المنتج: ${location.href.split('#')[0]}`;
      wa.href = `https://wa.me/${CFG.wa}?text=${encodeURIComponent(msg)}`;
      const pr = host.querySelector('.pdp-price');
      if (pr) pr.innerHTML = `${money(price)}${old ? `<s>${money(old)}</s>` : ''}`;
    };
    setOrder(colors[0]);
    host.querySelectorAll('.chip[data-color]').forEach(b => b.addEventListener('click', () => {
      host.querySelectorAll('.chip[data-color]').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      setOrder(colors[Number(b.dataset.color)]);
    }));
    if (p.available === false) { wa.textContent = 'اسأل عن التوفر'; }
    const share = document.getElementById('shareBtn');
    if (navigator.share) {
      share.addEventListener('click', () => navigator.share({ title: p.name, url: location.href }).catch(() => {}));
    } else { share.hidden = true; }
  }
}

function offlineNote() {
  if (navigator.onLine === false) {
    const n = document.createElement('div');
    n.className = 'note';
    n.style.cssText = 'background:#f6f5f4;border:1px solid #eae9ea;border-radius:10px;padding:8px 12px;margin:10px 0 0';
    n.textContent = 'مفيش نت دلوقتي — بتشوف آخر نسخة محفوظة من المتجر.';
    document.querySelector('main')?.prepend(n);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  offlineNote();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  getCatalog();
});
