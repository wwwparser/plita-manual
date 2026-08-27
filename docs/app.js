/* Читалка PDF-инструкции, собранной в картинки. Ванильный JS, без сборки. */
'use strict';

const $ = (s) => document.querySelector(s);
const viewer = $('#viewer');
const track = $('#track');
const LS = 'plita-manual';

const MIN_Z = 1, MAX_Z = 6, STEP = 1.5, DBL_Z = 2.6;
let data = null;         // содержимое search-index.json
let zoom = 1;
let current = 0;   // 0 = подпись ещё не рисовали, иначе первый разворот не отметится

/* ================= загрузка и разметка страниц ================= */

fetch('./search-index.json')
  .then((r) => r.json())
  .then(init)
  .catch(() => {
    track.innerHTML = '<p style="padding:24px;color:#9aa1af">' +
      'Не удалось загрузить инструкцию. Обновите страницу при интернете.</p>';
  });

function init(json) {
  data = json;
  document.title = data.title + ' — инструкция';

  const frag = document.createDocumentFragment();
  data.pages.forEach((p) => {
    const img = new Image(p.w, p.h);
    img.className = 'page';
    img.id = 'p' + p.n;
    img.alt = 'Страница ' + p.n;
    img.decoding = 'async';
    img.dataset.src = './pages/p' + pad(p.n) + '.webp';
    frag.appendChild(img);
  });
  track.appendChild(frag);

  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      const img = e.target;
      img.src = img.dataset.src;
      delete img.dataset.src;
      io.unobserve(img);
    });
  }, { root: viewer, rootMargin: '1500px 0px' });
  track.querySelectorAll('img').forEach((i) => io.observe(i));

  buildToc();
  buildThumbs();
  restore();
  requestAnimationFrame(updatePageNo);
}

const pad = (n) => String(n).padStart(2, '0');

/* ================= масштаб ================= */

function setZoom(z, fx, fy) {
  z = Math.min(MAX_Z, Math.max(MIN_Z, z));
  if (Math.abs(z - zoom) < 0.001) return;

  const r = viewer.getBoundingClientRect();
  // Точка, вокруг которой держим картинку: центр экрана, если не указана другая.
  fx = fx === undefined ? r.width / 2 : fx - r.left;
  fy = fy === undefined ? r.height / 2 : fy - r.top;

  // На планшете лента уже экрана и стоит по центру, поэтому учитываем её отступ слева —
  // иначе при зуме картинка уезжает вбок.
  const w0 = track.offsetWidth, h0 = track.offsetHeight, l0 = track.offsetLeft;
  const cx = (viewer.scrollLeft + fx - l0) / w0;
  const cy = (viewer.scrollTop + fy) / h0;

  zoom = z;
  document.documentElement.style.setProperty('--z', z);

  const w1 = track.offsetWidth, h1 = track.offsetHeight, l1 = track.offsetLeft; // форсирует пересчёт
  viewer.scrollLeft = cx * w1 + l1 - fx;
  viewer.scrollTop = cy * h1 - fy;

  $('#z-fit').textContent = Math.round(z * 100) + '%';
  $('#zoombox').classList.toggle('is-active', z > 1);
  save();
}

$('#z-in').onclick = () => setZoom(zoom * STEP);
$('#z-out').onclick = () => setZoom(zoom / STEP);
$('#z-fit').onclick = () => setZoom(1);

/* Щипок двумя пальцами. В standalone-режиме iOS свой зум недоступен — делаем сами. */
let pinch = null;
const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

viewer.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 2) return;
  const t = e.touches;
  pinch = {
    d: dist(t), z: zoom,
    x: (t[0].clientX + t[1].clientX) / 2,
    y: (t[0].clientY + t[1].clientY) / 2,
  };
}, { passive: false });

viewer.addEventListener('touchmove', (e) => {
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault();
  setZoom(pinch.z * (dist(e.touches) / pinch.d), pinch.x, pinch.y);
}, { passive: false });

viewer.addEventListener('touchend', () => { if (pinch) pinch = null; });

