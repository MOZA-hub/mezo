/* متجر MEZO — service worker */
const VERSION = '2636b95afd0d';
const CUR = 'mezo-' + VERSION;

const SHELL = [
  './',
  'index.html',
  'category.html',
  'product.html',
  'admin.html',
  'offline.html',
  'manifest.webmanifest',
  'assets/app.css',
  'assets/fonts.css',
  'assets/app.js',
  'assets/admin.js',
  'catalog.json',
  'icons/favicon.ico',
  'icons/favicon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon-180.png',
  'assets/fonts/Alexandria-400-arabic.woff2',
  'assets/fonts/Alexandria-400-latin.woff2',
  'assets/fonts/IBMPlexSansArabic-400-arabic.woff2',
  'assets/fonts/IBMPlexSansArabic-400-latin.woff2',
  'assets/fonts/IBMPlexSansArabic-500-arabic.woff2',
  'assets/fonts/IBMPlexSansArabic-500-latin.woff2',
  'assets/fonts/IBMPlexSansArabic-600-arabic.woff2',
  'assets/fonts/IBMPlexSansArabic-600-latin.woff2'
];

const norm = u => { const x = new URL(u); x.search = ''; x.hash = ''; return x.href; };

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CUR);
    await Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    /* نحفظ نسخة من كتالوج المتجر وصور المنتجات عشان تشتغل أوفلاين */
    try {
      const r = await fetch('catalog.json?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) {
        const txt = await r.text();
        await c.put(norm(new URL('catalog.json', self.registration.scope).href),
                    new Response(txt, { headers: { 'Content-Type': 'application/json' } }));
        const cat = JSON.parse(txt);
        const imgs = (cat.products || []).map(p => p.img).filter(Boolean).slice(0, 60);
        await Promise.all(imgs.map(u => c.add(new Request(u, { mode: 'cors' })).catch(() => {})));
      }
    } catch (err) { /* أوفلاين وقت التركيب */ }
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CUR).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'cache-images' && Array.isArray(d.urls)) {
    e.waitUntil((async () => {
      const c = await caches.open(CUR);
      await Promise.all(d.urls.map(u => c.add(new Request(u, { mode: 'cors' })).catch(() => {})));
    })());
  }
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  /* صفحات: الشبكة الأول، ولو مفيش نت نستخدم المحفوظ */
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const net = await Promise.race([
          fetch(req),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))
        ]);
        const c = await caches.open(CUR);
        c.put(req, net.clone()).catch(() => {});
        return net;
      } catch (err) {
        const hit = await caches.match(req, { ignoreSearch: true });
        return hit || (await caches.match('index.html')) || (await caches.match('offline.html'));
      }
    })());
    return;
  }

  /* الكتالوج: الشبكة الأول عشان المنتج الجديد يظهر على طول */
  if (url.pathname.endsWith('/catalog.json')) {
    e.respondWith((async () => {
      const key = norm(req.url);
      try {
        const net = await Promise.race([
          fetch(req),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))
        ]);
        if (net.ok) { const c = await caches.open(CUR); c.put(key, net.clone()).catch(() => {}); }
        return net;
      } catch (err) {
        const hit = await caches.match(key);
        return hit || new Response('{}', { headers: { 'Content-Type': 'application/json' } });
      }
    })());
    return;
  }

  /* ملفات الموقع نفسه */
  if (url.origin === location.origin) {
    e.respondWith((async () => {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok) { const c = await caches.open(CUR); c.put(req, res.clone()).catch(() => {}); }
        return res;
      } catch (err) {
        return hit || Response.error();
      }
    })());
    return;
  }

  /* صور المنتجات وكتالوج جيت هاب */
  e.respondWith((async () => {
    const key = norm(req.url);
    const hit = await caches.match(key);
    if (hit) {
      fetch(req).then(res => { if (res.ok) caches.open(CUR).then(c => c.put(key, res.clone())).catch(() => {}); }).catch(() => {});
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') {
        const c = await caches.open(CUR);
        c.put(key, res.clone()).catch(() => {});
      }
      return res;
    } catch (err) {
      return new Response('', { status: 504 });
    }
  })());
});
