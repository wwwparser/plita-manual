/* Service worker: кладёт всю инструкцию в кэш, чтобы она открывалась без интернета.
   Списки SHELL/MEDIA и номер VERSION проставляет build.py — руками не правим.

   Оболочка (html/css/js/индекс) кэшируется на установке — это быстро, и worker сразу
   берёт страницу под контроль. Страницы инструкции докачиваются уже после активации,
   фоном и в несколько потоков, с отчётом о прогрессе. Иначе первые полминуты сайт
   работал бы вообще без офлайна. */
const VERSION = 'v4';
const CACHE = 'plita-' + VERSION;
const SHELL = [
  "./",
  "./index.html",
  "./app.css",
  "./app.js",
  "./search-index.json",
  "./manifest.webmanifest",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];
const MEDIA = [
  "./pages/p01.webp",
  "./pages/p02.webp",
  "./pages/p03.webp",
  "./pages/p04.webp",
  "./pages/p05.webp",
  "./pages/p06.webp",
  "./pages/p07.webp",
  "./pages/p08.webp",
  "./pages/p09.webp",
  "./pages/p10.webp",
  "./pages/p11.webp",
  "./pages/p12.webp",
  "./pages/p13.webp",
  "./pages/p14.webp",
  "./pages/p15.webp",
  "./pages/p16.webp",
  "./pages/p17.webp",
  "./pages/p18.webp",
  "./pages/p19.webp",
  "./pages/p20.webp",
  "./pages/p21.webp",
  "./pages/p22.webp",
  "./pages/p23.webp",
  "./pages/p24.webp",
  "./pages/p25.webp",
  "./pages/p26.webp",
  "./pages/p27.webp",
  "./pages/p28.webp",
  "./pages/p29.webp",
  "./pages/p30.webp",
  "./pages/p31.webp",
  "./pages/p32.webp",
  "./pages/p33.webp",
  "./pages/p34.webp",
  "./pages/p35.webp",
  "./pages/p36.webp",
  "./thumbs/t01.webp",
  "./thumbs/t02.webp",
  "./thumbs/t03.webp",
  "./thumbs/t04.webp",
  "./thumbs/t05.webp",
  "./thumbs/t06.webp",
  "./thumbs/t07.webp",
  "./thumbs/t08.webp",
  "./thumbs/t09.webp",
  "./thumbs/t10.webp",
  "./thumbs/t11.webp",
  "./thumbs/t12.webp",
  "./thumbs/t13.webp",
  "./thumbs/t14.webp",
  "./thumbs/t15.webp",
  "./thumbs/t16.webp",
  "./thumbs/t17.webp",
  "./thumbs/t18.webp",
  "./thumbs/t19.webp",
  "./thumbs/t20.webp",
  "./thumbs/t21.webp",
  "./thumbs/t22.webp",
  "./thumbs/t23.webp",
  "./thumbs/t24.webp",
  "./thumbs/t25.webp",
  "./thumbs/t26.webp",
  "./thumbs/t27.webp",
  "./thumbs/t28.webp",
  "./thumbs/t29.webp",
  "./thumbs/t30.webp",
  "./thumbs/t31.webp",
  "./thumbs/t32.webp",
  "./thumbs/t33.webp",
  "./thumbs/t34.webp",
  "./thumbs/t35.webp",
  "./thumbs/t36.webp"
];
const POOL = 6;   // одновременных загрузок

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    // Держим worker живым, пока идёт докачка. Страница уже под контролем —
    // повторный e.waitUntil() здесь вызвать нельзя, событие уже обрабатывается.
    await precacheMedia();
  })());
});

async function precacheMedia() {
  const cache = await caches.open(CACHE);
  const todo = [];
  for (const url of MEDIA) {
    if (!(await cache.match(url))) todo.push(url);
  }
  const total = MEDIA.length;
  let done = total - todo.length;
  if (!todo.length) { notify(done, total); return; }

  let i = 0;
  await Promise.all(Array.from({ length: POOL }, async () => {
    while (i < todo.length) {
      const url = todo[i++];
      try { await cache.add(new Request(url, { cache: 'reload' })); } catch (err) { /* добьём в следующий раз */ }
      done++;
      if (done % 3 === 0 || done === total) notify(done, total);
    }
  }));
  notify(total, total);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

  e.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    } catch (err) {
      // Офлайн и файла нет в кэше — на навигацию отдаём стартовую страницу.
      if (req.mode === 'navigate') {
        const shell = await caches.match('./index.html');
        if (shell) return shell;
      }
      return new Response('Офлайн', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  })());
});

// Страница может попросить свежий отчёт (например, сразу после загрузки).
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'status') precacheMedia();
});

async function notify(done, total) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  clients.forEach((c) => c.postMessage({ type: 'precache', done, total }));
}