/* Двойной тап — приблизить или вернуть к ширине экрана. */
let lastTap = 0, lastX = 0, lastY = 0;
viewer.addEventListener('touchend', (e) => {
  if (e.changedTouches.length !== 1 || e.touches.length) return;
  const t = e.changedTouches[0], now = Date.now();
  const near = Math.hypot(t.clientX - lastX, t.clientY - lastY) < 34;
  if (now - lastTap < 320 && near) {
    e.preventDefault();
    setZoom(zoom > 1.05 ? 1 : DBL_Z, t.clientX, t.clientY);
    lastTap = 0;
  } else {
    lastTap = now; lastX = t.clientX; lastY = t.clientY;
  }
}, { passive: false });

/* Мышь и трекпад — чтобы удобно было проверять на компьютере. */
viewer.addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  setZoom(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX, e.clientY);
}, { passive: false });

/* ================= текущая страница и переходы ================= */

let ticking = false;
viewer.addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { ticking = false; updatePageNo(); });
}, { passive: true });

function updatePageNo() {
  if (!data) return;
  const mid = viewer.scrollTop + viewer.clientHeight * 0.4;
  const imgs = track.children;
  let i = 0;
  for (let k = 0; k < imgs.length; k++) {
    if (imgs[k].offsetTop <= mid) i = k; else break;
  }
  // На развороте (две страницы в ряду) текущей считаем левую из пары.
  const top = imgs[i].offsetTop;
  while (i > 0 && imgs[i - 1].offsetTop === top) i--;

  const n = i + 1;
  if (n === current) return;
  current = n;

  const pair = imgs[i + 1] && imgs[i + 1].offsetTop === top;
  $('#pageno').textContent = (pair ? n + '–' + (n + 1) : n) + ' / ' + data.pageCount;
  markThumb();
  save();
}

function goTo(n, smooth) {
  const el = document.getElementById('p' + n);
  if (!el) return;
  closeSheets();
  // Ждём кадр: панель только что закрылась, размеры ленты ещё не пересчитаны.
  requestAnimationFrame(() => {
    viewer.scrollTo({ top: el.offsetTop, behavior: smooth ? 'smooth' : 'auto' });
  });
}

/* Поворот экрана меняет и ширину страницы, и число колонок — иначе после поворота
   читатель оказывается в произвольном месте инструкции. Возвращаем его на ту же страницу. */
let rotTimer;
const onResize = () => {
  clearTimeout(rotTimer);
  const keep = current;
  rotTimer = setTimeout(() => {
    const el = document.getElementById('p' + keep);
    if (el) viewer.scrollTop = el.offsetTop;
    current = 0;          // сбрасываем, чтобы подпись перерисовалась под новую раскладку
    updatePageNo();
  }, 180);
};
addEventListener('resize', onResize);
addEventListener('orientationchange', onResize);

/* ================= оглавление и миниатюры ================= */

function buildToc() {
  $('#toc').innerHTML = data.toc
    .map((i) => '<li data-p="' + i.p + '"><span>' + esc(i.t) + '</span><em>' + i.p + '</em></li>')
    .join('');
  $('#toc').onclick = (e) => {
    const li = e.target.closest('li');
    if (li) goTo(+li.dataset.p, false);
  };
}

function buildThumbs() {
  $('#thumbs').innerHTML = data.pages
    .map((p) => '<figure data-p="' + p.n + '"><img loading="lazy" alt="Страница ' + p.n +
      '" src="./thumbs/t' + pad(p.n) + '.webp"><figcaption>' + p.n + '</figcaption></figure>')
    .join('');
  $('#thumbs').onclick = (e) => {
    const f = e.target.closest('figure');
    if (f) goTo(+f.dataset.p, false);
  };
}

function markThumb() {
  const box = $('#thumbs');
  const prev = box.querySelector('.is-cur');
  if (prev) prev.classList.remove('is-cur');
  const cur = box.querySelector('figure[data-p="' + current + '"]');
  if (cur) cur.classList.add('is-cur');
}

/* ================= поиск по текстовому слою ================= */

const norm = (s) => s.toLowerCase().replace(/ё/g, 'е');

