/* ═══════════════════════════════════════════════════════════════
   DentBreez — عامل الخدمة

   ١) شرط عند متصفحات سطح المكتب لعرض زر «تثبيت» مباشر.
   ٢) يفتح البرنامج بلا إنترنت: تُحفظ نسخة من الصفحة وأيقوناتها
      وخطوطها على الجهاز. البيانات نفسها في قاعدة الجهاز (IndexedDB)
      وتُرفع حين يعود الاتصال — هذا الملف يضمن فقط أن الصفحة تُفتح.

   الشبكة أولاً دائماً للصفحة: ما دام الاتصال قائماً يصل أحدث إصدار
   فوراً ولا يبقى أحد على نسخة قديمة. النسخة المحفوظة احتياط فقط
   حين تنقطع الشبكة أو تتأخّر (إنترنت ضعيف يتعلّق بلا ردّ).
   ═══════════════════════════════════════════════════════════ */

const SHELL = 'db-shell-v1';     /* الصفحة والأيقونات */
const FONTS = 'db-fonts-v1';     /* خطوط Google — لا تتغيّر */
const PAGE  = 'index.html';
const ASSETS = [PAGE, 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-192.png',
  'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'];
const NET_WAIT = 4000;           /* مهلة الشبكة قبل فتح النسخة المحفوظة */

const at = p => new URL(p, self.registration.scope).href;

self.addEventListener('install', e => {
  self.skipWaiting();
  /* ملف ناقص لا يُفشل التثبيت: كل ملف يُحفظ وحده */
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(ASSETS.map(a =>
    fetch(at(a), { cache:'reload' }).then(r => r.ok && c.put(at(a), r)).catch(() => {})))));
});

self.addEventListener('activate', e => e.waitUntil((async () => {
  /* يُحذف كل مخزن غير مخزنَي البرنامج: نسخ قديمة منه، وبقايا أي برنامج
     آخر كان على نفس العنوان سابقاً (مثل نظام الإجازات) */
  for (const k of await caches.keys())
    if (k !== SHELL && k !== FONTS) await caches.delete(k);
  await self.clients.claim();
})()));

/* الشبكة بمهلة: إن لم تردّ خلال المهلة تُستعمل النسخة المحفوظة إن وُجدت،
   ويُكمل الطلب في الخلفية ليحدّث النسخة المحفوظة. */
function netFirst(e, req, key){
  const net = fetch(req).then(async r => {
    if (r && r.ok && r.type !== 'opaque'){
      const c = await caches.open(SHELL);
      await c.put(key, r.clone());
    }
    return r;
  });
  e.waitUntil(net.catch(() => {}));
  /* من مخزن البرنامج وحده — caches.match تبحث في كل المخازن فتُرجع صفحة غريبة */
  const saved = () => caches.open(SHELL).then(c => c.match(key, { ignoreSearch:true }));
  return new Promise(res => {
    let done = false;
    const give = r => { if (!done && r){ done = true; res(r); } };
    const t = setTimeout(() => saved().then(give), NET_WAIT);
    net.then(r => { clearTimeout(t); give(r); })
       .catch(() => { clearTimeout(t); saved().then(r => give(r || Response.error())); });
  });
}

/* الخطوط: المحفوظ أولاً، ويُحدَّث من الشبكة حين تتوفّر */
async function fonts(e, req){
  const c = await caches.open(FONTS);
  const hit = await c.match(req);
  const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; });
  if (hit){ e.waitUntil(net.catch(() => {})); return hit; }
  return net.catch(() => Response.error());
}

self.addEventListener('fetch', e => {
  const req = e.request;
  /* الطلبات غير GET (رفع الصور، نداءات السيرفر) لا تُلمس */
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com')
    return e.respondWith(fonts(e, req));

  if (url.origin !== self.location.origin || !req.url.startsWith(self.registration.scope)) return;
  /* ملف الإصدار يُسأل عنه الخادم دائماً — منه يُعرف أن هناك تحديثاً */
  if (url.pathname.endsWith('/version.json')) return;

  const rel = url.pathname.slice(new URL(self.registration.scope).pathname.length);
  /* فتح البرنامج (المجلّد أو index.html، بأي ?… أو #…): الصفحة نفسها */
  if (req.mode === 'navigate' && (rel === '' || rel === PAGE))
    return e.respondWith(netFirst(e, req, at(PAGE)));
  if (ASSETS.includes(rel)) return e.respondWith(netFirst(e, req, at(rel)));
});

/*──── إشعارات الدفع ────
  تصل من سيرفر Firebase (Cloud Functions) حتى والبرنامج مغلق.
  الحمولة: { title, body, tag, url, kind } */
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; }
  catch (_) { m = { body: e.data ? e.data.text() : '' }; }
  const base = self.registration.scope;
  const url = new URL(m.url || './', base).href;
  e.waitUntil(self.registration.showNotification(m.title || 'DentBreez', {
    body: m.body || '',
    tag: m.tag || undefined,
    renotify: !!m.tag,
    icon: new URL('icons/icon-192.png', base).href,
    badge: new URL('icons/favicon-32.png', base).href,
    dir: 'rtl', lang: 'ar',
    data: { url, kind: m.kind || '' },
  }));
});

/* الضغط على الإشعار: يُفتح البرنامج (أو يُستعاد إن كان مفتوحاً) على الشاشة المناسبة */
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = all.find(c => c.url.startsWith(self.registration.scope));
    if (mine) {
      try { mine.postMessage({ type: 'push-open', url }); } catch (_) {}
      return mine.focus();
    }
    return self.clients.openWindow(url);
  })());
});

/* المتصفح جدّد الاشتراك بنفسه: يُبلَّغ البرنامج ليحفظ الجديد عند فتحه */
self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil(self.clients.matchAll({ type: 'window' })
    .then(cs => cs.forEach(c => { try { c.postMessage({ type: 'push-renew' }); } catch (_) {} })));
});
