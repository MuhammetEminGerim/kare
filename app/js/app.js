/* Kare — uygulama çekirdeği: kütüphane rafı, kitap açma, küçük resimler, otomatik gizleme, masaüstü köprüsü. */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const IO = window.KareIO;

  const refs = {
    app: $('#app'),
    topbar: $('#topbar'),
    bottombar: $('#bottombar'),
    homeBtn: $('#homeBtn'),
    backHomeBtn: $('#backHomeBtn'),
    bookTitle: $('#bookTitle'),
    bookSub: $('#bookSub'),
    pageLabel: $('#pageLabel'),
    pageJumpInput: $('#pageJumpInput'),
    stage: $('#stage'),
    pages: $('#pages'),
    empty: $('#empty'),
    homeShelf: $('#homeShelf'),
    heroCard: $('#heroCard'),
    shelfGrid: $('#shelfGrid'),
    emptyFresh: $('#emptyFresh'),
    thumbs: $('#thumbs'),
    sidebar: $('#sidebar'),
    toast: $('#toast'),
    loader: $('#loader'),
    loaderText: $('#loaderText'),
    slider: $('#slider'),
    sliderPreview: $('#sliderPreview'),
    sliderPreviewImg: $('#sliderPreviewImg'),
    sliderPreviewLabel: $('#sliderPreviewLabel'),
    prevBtn: $('#prevBtn'),
    nextBtn: $('#nextBtn'),
    prevIssueBtn: $('#prevIssueBtn'),
    nextIssueNavBtn: $('#nextIssueNavBtn'),
    nextIssueBar: $('#nextIssueBar'),
    nextIssueText: $('#nextIssueText'),
    nextIssueBtn: $('#nextIssueBtn'),
    sidebarBtn: $('#sidebarBtn'),
    pinBtn: $('#pinBtn'),
    settingsBtn: $('#settingsBtn'),
    quickSpread: $('#quickSpread'),
    quickRtl: $('#quickRtl'),
    quickStrip: $('#quickStrip'),
    quickLoupe: $('#quickLoupe'),
    zoomInBtn: $('#zoomInBtn'),
    zoomOutBtn: $('#zoomOutBtn'),
    zoomLabel: $('#zoomLabel'),
    fileInput: $('#fileInput'),
    folderInput: $('#folderInput'),
    openBtn: $('#openBtn'),
    emptyOpen: $('#emptyOpen'),
    emptyFolder: $('#emptyFolder'),
    shelfOpenBtn: $('#shelfOpenBtn'),
    shelfFolderBtn: $('#shelfFolderBtn'),
    optRtl: $('#optRtl'),
    optSpread: $('#optSpread'),
    optCover: $('#optCover'),
    optStrip: $('#optStrip'),
    optTrim: $('#optTrim'),
    optKeepZoom: $('#optKeepZoom'),
    optPinChrome: $('#optPinChrome'),
    optBrightness: $('#optBrightness'),
    optContrast: $('#optContrast'),
    optWarmth: $('#optWarmth'),
    valBrightness: $('#valBrightness'),
    valContrast: $('#valContrast'),
    valWarmth: $('#valWarmth'),
    toneNightBtn: $('#toneNightBtn'),
    toneResetBtn: $('#toneResetBtn'),
    miniProgressFill: $('#miniProgressFill'),
    settingsScope: $('#settingsScope'),
    fitGroup: $('#fitGroup'),
    settingsPanel: $('#settings'),
    assocStatus: $('#assocStatus'),
    assocBtn: $('#assocBtn'),
    helpOverlay: $('#helpOverlay'),
    loupe: $('#loupe'),
    loupeBadge: $('#loupeBadge'),
    winMinBtn: $('#winMinBtn'),
    winMaxBtn: $('#winMaxBtn'),
    winCloseBtn: $('#winCloseBtn')
  };

  const DEFAULTS = {
    rtl: false,
    spread: false,
    cover: true,
    strip: false,
    trim: false,
    fit: 'height',
    keepZoom: false,
    pinChrome: false,
    brightness: 100,
    contrast: 100,
    warmth: 0,
    sidebar: false
  };

  function loadSettings() {
    try {
      const raw = localStorage.getItem('kare:settings');
      if (!raw) return Object.assign({}, DEFAULTS);
      return Object.assign({}, DEFAULTS, JSON.parse(raw));
    } catch (_) { return Object.assign({}, DEFAULTS); }
  }

  const settings = loadSettings();
  const state = {
    sidebar: !!settings.sidebar,
    pinChrome: !!settings.pinChrome,
    chromeHidden: false,
    loupePinned: false,
    fullscreen: false,
    library: []
  };

  function saveSettings() {
    try {
      localStorage.setItem('kare:settings', JSON.stringify({
        rtl: viewer.rtl,
        spread: viewer.spread,
        cover: viewer.cover,
        strip: viewer.strip,
        trim: viewer.trim,
        fit: viewer.fit,
        keepZoom: viewer.keepZoom,
        pinChrome: state.pinChrome,
        brightness: Number(settings.brightness) || 100,
        contrast: Number(settings.contrast) || 100,
        warmth: Number(settings.warmth) || 0,
        sidebar: state.sidebar
      }));
    } catch (_) { /* yoksay */ }
  }

  function applyToneFilter() {
    const b = Math.max(60, Math.min(120, Number(settings.brightness) || 100));
    const c = Math.max(80, Math.min(140, Number(settings.contrast) || 100));
    const w = Math.max(0, Math.min(45, Number(settings.warmth) || 0));
    const isDefault = b === 100 && c === 100 && w === 0;
    const filter = isDefault
      ? 'none'
      : 'brightness(' + b + '%) contrast(' + c + '%) sepia(' + w + '%)';
    document.documentElement.style.setProperty('--page-filter', filter);
    refs.optBrightness.value = String(b);
    refs.optContrast.value = String(c);
    refs.optWarmth.value = String(w);
    refs.valBrightness.textContent = b + '%';
    refs.valContrast.textContent = c + '%';
    refs.valWarmth.textContent = w + '%';
  }

  function persistCurrentBookSettings() {
    if (!viewer.book) return;
    window.KareViewer.saveBookSettings(viewer.book.id, {
      rtl: viewer.rtl,
      spread: viewer.spread,
      cover: viewer.cover,
      strip: viewer.strip,
      trim: viewer.trim,
      fit: viewer.fit
    });
  }

  /* ---------- bildirim / yükleniyor ---------- */

  let toastTimer = null;

  function toast(message, options) {
    const opts = options || {};
    refs.toast.replaceChildren();
    const text = document.createElement('span');
    text.textContent = message;
    refs.toast.appendChild(text);
    if (opts.action) {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'toast-action';
      action.textContent = opts.action.label;
      action.addEventListener('click', () => {
        hideToast();
        opts.action.fn();
      });
      refs.toast.appendChild(action);
    }
    refs.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, opts.duration || 4200);
  }

  function hideToast() {
    refs.toast.classList.remove('show');
  }

  function setBusy(busy, text) {
    refs.loader.hidden = !busy;
    if (text) refs.loaderText.textContent = text;
  }

  /* ---------- kesintiye dayanıklı yumuşak overlay aç/kapat ---------- */

  const overlayTimers = new WeakMap();

  function openOverlay(el) {
    if (!el) return;
    const prev = overlayTimers.get(el);
    if (prev) { clearTimeout(prev); overlayTimers.delete(el); }
    el.hidden = false;
    requestAnimationFrame(() => {
      el.classList.add('is-open');
    });
  }

  function closeOverlay(el) {
    if (!el || el.hidden) return;
    const prev = overlayTimers.get(el);
    if (prev) clearTimeout(prev);
    el.classList.remove('is-open');
    const timer = setTimeout(() => {
      overlayTimers.delete(el);
      if (!el.classList.contains('is-open')) el.hidden = true;
    }, 170);
    overlayTimers.set(el, timer);
  }

  /* ---------- otomatik gizlenen üst/alt çubuk ---------- */

  let hideChromeTimer = 0;

  function canHideChrome() {
    if (!viewer.book || state.pinChrome) return false;
    if (refs.settingsPanel.classList.contains('open')) return false;
    if (!refs.helpOverlay.hidden) return false;
    if (!refs.pageJumpInput.hidden) return false;
    if (state.sidebar) return false;
    if (refs.topbar.matches(':hover') || refs.bottombar.matches(':hover')) return false;
    return true;
  }

  function applyChromeState() {
    const has = !!viewer.book;
    refs.app.classList.toggle('home-mode', !has);
    refs.app.classList.toggle('reading-mode', has);
    refs.app.classList.toggle('chrome-pinned', has && state.pinChrome);
    refs.app.classList.toggle('chrome-hidden', has && !state.pinChrome && state.chromeHidden);
    refs.pinBtn.classList.toggle('on', state.pinChrome);
    refs.optPinChrome.checked = state.pinChrome;
  }

  function revealChrome(delayMs) {
    state.chromeHidden = false;
    applyChromeState();
    scheduleHideChrome(delayMs);
  }

  function scheduleHideChrome(delayMs) {
    clearTimeout(hideChromeTimer);
    if (!canHideChrome()) return;
    hideChromeTimer = setTimeout(() => {
      if (canHideChrome()) {
        state.chromeHidden = true;
        applyChromeState();
      }
    }, typeof delayMs === 'number' ? delayMs : 2100);
  }

  function togglePinChrome() {
    state.pinChrome = !state.pinChrome;
    if (state.pinChrome) {
      state.chromeHidden = false;
      clearTimeout(hideChromeTimer);
    } else if (viewer.book) {
      scheduleHideChrome(1200);
    }
    applyChromeState();
    saveSettings();
    toast(state.pinChrome ? 'Çubuklar sabitlendi' : 'Çubuklar otomatik gizlenecek', { duration: 1800 });
  }

  /* ---------- görüntüleyici ---------- */

  let progressTimer = 0;

  function syncHostProgress(book, page) {
    if (book && book.cloudId && window.KareCloud) {
      window.KareCloud.onBookProgress(book, page);
    }
    if (!hostWebview || !book || (!book.libId && !book.filePath)) return;
    clearTimeout(progressTimer);
    progressTimer = setTimeout(() => {
      try {
        hostWebview.postMessage({
          type: 'library-progress',
          id: book.libId || '',
          path: book.filePath || '',
          page: page,
          pageCount: book.pageCount
        });
      } catch (_) { /* yoksay */ }
    }, 350);
  }

  const viewer = new window.KareViewer({
    stage: refs.stage,
    pages: refs.pages,
    hooks: {
      onState: () => updateUI(),
      onProgress: (book, page) => syncHostProgress(book, page),
      onToast: (message) => toast(message, { duration: 5200 })
    }
  });

  viewer.rtl = !!settings.rtl;
  viewer.spread = !!settings.spread;
  viewer.cover = !!settings.cover;
  viewer.strip = !!settings.strip;
  viewer.trim = !!settings.trim;
  viewer.keepZoom = !!settings.keepZoom;
  viewer.fit = ['height', 'width', 'original'].indexOf(settings.fit) >= 0 ? settings.fit : 'height';

  /* ---------- durum çubuğu ---------- */

  let lastActiveThumb = null;

  function updateUI() {
    const book = viewer.book;
    const has = !!book;
    refs.empty.classList.toggle('is-hidden-scene', has);
    refs.empty.setAttribute('aria-hidden', has ? 'true' : 'false');
    applyChromeState();

    const controls = [
      refs.slider, refs.sidebarBtn, refs.prevBtn, refs.nextBtn,
      refs.zoomInBtn, refs.zoomOutBtn, refs.zoomLabel, refs.pageLabel,
      refs.quickSpread, refs.quickRtl, refs.quickStrip, refs.quickLoupe
    ];
    for (const el of controls) el.disabled = !has;

    if (!has) {
      refs.bookTitle.textContent = 'Kare';
      refs.bookSub.textContent = 'CBZ · CBR · görseller';
      refs.pageLabel.textContent = '—';
      refs.pageJumpInput.hidden = true;
      refs.pageLabel.hidden = false;
      refs.slider.value = '0';
      refs.slider.max = '0';
      refs.zoomLabel.textContent = 'Sığdır';
      refs.prevIssueBtn.hidden = true;
      refs.nextIssueNavBtn.hidden = true;
      refs.nextIssueBar.hidden = true;
      refs.settingsScope.textContent = 'Genel';
      document.title = 'Kare · CBZ / CBR Okuyucu';
      renderLibraryShelf();
      return;
    }

    refs.bookTitle.textContent = book.name;
    const kindLabel = book.kind === 'zip'
      ? 'CBZ / ZIP'
      : book.kind === 'rar'
        ? 'CBR / RAR'
        : book.kind === 'pdf'
          ? 'PDF'
          : book.kind === 'epub'
            ? 'EPUB'
            : 'görseller';
    refs.bookSub.textContent = book.pageCount + ' sayfa · ' + kindLabel + (book.cloudId ? ' · Bulut' : '');
    refs.settingsScope.textContent = 'Bu kitap';
    document.title = book.name + ' · Kare';

    refs.quickSpread.classList.toggle('on', viewer.spread && !viewer.strip);
    refs.quickRtl.classList.toggle('on', viewer.rtl);
    refs.quickStrip.classList.toggle('on', viewer.strip);
    refs.quickLoupe.classList.toggle('on', state.loupePinned);

    const indices = viewer.viewIndices(viewer.page);
    if (indices.length > 1) {
      refs.pageLabel.textContent = (indices[0] + 1) + '–' + (indices[indices.length - 1] + 1) + ' / ' + book.pageCount;
    } else {
      refs.pageLabel.textContent = (viewer.page + 1) + ' / ' + book.pageCount;
    }

    refs.slider.max = String(Math.max(0, book.pageCount - 1));
    refs.slider.value = String(viewer.page);
    const pct = book.pageCount > 1 ? (viewer.page / (book.pageCount - 1)) * 100 : 100;
    refs.slider.style.background = 'linear-gradient(to right, var(--accent) 0%, var(--accent) ' + pct +
      '%, #242c36 ' + pct + '%, #242c36 100%)';
    refs.miniProgressFill.style.width = pct + '%';

    refs.zoomLabel.textContent = viewer.zoom == null ? 'Sığdır' : Math.round(viewer.zoom * 100) + '%';
    refs.zoomOutBtn.disabled = !viewer.keepZoom && viewer.zoom == null;

    refs.prevBtn.disabled = !viewer.canPrev();
    refs.nextBtn.disabled = !viewer.canNext();

    const cloudNeighbors = book.cloudId && window.KareCloud ? window.KareCloud.getNeighbors(book.cloudId) : null;
    const prevTarget = book.prevFile || (cloudNeighbors && cloudNeighbors.prev);
    const nextTarget = book.nextFile || (cloudNeighbors && cloudNeighbors.next);

    refs.prevIssueBtn.hidden = !prevTarget;
    refs.nextIssueNavBtn.hidden = !nextTarget;
    if (prevTarget) refs.prevIssueBtn.title = 'Önceki sayı: ' + prevTarget.name + ' ([)';
    if (nextTarget) refs.nextIssueNavBtn.title = 'Sonraki sayı: ' + nextTarget.name + ' (])';

    const atEnd = !viewer.canNext() && book.pageCount > 1;
    if (atEnd && nextTarget) {
      refs.nextIssueText.textContent = 'Sayı tamamlandı · ' + nextTarget.name;
      refs.nextIssueBar.hidden = false;
    } else {
      refs.nextIssueBar.hidden = true;
    }

    markThumbs();
  }

  /* ---------- kütüphane rafı ---------- */

  function coverUrl(id) {
    return IO.ARCHIVE_ORIGIN + '/__lib/cover/' + encodeURIComponent(id);
  }

  function makeFallbackCoverSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    const p1 = document.createElementNS(ns, 'path');
    p1.setAttribute('d', 'M12 6.5C10.6 5.2 8.6 4.5 6 4.5H3.5v13H6c2.6 0 4.6.7 6 2 1.4-1.3 3.4-2 6-2h2.5v-13H18c-2.6 0-4.6.7-6 2Z');
    const p2 = document.createElementNS(ns, 'path');
    p2.setAttribute('d', 'M12 6.5v13');
    svg.appendChild(p1);
    svg.appendChild(p2);
    return svg;
  }

  function renderLibraryShelf() {
    const items = state.library || [];
    if (!items.length) {
      refs.homeShelf.hidden = true;
      refs.emptyFresh.hidden = false;
      return;
    }

    refs.homeShelf.hidden = false;
    refs.emptyFresh.hidden = true;

    const hero = items.find((item) => item.exists !== false);
    if (hero) {
      refs.heroCard.hidden = false;
      refs.heroCard.replaceChildren();

      if (hero.hasCover) {
        const art = document.createElement('img');
        art.className = 'cinema-hero-art';
        art.src = coverUrl(hero.id);
        art.alt = '';
        art.onload = () => art.classList.add('loaded');
        art.onerror = () => art.remove();
        refs.heroCard.appendChild(art);
      }

      const scrim = document.createElement('div');
      scrim.className = 'cinema-hero-scrim';
      refs.heroCard.appendChild(scrim);

      const info = document.createElement('div');
      info.className = 'cinema-hero-info';

      const ey = document.createElement('div');
      ey.className = 'cinema-hero-eyebrow';
      ey.textContent = 'KALDIĞIN YERDEN DEVAM ET';

      const h = document.createElement('h1');
      h.className = 'cinema-hero-title';
      h.textContent = (hero.name || '').replace(/\.[^.]+$/, '') || hero.name;

      const pct = hero.pageCount > 0 ? Math.min(100, Math.round(((hero.page + 1) / hero.pageCount) * 100)) : 0;
      const progRow = document.createElement('div');
      progRow.className = 'hero-progress-row';
      progRow.innerHTML =
        '<div class="hero-progress-track"><div class="hero-progress-fill" style="width:' + pct + '%"></div></div>' +
        '<span class="hero-progress-text">' + pct + '% tamamlandı</span>';

      const actions = document.createElement('div');
      actions.className = 'cinema-hero-actions';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hero-btn-primary';
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M6 4.5 19.5 12 6 19.5Z"/></svg>' +
        '<span>' + (hero.page > 0 ? 'Okumaya Devam Et' : 'Okumaya Başla') + '</span>';
      btn.addEventListener('click', () => openPathViaHost(hero.path));
      actions.appendChild(btn);

      info.appendChild(ey);
      info.appendChild(h);
      info.appendChild(progRow);
      info.appendChild(actions);

      refs.heroCard.appendChild(info);
    } else {
      refs.heroCard.hidden = true;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const card = document.createElement('div');
      card.className = 'media-card' + (i < 12 ? ' motion-card' : '') + (item.exists === false ? ' missing' : '');
      if (i < 12) card.style.setProperty('--stagger', (i * 22) + 'ms');
      card.title = item.path;
      card.addEventListener('click', (ev) => {
        if (ev.target.closest('.book-remove')) return;
        openPathViaHost(item.path);
      });

      const artWrap = document.createElement('div');
      artWrap.className = 'media-card-art';

      const cov = document.createElement('div');
      cov.className = 'cloud-poster';
      if (item.hasCover) {
        const img = document.createElement('img');
        img.src = coverUrl(item.id);
        img.alt = '';
        img.loading = 'lazy';
        img.onload = () => img.classList.add('loaded');
        img.onerror = () => {
          img.remove();
          cov.appendChild(makeFallbackCoverSvg());
        };
        cov.appendChild(img);
      } else {
        cov.appendChild(makeFallbackCoverSvg());
      }
      artWrap.appendChild(cov);

      const kindLabel = item.kind === 'rar' ? 'CBR' : item.kind === 'pdf' ? 'PDF' : item.kind === 'epub' ? 'EPUB' : 'CBZ';
      const kind = document.createElement('span');
      kind.className = 'media-badge';
      kind.textContent = kindLabel;
      artWrap.appendChild(kind);

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'book-remove';
      rm.title = 'Listeden kaldır (dosya silinmez)';
      rm.setAttribute('aria-label', 'Listeden kaldır');
      rm.innerHTML = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m2.5 2.5 7 7M9.5 2.5l-7 7"/></svg>';
      rm.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (hostWebview) {
          try { hostWebview.postMessage({ type: 'library-remove', id: item.id }); } catch (_) { /* yoksay */ }
        }
      });
      artWrap.appendChild(rm);

      const pct = item.pageCount > 0 ? Math.min(100, Math.round(((item.page + 1) / item.pageCount) * 100)) : 0;

      const body = document.createElement('div');
      body.className = 'media-card-body';

      const title = document.createElement('div');
      title.className = 'media-card-title';
      title.textContent = (item.name || '').replace(/\.[^.]+$/, '') || item.name;

      const sub = document.createElement('div');
      sub.className = 'media-card-sub';
      sub.textContent = item.exists === false
        ? 'Dosya bulunamadı'
        : (item.pageCount > 0 ? ('Sayfa ' + (item.page + 1) + ' / ' + item.pageCount) : kindLabel);

      const prog = document.createElement('div');
      prog.className = 'media-card-prog';
      prog.innerHTML =
        '<div class="media-card-track"><span style="width:' + pct + '%"></span></div>' +
        '<span class="media-card-pct">' + pct + '%</span>';

      body.appendChild(title);
      body.appendChild(sub);
      body.appendChild(prog);

      card.appendChild(artWrap);
      card.appendChild(body);
      frag.appendChild(card);
    }
    refs.shelfGrid.replaceChildren(frag);
  }

  /* ---------- kapak kaydetme ---------- */

  async function ensureLibraryCover(book) {
    if (!hostWebview || !book || !book.libId) return;
    const existing = state.library.find((item) => item.id === book.libId);
    if (existing && existing.hasCover) return;
    try {
      const blob = await book.getBlob(0);
      const dataUrl = await makeThumb(blob, 260, 400, 0.8);
      if (dataUrl && book.libId) {
        hostWebview.postMessage({
          type: 'library-cover',
          id: book.libId,
          dataUrl: dataUrl
        });
      }
    } catch (_) { /* yoksay */ }
  }

  /* ---------- sayfa paneli & küçük resim ---------- */

  let thumbSession = 0;
  let thumbActive = 0;
  const thumbQueue = [];
  const thumbCache = new Map();
  let thumbTimer = 0;

  function resetThumbs() {
    thumbQueue.length = 0;
    thumbCache.clear();
    thumbSession++;
    lastActiveThumb = null;
    refs.thumbs.replaceChildren();
  }

  function buildThumbs() {
    if (!viewer.book) return;
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < viewer.book.pageCount; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'thumb';
      btn.dataset.index = String(i);
      btn.title = 'Sayfa ' + (i + 1);
      const box = document.createElement('div');
      box.className = 'thumb-img';
      const img = document.createElement('img');
      img.alt = '';
      box.appendChild(img);
      const num = document.createElement('span');
      num.className = 'thumb-num';
      num.textContent = String(i + 1);
      btn.appendChild(box);
      btn.appendChild(num);
      btn.addEventListener('click', () => viewer.goTo(i));
      fragment.appendChild(btn);
    }
    refs.thumbs.appendChild(fragment);

    if (state.sidebar) {
      updateThumbWindow();
      scheduleThumbWindow();
      setTimeout(scheduleThumbWindow, 300);
    }
    markThumbs();
  }

  function scheduleThumbWindow() {
    if (thumbTimer) return;
    thumbTimer = setTimeout(() => {
      thumbTimer = 0;
      updateThumbWindow();
    }, 80);
  }

  function updateThumbWindow() {
    if (!viewer.book || !state.sidebar) return;
    const items = refs.thumbs.children;
    if (!items.length) return;
    const margin = 700;
    const scroller = refs.sidebar;
    const base = refs.thumbs.offsetTop;
    const top = scroller.scrollTop - margin;
    const bottom = scroller.scrollTop + scroller.clientHeight + margin;
    for (const el of items) {
      const y = el.offsetTop - base;
      if (y + el.offsetHeight >= top && y <= bottom) enqueueThumb(el);
    }
  }

  function enqueueThumb(el) {
    const img = el.querySelector('img');
    if (!img || img.dataset.loaded || el.dataset.queued) return;
    el.dataset.queued = '1';
    thumbQueue.push({
      el: el,
      img: img,
      index: Number(el.dataset.index),
      book: viewer.book,
      session: thumbSession
    });
    pumpThumbs();
  }

  function pumpThumbs() {
    while (thumbActive < 3 && thumbQueue.length) {
      const job = thumbQueue.shift();
      if (job.session !== thumbSession || job.book !== viewer.book) continue;
      thumbActive++;
      runThumb(job).finally(() => {
        thumbActive--;
        pumpThumbs();
      });
    }
  }

  async function getThumbData(index) {
    if (!viewer.book) return null;
    const key = thumbSession + ':' + index;
    const cached = thumbCache.get(key);
    if (cached) return cached;
    const session = thumbSession;
    const blob = await viewer.book.getBlob(index);
    if (session !== thumbSession) return null;
    const data = await makeThumb(blob);
    if (session !== thumbSession) return null;
    if (thumbCache.size > 400) {
      const oldest = thumbCache.keys().next().value;
      thumbCache.delete(oldest);
    }
    thumbCache.set(key, data);
    return data;
  }

  async function runThumb(job) {
    try {
      const data = await getThumbData(job.index);
      if (!data || job.session !== thumbSession) return;
      job.img.src = data;
      job.img.dataset.loaded = '1';
    } catch (_) {
      job.el.classList.add('thumb-error');
    }
  }

  function loadThumbImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        if (ok) resolve(img); else reject(new Error('thumbnail'));
      };
      img.onload = () => finish(true);
      img.onerror = () => finish(false);
      img.src = url;
      setTimeout(() => finish(false), 5000);
    });
  }

  async function makeThumb(blob, maxW, maxH, quality) {
    const url = URL.createObjectURL(blob);
    try {
      const img = await loadThumbImage(url);
      const maxWidth = maxW || 180;
      const maxHeight = maxH || 420;
      const scale = Math.min(maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL('image/webp', quality || 0.72);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function markThumbs() {
    if (!refs.thumbs.children.length) return;
    const visible = new Set(viewer.visible);
    let active = null;
    for (const el of refs.thumbs.children) {
      const isActive = visible.has(Number(el.dataset.index));
      el.classList.toggle('active', isActive);
      if (isActive && !active) active = el;
    }
    if (active && state.sidebar && active !== lastActiveThumb) {
      active.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      lastActiveThumb = active;
    }
  }

  /* ---------- kenar çubuğu ---------- */

  function applySidebar() {
    const open = !!state.sidebar && !!viewer.book;
    refs.app.classList.toggle('sidebar-open', open);
    refs.sidebarBtn.classList.toggle('on', open);
    if (open) revealChrome(0);
  }

  function setSidebar(open) {
    state.sidebar = !!open;
    applySidebar();
    saveSettings();
    if (state.sidebar) {
      lastActiveThumb = null;
      markThumbs();
      updateThumbWindow();
      scheduleThumbWindow();
      setTimeout(scheduleThumbWindow, 300);
    } else if (viewer.book) {
      scheduleHideChrome(1800);
    }
  }

  refs.sidebar.addEventListener('scroll', scheduleThumbWindow, { passive: true });

  function toggleSidebar() {
    if (!viewer.book) return;
    setSidebar(!state.sidebar);
  }

  /* ---------- masaüstü köprüsü ---------- */

  const hostWebview = window.chrome && window.chrome.webview ? window.chrome.webview : null;
  const pendingHost = new Map();
  let hostReqSeq = 0;

  function postHost(msg) {
    if (!hostWebview) return;
    try { hostWebview.postMessage(msg); } catch (_) { /* yoksay */ }
  }

  if (hostWebview) {
    hostWebview.addEventListener('message', (event) => {
      const msg = event && event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.requestId && pendingHost.has(msg.requestId)) {
        const entry = pendingHost.get(msg.requestId);
        pendingHost.delete(msg.requestId);
        if (msg.type === 'archive-error') {
          entry.reject(new Error(msg.error || 'CBR / RAR arşivi açılamadı.'));
        } else {
          entry.resolve(msg);
        }
        return;
      }

      if (msg.type && msg.type.indexOf('cloud-') === 0) {
        if (window.KareCloud) window.KareCloud.handleHostMessage(msg);
        return;
      }

      if (msg.type === 'window-state') {
        refs.app.classList.toggle('is-maximized', !!msg.maximized);
        if (typeof msg.fullscreen === 'boolean') {
          state.fullscreen = msg.fullscreen;
          refs.app.classList.toggle('is-fullscreen', msg.fullscreen);
          const fsBtn = document.querySelector('#fullscreenBtn');
          if (fsBtn) fsBtn.classList.toggle('on', msg.fullscreen);
        }
      } else if (msg.type === 'library-updated') {
        state.library = Array.isArray(msg.items) ? msg.items : [];
        if (!viewer.book) renderLibraryShelf();
      } else if (msg.type === 'assoc-status') {
        const ok = !!msg.registered;
        refs.assocStatus.textContent = ok ? 'Kayıtlı (.cbz / .cbr)' : 'Kayıtlı değil';
        refs.assocStatus.classList.toggle('ok', ok);
        refs.assocBtn.textContent = ok ? 'Yeniden Kaydet' : '.cbz / .cbr Kaydet';
        if (msg.error) toast('Kayıt hatası: ' + msg.error, { duration: 6000 });
      } else if (msg.type === 'book-meta') {
        if (viewer.book && viewer.book.kind === 'zip') {
          viewer.book.filePath = msg.filePath || viewer.book.filePath;
          viewer.book.libId = msg.libId || viewer.book.libId;
          viewer.book.prevFile = msg.prevFile || null;
          viewer.book.nextFile = msg.nextFile || null;
          updateUI();
          ensureLibraryCover(viewer.book);
        }
      } else if (msg.type === 'open-host-book') {
        const book = IO.makeHostBook(msg);
        startBook(book);
      } else if (msg.type === 'open-initial-zip') {
        openInitialZip(msg);
      } else if (msg.type === 'host-error') {
        setBusy(false);
        toast(msg.error || 'Dosya açılamadı.', { duration: 7000 });
      }
    });
  }

  function openPathViaHost(filePath) {
    if (!hostWebview || !filePath) return;
    setBusy(true, 'Arşiv açılıyor…');
    postHost({ type: 'open-path', path: filePath });
  }

  function openPrevIssue() {
    if (!viewer.book) return;
    if (viewer.book.cloudId && window.KareCloud) {
      const n = window.KareCloud.getNeighbors(viewer.book.cloudId);
      if (n && n.prev) { window.KareCloud.openItem(n.prev); return; }
    }
    if (viewer.book.prevFile) openPathViaHost(viewer.book.prevFile.path);
  }

  function openNextIssue() {
    if (!viewer.book) return;
    if (viewer.book.cloudId && window.KareCloud) {
      const n = window.KareCloud.getNeighbors(viewer.book.cloudId);
      if (n && n.next) { window.KareCloud.openItem(n.next); return; }
    }
    if (viewer.book.nextFile) openPathViaHost(viewer.book.nextFile.path);
  }

  async function openInitialZip(meta) {
    setBusy(true, 'Arşiv açılıyor…');
    try {
      const url = meta.token
        ? IO.ARCHIVE_ORIGIN + '/__cbr/zip/' + encodeURIComponent(meta.token)
        : IO.ARCHIVE_ORIGIN + '/__cbr/initial';
      const res = await fetch(url);
      if (!res.ok) throw new Error('Dosya okunamadı.');
      const buffer = await res.arrayBuffer();
      const archive = IO.parseZip(buffer);
      const entries = IO.imageEntries(archive);
      if (meta.isEpub && !IO.isLikelyImageEpub(archive, entries)) {
        if (meta.filePath) {
          postHost({ type: 'open-external-file', path: meta.filePath });
          toast('Metin tabanlı EPUB — sistem okuyucusunda açılıyor.', { duration: 5000 });
          return;
        }
        throw new Error('Bu EPUB metin tabanlı görünüyor.');
      }
      if (!entries.length) throw new Error('Arşivde okunabilir görsel bulunamadı.');
      const pseudoFile = {
        name: meta.name || 'Arşiv.cbz',
        size: meta.size || buffer.byteLength,
        lastModified: meta.lastModified || 0
      };
      const book = IO.makeZipBook(pseudoFile, archive, entries, meta);
      await startBook(book);
    } catch (err) {
      toast(err && err.message ? err.message : 'Dosya açılamadı.', { duration: 7000 });
    } finally {
      setBusy(false);
    }
  }

  async function extractRarViaHost(file) {
    if (!hostWebview) {
      throw new Error('CBR / RAR arşivleri yalnızca Kare masaüstü uygulamasında açılabilir.');
    }

    if (typeof hostWebview.postMessageWithAdditionalObjects === 'function') {
      const requestId = 'r' + (++hostReqSeq);
      const reply = await new Promise((resolve, reject) => {
        pendingHost.set(requestId, { resolve: resolve, reject: reject });
        try {
          hostWebview.postMessageWithAdditionalObjects(
            {
              type: 'open-archive',
              requestId: requestId,
              name: file.name,
              size: file.size || 0,
              lastModified: file.lastModified || 0
            },
            [file]
          );
        } catch (_) {
          pendingHost.delete(requestId);
          resolve({ type: 'archive-need-upload' });
        }
      });
      if (reply && reply.type === 'archive-opened') return reply;
    }

    const qs = 'name=' + encodeURIComponent(file.name) +
      '&size=' + encodeURIComponent(String(file.size || 0)) +
      '&lm=' + encodeURIComponent(String(file.lastModified || 0));
    const res = await fetch(IO.ARCHIVE_ORIGIN + '/__cbr/upload?' + qs, {
      method: 'POST',
      body: file
    });
    let data = null;
    try { data = await res.json(); } catch (_) { /* yoksay */ }
    if (!res.ok || !data || data.type === 'archive-error') {
      throw new Error((data && data.error) || 'CBR / RAR arşivi açılamadı.');
    }
    return data;
  }

  function registerZipMeta(file) {
    if (!hostWebview || typeof hostWebview.postMessageWithAdditionalObjects !== 'function') return;
    try {
      hostWebview.postMessageWithAdditionalObjects(
        {
          type: 'register-zip-meta',
          name: file.name,
          size: file.size || 0,
          lastModified: file.lastModified || 0
        },
        [file]
      );
    } catch (_) { /* yoksay */ }
  }

  /* ---------- kitap açma / kapatma ---------- */

  function applyBookOrGlobalSettings(bookId) {
    const bookCfg = window.KareViewer.readBookSettings(bookId);
    const src = bookCfg || settings;
    viewer.rtl = !!src.rtl;
    viewer.spread = !!src.spread;
    viewer.cover = src.cover !== false;
    viewer.strip = !!src.strip;
    viewer.trim = !!src.trim;
    viewer.fit = ['height', 'width', 'original'].indexOf(src.fit) >= 0 ? src.fit : 'height';
    viewer.keepZoom = !!settings.keepZoom;
    syncSettingsUI();
  }

  async function openPdfViaHost(file) {
    if (!hostWebview || typeof hostWebview.postMessageWithAdditionalObjects !== 'function') {
      throw new Error('PDF dosyaları yalnızca Kare masaüstü uygulamasında açılabilir.');
    }
    const requestId = 'p' + (++hostReqSeq);
    return new Promise((resolve, reject) => {
      pendingHost.set(requestId, { resolve: resolve, reject: reject });
      try {
        hostWebview.postMessageWithAdditionalObjects(
          { type: 'open-pdf', requestId: requestId, name: file.name },
          [file]
        );
      } catch (err) {
        pendingHost.delete(requestId);
        reject(err);
      }
    });
  }

  async function openArchive(file) {
    setBusy(true, 'Arşiv açılıyor…');
    try {
      const kind = await IO.detectArchiveKind(file);
      if (kind === 'pdf') {
        const meta = await openPdfViaHost(file);
        const book = IO.makeHostBook(meta);
        if (!book.pageCount) throw new Error('PDF içinde sayfa bulunamadı.');
        await startBook(book);
        return;
      }
      if (kind === 'rar') {
        const meta = await extractRarViaHost(file);
        const book = IO.makeHostBook(meta);
        if (!book.pageCount) throw new Error('Arşivde okunabilir görsel bulunamadı.');
        await startBook(book);
        return;
      }

      if (typeof DecompressionStream === 'undefined') {
        throw new Error('Arşiv açma desteği bulunamadı. Lütfen Kare’yi yeniden başlatın.');
      }
      const buffer = await file.arrayBuffer();
      const archive = IO.parseZip(buffer);
      const entries = IO.imageEntries(archive);
      if (kind === 'epub' && !IO.isLikelyImageEpub(archive, entries)) {
        throw new Error('Metin tabanlı EPUB — sistem okuyucunuzla açabilirsiniz.');
      }
      if (!entries.length) throw new Error('Arşivde okunabilir görsel bulunamadı.');
      const book = IO.makeZipBook(file, archive, entries, { isEpub: kind === 'epub' });
      await startBook(book);
      registerZipMeta(file);
    } catch (err) {
      toast(err && err.message ? err.message : 'Dosya açılamadı.', { duration: 7000 });
    } finally {
      setBusy(false);
    }
  }

  async function startBook(book) {
    if (!book || !book.pageCount) {
      toast('Açılacak sayfa bulunamadı.');
      return;
    }
    resetThumbs();
    applyBookOrGlobalSettings(book.id);
    const saved = window.KareViewer.readPosition(book.id);
    const startPage = (saved > 0 && saved < book.pageCount) ? saved : 0;

    setBusy(true, 'Sayfa hazırlanıyor…');
    try {
      await viewer.open(book, startPage);
      refs.empty.classList.add('is-hidden-scene');
      refs.empty.setAttribute('aria-hidden', 'true');
      buildThumbs();
      applySidebar();
      state.chromeHidden = false;
      updateUI();
      scheduleHideChrome(2400);
      syncHostProgress(book, viewer.page);
      ensureLibraryCover(book);
      if (book.cloudId && window.KareCloud) {
        window.KareCloud.onBookOpened(book);
      }

      if (startPage > 0) {
        toast('Kaldığın yerden devam: sayfa ' + (viewer.page + 1), {
          action: { label: 'Başa dön', fn: () => viewer.goTo(0) },
          duration: 5000
        });
      }
    } catch (err) {
      toast(err && err.message ? err.message : 'Kitap açılamadı.', { duration: 7000 });
    } finally {
      setBusy(false);
    }
  }

  function goHome() {
    if (!viewer.book) return;
    viewer.savePosition();
    resetThumbs();
    state.loupePinned = false;
    refs.loupe.hidden = true;
    refs.stage.classList.remove('loupe-active');
    state.chromeHidden = false;
    viewer.close();
    refs.app.classList.remove('sidebar-open');
    updateUI();
    if (window.KareCloud) window.KareCloud.refreshView();
  }

  async function handleFiles(files) {
    if (!files || !files.length) return;
    const images = [];
    const archives = [];
    const unsupported = [];
    for (const file of files) {
      if (IO.isImageName(file.name)) images.push(file);
      else if (IO.isArchiveName(file.name)) archives.push(file);
      else if (IO.isUnsupportedArchiveName(file.name)) unsupported.push(file);
    }
    if (images.length) {
      await startBook(IO.makeImageBook(images));
      return;
    }
    if (archives.length) {
      if (archives.length > 1) toast('Birden fazla arşiv seçildi; ilki açılıyor.');
      await openArchive(archives[0]);
      return;
    }
    if (unsupported.length) {
      toast('7z / CB7 arşivleri desteklenmiyor. CBZ veya CBR kullanabilir ya da görselleri seçebilirsin.', { duration: 7500 });
      return;
    }
    toast('Desteklenen dosya bulunamadı. CBZ, CBR, ZIP, RAR ya da görsel seç.');
  }

  async function filesFromDrop(dataTransfer) {
    const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
    const entries = items
      .map((item) => (item.kind === 'file' && item.webkitGetAsEntry ? item.webkitGetAsEntry() : null))
      .filter(Boolean);
    if (!entries.length) return Array.from(dataTransfer.files || []);
    if (entries.every((entry) => entry.isFile)) {
      const raw = Array.from(dataTransfer.files || []);
      if (raw.length) return raw;
    }

    const files = [];
    for (const entry of entries) {
      await walkEntry(entry, '', files);
    }
    return files.length ? files : Array.from(dataTransfer.files || []);
  }

  async function walkEntry(entry, path, out) {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      try {
        Object.defineProperty(file, '_path', { value: path + file.name, configurable: true });
      } catch (_) { /* yoksay */ }
      out.push(file);
      return;
    }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      while (true) {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) break;
        for (const child of batch) {
          await walkEntry(child, path + entry.name + '/', out);
        }
      }
    }
  }

  function syncSettingsUI() {
    refs.optRtl.checked = viewer.rtl;
    refs.optSpread.checked = viewer.spread && !viewer.strip;
    refs.optCover.checked = viewer.cover;
    refs.optStrip.checked = viewer.strip;
    refs.optTrim.checked = viewer.trim;
    refs.optKeepZoom.checked = viewer.keepZoom;
    refs.optPinChrome.checked = state.pinChrome;
    applyToneFilter();
    for (const btn of refs.fitGroup.querySelectorAll('button[data-fit]')) {
      btn.classList.toggle('on', btn.dataset.fit === viewer.fit);
    }
  }

  function applyFit(fit) {
    viewer.setFit(fit);
    settings.fit = fit;
    persistCurrentBookSettings();
    syncSettingsUI();
    saveSettings();
  }

  function setOption(name, value) {
    if (name === 'rtl') viewer.setRtl(value);
    else if (name === 'spread') viewer.setSpread(value);
    else if (name === 'cover') viewer.setCover(value);
    else if (name === 'strip') viewer.setStrip(value);
    else if (name === 'trim') viewer.setTrim(value);
    else if (name === 'keepZoom') {
      viewer.keepZoom = !!value;
      settings.keepZoom = !!value;
    } else if (name === 'pinChrome') {
      state.pinChrome = !!value;
      if (state.pinChrome) state.chromeHidden = false;
      applyChromeState();
    }
    persistCurrentBookSettings();
    saveSettings();
    syncSettingsUI();
    updateUI();
  }

  window.KareApp = {
    refs: refs,
    settings: settings,
    state: state,
    viewer: viewer,
    toast: toast,
    hideToast: hideToast,
    setBusy: setBusy,
    openOverlay: openOverlay,
    closeOverlay: closeOverlay,
    updateUI: updateUI,
    markThumbs: markThumbs,
    handleFiles: handleFiles,
    filesFromDrop: filesFromDrop,
    resetThumbs: resetThumbs,
    setSidebar: setSidebar,
    toggleSidebar: toggleSidebar,
    togglePinChrome: togglePinChrome,
    revealChrome: revealChrome,
    scheduleHideChrome: scheduleHideChrome,
    syncSettingsUI: syncSettingsUI,
    applyToneFilter: applyToneFilter,
    applyFit: applyFit,
    setOption: setOption,
    saveSettings: saveSettings,
    startBook: startBook,
    openArchive: openArchive,
    openPathViaHost: openPathViaHost,
    openPrevIssue: openPrevIssue,
    openNextIssue: openNextIssue,
    goHome: goHome,
    getThumbData: getThumbData,
    postHost: postHost
  };

  syncSettingsUI();
  updateUI();
  if (hostWebview) postHost({ type: 'ready' });
})();