function search(query) {
  const q = norm(query.trim());
  const out = $('#results');
  if (q.length < 2) { out.innerHTML = ''; $('#q-hint').hidden = false; return; }
  $('#q-hint').hidden = true;

  const hits = [];
  outer:
  for (const p of data.pages) {
    const hay = norm(p.text);
    let from = 0, found = 0;
    while (found < 3) {
      const i = hay.indexOf(q, from);
      if (i < 0) break;
      const a = Math.max(0, i - 55), b = Math.min(p.text.length, i + q.length + 75);
      hits.push({
        n: p.n,
        snippet: (a ? '…' : '') + esc(p.text.slice(a, i)) +
                 '<mark>' + esc(p.text.slice(i, i + q.length)) + '</mark>' +
                 esc(p.text.slice(i + q.length, b)) + (b < p.text.length ? '…' : ''),
      });
      from = i + q.length; found++;
      if (hits.length >= 80) break outer;
    }
  }

  out.innerHTML = hits.length
    ? hits.map((h) => '<li data-p="' + h.n + '"><b>Страница ' + h.n + '</b><p>' +
        h.snippet + '</p></li>').join('')
    : '<li class="empty">Ничего не нашлось. Попробуйте другое слово или его часть.</li>';
}

$('#results').onclick = (e) => {
  const li = e.target.closest('li[data-p]');
  if (li) goTo(+li.dataset.p, false);
};

let qTimer;
$('#q').addEventListener('input', (e) => {
  clearTimeout(qTimer);
  const v = e.target.value;
  qTimer = setTimeout(() => search(v), 120);
});
$('#q-hint').onclick = (e) => {
  if (!e.target.classList.contains('chip')) return;
  $('#q').value = e.target.textContent;
  search(e.target.textContent);
};

/* ================= панели ================= */

function openSheet(id) {
  closeSheets();
  $(id).hidden = false;
  if (id === '#sheet-search') setTimeout(() => $('#q').focus(), 60);
  if (id === '#sheet-menu') markThumb();
}

function closeSheets() {
  document.querySelectorAll('.sheet').forEach((s) => { s.hidden = true; });
  if (document.activeElement) document.activeElement.blur();
}

$('#btn-menu').onclick = () => openSheet('#sheet-menu');
$('#btn-search').onclick = () => openSheet('#sheet-search');
document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = closeSheets; });

document.querySelectorAll('.tab').forEach((t) => {
  t.onclick = () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('is-on', x === t));
    $('#toc').hidden = t.dataset.tab !== 'toc';
    $('#thumbs').hidden = t.dataset.tab !== 'thumbs';
  };
});

$('#btn-night').onclick = () => {
  const on = document.body.classList.toggle('night');
  $('#btn-night').classList.toggle('is-on', on);
  document.querySelector('meta[name=theme-color]').content = on ? '#000000' : '#16181d';
  save();
};

/* ================= состояние ================= */

function save() {
  try {
    localStorage.setItem(LS, JSON.stringify({
      page: current, zoom: zoom, night: document.body.classList.contains('night'),
    }));
  } catch (err) { /* приватный режим — просто не запоминаем */ }
}

function restore() {
  let s;
  try { s = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (err) { s = {}; }
  if (s.night) $('#btn-night').click();
  if (s.zoom > 1) setZoom(s.zoom);
  if (s.page > 1) requestAnimationFrame(() => goTo(s.page, false));
}

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/* ================= офлайн ================= */

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type !== 'precache') return;
    const box = $('#progress');
    if (m.done >= m.total) {
      box.classList.remove('is-on');
      $('#offline-state').textContent = 'Инструкция сохранена — работает без интернета';
      return;
    }
    box.classList.add('is-on');
    box.querySelector('i').style.width = Math.round((m.done / m.total) * 100) + '%';
    box.querySelector('span').textContent =
      'Сохраняю инструкцию для офлайна… ' + m.done + ' из ' + m.total;
  });
  navigator.serviceWorker.ready.then(() => {
    if (navigator.serviceWorker.controller) {
      $('#offline-state').textContent = 'Инструкция сохранена — работает без интернета';
    }
  });
} else {
  $('#offline-state').textContent = 'Офлайн-режим недоступен в этом браузере';
}

/* ================= подсказка «на экран Домой» ================= */

const standalone = window.navigator.standalone === true ||
                   matchMedia('(display-mode: standalone)').matches;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
              (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

if (isIOS && !standalone && !localStorage.getItem(LS + '-a2hs')) {
  setTimeout(() => { $('#a2hs').hidden = false; }, 2500);
  $('#a2hs-x').onclick = () => {
    $('#a2hs').hidden = true;
    try { localStorage.setItem(LS + '-a2hs', '1'); } catch (err) {}
  };
}
