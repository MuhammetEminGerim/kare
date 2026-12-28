/* Kare — Telegram Bulut Kütüphanesi (Cloud Library): katalog, seri kartları, klasör ağacı, indirme, LRU önbellek ve prefetch. */
(function () {
  'use strict';

  const App = window.KareApp;
  const IO = window.KareIO;
  if (!App || !IO) return;

  const $ = (sel) => document.querySelector(sel);
  const collator = IO.collator;

  const CATEGORY_ORDER = [
    'MARVEL', 'DC', 'MANGA', 'SANDMAN', 'IMAGE COMICS',
    'STAR WARS', 'DARK HORSE', 'DIGER STUDYOLAR VE SERILER',
    'DYNAMITE COMICS', 'DOCTOR WHO'
  ];

  const PALETTE = [
    '#d97706', '#2563eb', '#dc2626', '#7c3aed', '#059669',
    '#db2777', '#0891b2', '#ea580c', '#4f46e5', '#65a30d'
  ];

  const STORAGE_KEY = 'kare:cloud:userstate';
  const PAGE_BATCH = 60;

  const ui = {
    homeTabs: $('#homeTabs'),
    tabLocal: $('#tabLocal'),
    tabCloud: $('#tabCloud'),
    localPane: $('#localPane'),
    cloudPane: $('#cloudPane'),
    cloudSearch: $('#cloudSearch'),
    cloudExtFilter: $('#cloudExtFilter'),
    cloudStatusFilter: $('#cloudStatusFilter'),
    cloudViewSeries: $('#cloudViewSeries'),
    cloudViewTree: $('#cloudViewTree'),
    cloudSyncBtn: $('#cloudSyncBtn'),
    cloudSettingsBtn: $('#cloudSettingsBtn'),
    cloudCats: $('#cloudCats'),
    cloudStats: $('#cloudStats'),
    cloudEmpty: $('#cloudEmpty'),
    cloudContinue: $('#cloudContinue'),
    cloudContinueGrid: $('#cloudContinueGrid'),
    cloudSeriesView: $('#cloudSeriesView'),
    cloudSeriesGrid: $('#cloudSeriesGrid'),
    cloudLoadMore: $('#cloudLoadMore'),
    cloudTreeView: $('#cloudTreeView'),
    cloudSeriesDetail: $('#cloudSeriesDetail'),
    cloudDetailBack: $('#cloudDetailBack'),
    cloudDetailHead: $('#cloudDetailHead'),
    cloudDetailList: $('#cloudDetailList'),
    cloudDlBar: $('#cloudDlBar'),
    cloudDlTitle: $('#cloudDlTitle'),
    cloudDlMeta: $('#cloudDlMeta'),
    cloudDlFill: $('#cloudDlFill'),
    cloudDlCancel: $('#cloudDlCancel'),
    cloudModal: $('#cloudModal'),
    cloudModalClose: $('#cloudModalClose'),
    tgStatusBadge: $('#tgStatusBadge'),
    tgApiId: $('#tgApiId'),
    tgApiHash: $('#tgApiHash'),
    tgPhone: $('#tgPhone'),
    tgSendCodeBtn: $('#tgSendCodeBtn'),
    tgCodeRow: $('#tgCodeRow'),
    tgCode: $('#tgCode'),
    tgSignInBtn: $('#tgSignInBtn'),
    tg2faRow: $('#tg2faRow'),
    tg2fa: $('#tg2fa'),
    tg2faBtn: $('#tg2faBtn'),
    tgLogoutBtn: $('#tgLogoutBtn'),
    tgChatId: $('#tgChatId'),
    tgTopicId: $('#tgTopicId'),
    tgCacheLimit: $('#tgCacheLimit'),
    tgPrefetch: $('#tgPrefetch'),
    tgSaveConfigBtn: $('#tgSaveConfigBtn'),
    tgCacheSummary: $('#tgCacheSummary'),
    tgClearCacheBtn: $('#tgClearCacheBtn'),
    tgSyncModalBtn: $('#tgSyncModalBtn'),
    tgImportCatalogBtn: $('#tgImportCatalogBtn'),
    tgImportCoversZipBtn: $('#tgImportCoversZipBtn'),
    tgImportCoversDirBtn: $('#tgImportCoversDirBtn'),
    tgSyncStatus: $('#tgSyncStatus')
  };

  function loadUserState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { progress: {}, completed: {}, favorites: {} };
      const parsed = JSON.parse(raw);
      return {
        progress: parsed.progress || {},
        completed: parsed.completed || {},
        favorites: parsed.favorites || {}
      };
    } catch (_) {
      return { progress: {}, completed: {}, favorites: {} };
    }
  }

  function saveUserState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.user));
    } catch (_) { /* yoksay */ }
  }

  const state = {
    activeTab: 'local',
    viewMode: 'series', // 'series' | 'tree'
    selectedCategory: 'ALL',
    search: '',
    extFilter: 'all',
    statusFilter: 'all',
    activeSeriesKey: null,
    renderedSeriesCount: 0,
    filteredSeries: [],
    treeOpen: new Set(),

    config: {
      apiId: 0,
      hasApiHash: false,
      chatId: -1005983252781,
      topicId: 1,
      cacheLimitMb: 1024,
      prefetchNext: true,
      hasCatalog: false
    },
    tg: { installed: true, loggedIn: false, user: null },
    cache: { totalBytes: 0, pinnedBytes: 0, count: 0, pinnedCount: 0, limitMb: 1024, cached: new Set(), pinned: new Set() },

    catalog: null,
    items: [],
    byId: new Map(),
    seriesMap: new Map(),
    seriesList: [],
    categories: [],
    tree: new Map(),
    thumbRequested: new Set(),
    activeDownloadId: null,
    user: loadUserState()
  };

  /* ---------- yardımcılar ---------- */

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function hashColor(str) {
    let h = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return PALETTE[Math.abs(h) % PALETTE.length];
  }

  function initials(str) {
    const words = String(str || '?').trim().split(/[\s_\-/]+/).filter(Boolean);
    if (!words.length) return '?';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  function coverUrl(id) {
    return IO.ARCHIVE_ORIGIN + '/__cloud/cover/' + encodeURIComponent(id);
  }

  function itemProgressPct(item) {
    if (state.user.completed[item.id]) return 100;
    const p = state.user.progress[item.id];
    if (!p || !p.pageCount) return 0;
    return Math.min(100, Math.round(((p.page + 1) / p.pageCount) * 100));
  }

  function isItemStarted(item) {
    const p = state.user.progress[item.id];
    return !!(p && p.page > 0) && !state.user.completed[item.id];
  }

  function isItemDone(item) {
    if (state.user.completed[item.id]) return true;
    const p = state.user.progress[item.id];
    return !!(p && p.pageCount > 1 && p.page >= p.pageCount - 1);
  }

  /* ---------- katalog yükleme ve indeksleme ---------- */

  async function loadCatalog() {
    try {
      const res = await fetch(IO.ARCHIVE_ORIGIN + '/__cloud/catalog');
      if (!res.ok) {
        state.catalog = null;
        state.items = [];
        state.seriesList = [];
        renderCloud();
        return false;
      }
      const data = await res.json();
      indexCatalog(data);
      renderCloud();
      return true;
    } catch (_) {
      renderCloud();
      return false;
    }
  }

  function indexCatalog(data) {
    state.catalog = data || {};
    const rawItems = data && data.items ? Object.values(data.items) : [];
    const items = [];
    const byId = new Map();
    const seriesMap = new Map();
    const catSet = new Set();
    const tree = new Map();

    for (let i = 0; i < rawItems.length; i++) {
      const r = rawItems[i];
      if (!r || !r.id) continue;
      const item = {
        id: String(r.id),
        category: String(r.category || 'DİĞER'),
        series: String(r.series || 'Genel'),
        subpath: String(r.subpath || r.category || ''),
        path: String(r.path || r.name || ''),
        name: String(r.name || r.id),
        ext: String(r.ext || '').toLowerCase(),
        size: Number(r.size) || 0,
        pages: Number(r.pages) || 0,
        cover: r.cover || null,
        tg_chat_id: Number(r.tg_chat_id) || Number(data.tg_chat_id) || state.config.chatId,
        tg_topic_id: Number(r.tg_topic_id) || 0,
        tg_message_id: Number(r.tg_message_id) || 0
      };
      items.push(item);
      byId.set(item.id, item);
      catSet.add(item.category);

      const sKey = item.category + '::' + item.series;
      let ser = seriesMap.get(sKey);
      if (!ser) {
        ser = {
          key: sKey,
          category: item.category,
          series: item.series,
          items: [],
          totalSize: 0,
          coverId: null,
          fallbackMsgItem: null,
          exts: new Set()
        };
        seriesMap.set(sKey, ser);
      }
      ser.items.push(item);
      ser.totalSize += item.size;
      if (item.ext) ser.exts.add(item.ext);
      if (!ser.coverId && item.cover) ser.coverId = item.id;
      if (!ser.fallbackMsgItem && item.tg_message_id) ser.fallbackMsgItem = item;

      // Tree: category -> series -> subpath -> items
      if (!tree.has(item.category)) tree.set(item.category, new Map());
      const cMap = tree.get(item.category);
      if (!cMap.has(item.series)) cMap.set(item.series, new Map());
      const sTree = cMap.get(item.series);
      const sub = item.subpath || item.series;
      if (!sTree.has(sub)) sTree.set(sub, []);
      sTree.get(sub).push(item);
    }

    const seriesList = Array.from(seriesMap.values());
    for (const ser of seriesList) {
      ser.items.sort((a, b) => collator.compare(a.path, b.path));
      if (!ser.coverId && ser.items.length) ser.coverId = ser.items[0].id;
    }
    seriesList.sort((a, b) => collator.compare(a.series, b.series));

    for (const cMap of tree.values()) {
      for (const sTree of cMap.values()) {
        for (const arr of sTree.values()) {
          arr.sort((a, b) => collator.compare(a.name, b.name));
        }
      }
    }

    const categories = Array.from(catSet).sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a.toUpperCase());
      const ib = CATEGORY_ORDER.indexOf(b.toUpperCase());
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return collator.compare(a, b);
    });

    state.items = items;
    state.byId = byId;
    state.seriesMap = seriesMap;
    state.seriesList = seriesList;
    state.categories = categories;
    state.tree = tree;
  }

  /* ---------- kapak bileşeni + lazy Telegram thumb fallback ---------- */

  function makeCoverElement(item, seriesFallbackId) {
    const wrap = document.createElement('div');
    wrap.className = 'cloud-poster';
    const targetId = (item && item.cover) ? item.id : (seriesFallbackId || (item && item.id));
    const color = hashColor((item && item.series) || (item && item.name) || targetId);

    const fallback = document.createElement('div');
    fallback.className = 'cloud-poster-fallback';
    fallback.style.background = 'linear-gradient(155deg, ' + color + '33, #141922 72%)';
    fallback.innerHTML = '<span>' + initials((item && (item.series || item.name)) || '?') + '</span>';
    wrap.appendChild(fallback);

    if (targetId) {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.dataset.coverId = targetId;
      img.src = coverUrl(targetId);
      img.onload = () => {
        img.classList.add('loaded');
        fallback.style.display = 'none';
      };
      img.onerror = () => {
        img.remove();
        // Kapak yerel olarak yoksa ve Telegram oturumu açıksa mesajdaki gömülü thumb'ı sessizce iste.
        if (state.tg.loggedIn && item && item.tg_message_id && !state.thumbRequested.has(item.id)) {
          state.thumbRequested.add(item.id);
          App.postHost({
            type: 'cloud-fetch-thumb',
            itemId: item.id,
            chatId: item.tg_chat_id,
            messageId: item.tg_message_id
          });
        }
      };
      wrap.appendChild(img);
    }
    return wrap;
  }

  /* ---------- arayüz render ---------- */

  function setHomeTab(tab) {
    state.activeTab = tab === 'cloud' ? 'cloud' : 'local';
    ui.tabLocal.classList.toggle('on', state.activeTab === 'local');
    ui.tabCloud.classList.toggle('on', state.activeTab === 'cloud');
    ui.localPane.hidden = state.activeTab !== 'local';
    ui.cloudPane.hidden = state.activeTab !== 'cloud';
    if (state.activeTab === 'cloud') {
      if (!state.catalog && state.config.hasCatalog) loadCatalog();
      else renderCloud();
    }
  }

  function renderCategoryChips() {
    const frag = document.createDocumentFragment();
    const makeChip = (cat, label) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-chip' + (state.selectedCategory === cat ? ' on' : '');
      btn.textContent = label;
      btn.addEventListener('click', () => {
        state.selectedCategory = cat;
        state.activeSeriesKey = null;
        renderCloud();
      });
      return btn;
    };
    frag.appendChild(makeChip('ALL', 'Tümü (' + state.seriesList.length + ')'));
    for (const cat of state.categories) {
      frag.appendChild(makeChip(cat, cat));
    }
    ui.cloudCats.replaceChildren(frag);
  }

  function itemMatchesFilters(item, q) {
    if (state.selectedCategory !== 'ALL' && item.category !== state.selectedCategory) return false;
    if (state.extFilter !== 'all' && item.ext !== state.extFilter) return false;
    if (state.statusFilter === 'reading' && !isItemStarted(item)) return false;
    if (state.statusFilter === 'unread' && (isItemStarted(item) || isItemDone(item))) return false;
    if (state.statusFilter === 'favorites' && !state.user.favorites[item.id]) return false;
    if (state.statusFilter === 'offline' && !state.cache.cached.has(item.id)) return false;
    if (q) {
      const hay = (item.series + ' ' + item.name + ' ' + item.category + ' ' + item.subpath).toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    return true;
  }

  function renderContinueRow() {
    const inProgress = state.items
      .filter((it) => isItemStarted(it))
      .sort((a, b) => ((state.user.progress[b.id] && state.user.progress[b.id].updatedAt) || 0) -
        ((state.user.progress[a.id] && state.user.progress[a.id].updatedAt) || 0))
      .slice(0, 8);

    if (!inProgress.length || state.search || state.selectedCategory !== 'ALL' || state.statusFilter !== 'all' || state.activeSeriesKey) {
      ui.cloudContinue.hidden = true;
      return;
    }
    ui.cloudContinue.hidden = false;
    const frag = document.createDocumentFragment();
    for (const item of inProgress) {
      const ser = state.seriesMap.get(item.category + '::' + item.series);
      const card = document.createElement('div');
      card.className = 'cloud-continue-card';
      card.addEventListener('click', () => openItem(item));
      const poster = makeCoverElement(item, ser && ser.coverId);
      const pct = itemProgressPct(item);
      const bar = document.createElement('div');
      bar.className = 'book-bar';
      bar.innerHTML = '<span style="width:' + pct + '%"></span>';
      poster.appendChild(bar);
      const info = document.createElement('div');
      info.className = 'cloud-continue-info';
      info.innerHTML =
        '<div class="cc-series"></div>' +
        '<div class="cc-name"></div>' +
        '<div class="cc-meta"></div>';
      info.querySelector('.cc-series').textContent = item.series;
      info.querySelector('.cc-name').textContent = item.name.replace(/\.[^.]+$/, '');
      info.querySelector('.cc-meta').textContent = '%' + pct + ' · ' + item.ext.toUpperCase();
      card.appendChild(poster);
      card.appendChild(info);
      frag.appendChild(card);
    }
    ui.cloudContinueGrid.replaceChildren(frag);
  }

  function renderSeriesBatch(reset) {
    if (reset) {
      state.renderedSeriesCount = 0;
      ui.cloudSeriesGrid.replaceChildren();
    }
    const list = state.filteredSeries;
    const start = state.renderedSeriesCount;
    const end = Math.min(list.length, start + PAGE_BATCH);
    const frag = document.createDocumentFragment();

    for (let i = start; i < end; i++) {
      const ser = list[i];
      const card = document.createElement('div');
      card.className = 'cloud-series-card';
      card.addEventListener('click', () => {
        state.activeSeriesKey = ser.key;
        renderCloud();
      });

      const coverItem = ser.items.find((x) => x.cover) || ser.fallbackMsgItem || ser.items[0];
      const poster = makeCoverElement(coverItem, ser.coverId);

      const badge = document.createElement('span');
      badge.className = 'book-kind';
      badge.textContent = ser.items.length + ' sayı';
      poster.appendChild(badge);

      const doneCount = ser.items.filter((x) => isItemDone(x)).length;
      if (doneCount > 0) {
        const pct = Math.round((doneCount / ser.items.length) * 100);
        const bar = document.createElement('div');
        bar.className = 'book-bar';
        bar.innerHTML = '<span style="width:' + pct + '%"></span>';
        poster.appendChild(bar);
      }

      const title = document.createElement('div');
      title.className = 'book-card-title';
      title.textContent = ser.series;

      const meta = document.createElement('div');
      meta.className = 'book-card-meta';
      meta.textContent = ser.category + ' · ' + formatBytes(ser.totalSize);

      card.appendChild(poster);
      card.appendChild(title);
      card.appendChild(meta);
      frag.appendChild(card);
    }

    ui.cloudSeriesGrid.appendChild(frag);
    state.renderedSeriesCount = end;
    ui.cloudLoadMore.hidden = end >= list.length;
    if (!ui.cloudLoadMore.hidden) {
      ui.cloudLoadMore.textContent = 'Daha fazla göster (' + (list.length - end) + ' seri kaldı)';
    }
  }

  function renderSeriesDetail(ser) {
    ui.cloudSeriesView.hidden = true;
    ui.cloudTreeView.hidden = true;
    ui.cloudContinue.hidden = true;
    ui.cloudSeriesDetail.hidden = false;

    const doneCount = ser.items.filter((x) => isItemDone(x)).length;
    ui.cloudDetailHead.replaceChildren();
    const coverItem = ser.items.find((x) => x.cover) || ser.fallbackMsgItem || ser.items[0];
    const poster = makeCoverElement(coverItem, ser.coverId);
    poster.classList.add('detail-poster');

    const info = document.createElement('div');
    info.className = 'detail-info';
    const catEl = document.createElement('div');
    catEl.className = 'hero-eyebrow';
    catEl.textContent = ser.category;
    const h = document.createElement('h2');
    h.textContent = ser.series;
    const meta = document.createElement('div');
    meta.className = 'hero-meta';
    meta.textContent = ser.items.length + ' sayı · ' + formatBytes(ser.totalSize) + ' · ' + doneCount + ' okundu';
    info.appendChild(catEl);
    info.appendChild(h);
    info.appendChild(meta);

    ui.cloudDetailHead.appendChild(poster);
    ui.cloudDetailHead.appendChild(info);

    const q = state.search.trim().toLowerCase();
    const visibleItems = ser.items.filter((it) => itemMatchesFilters(it, q));
    const frag = document.createDocumentFragment();
    for (const item of visibleItems) {
      frag.appendChild(makeIssueRow(item, ser.coverId));
    }
    ui.cloudDetailList.replaceChildren(frag);
  }

  function makeIssueRow(item, seriesCoverId) {
    const row = document.createElement('div');
    row.className = 'issue-row' + (isItemDone(item) ? ' done' : '');
    row.addEventListener('click', (ev) => {
      if (ev.target.closest('button')) return;
      openItem(item);
    });

    const thumb = makeCoverElement(item, seriesCoverId);
    thumb.classList.add('issue-thumb');

    const body = document.createElement('div');
    body.className = 'issue-body';
    const title = document.createElement('div');
    title.className = 'issue-title';
    title.textContent = item.name.replace(/\.[^.]+$/, '');

    const meta = document.createElement('div');
    meta.className = 'issue-meta';
    const parts = [item.ext.toUpperCase()];
    if (item.pages > 0) parts.push(item.pages + ' sayfa');
    if (item.size > 0) parts.push(formatBytes(item.size));
    const pct = itemProgressPct(item);
    if (pct > 0 && pct < 100) parts.push('%' + pct);
    if (state.cache.pinned.has(item.id)) parts.push('Sabitli');
    else if (state.cache.cached.has(item.id)) parts.push('Önbellekte');
    meta.textContent = parts.join(' · ');

    body.appendChild(title);
    body.appendChild(meta);

    if (pct > 0) {
      const track = document.createElement('div');
      track.className = 'issue-progress';
      track.innerHTML = '<span style="width:' + pct + '%"></span>';
      body.appendChild(track);
    }

    const actions = document.createElement('div');
    actions.className = 'issue-actions';

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = 'icon-btn small' + (state.user.favorites[item.id] ? ' on' : '');
    favBtn.title = 'Favori';
    favBtn.textContent = '★';
    favBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (state.user.favorites[item.id]) delete state.user.favorites[item.id];
      else state.user.favorites[item.id] = true;
      saveUserState();
      favBtn.classList.toggle('on', !!state.user.favorites[item.id]);
    });

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'icon-btn small' + (isItemDone(item) ? ' on' : '');
    doneBtn.title = 'Okundu işaretle';
    doneBtn.textContent = '✓';
    doneBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (state.user.completed[item.id]) delete state.user.completed[item.id];
      else state.user.completed[item.id] = true;
      saveUserState();
      renderCloud();
    });

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    const isPinned = state.cache.pinned.has(item.id);
    pinBtn.className = 'icon-btn small' + (isPinned ? ' on' : '');
    pinBtn.title = isPinned ? 'Çevrimdışı sabitlemeyi kaldır' : 'Çevrimdışı sakla / sabitle';
    pinBtn.textContent = '📌';
    pinBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      togglePinItem(item);
    });

    actions.appendChild(favBtn);
    actions.appendChild(doneBtn);
    actions.appendChild(pinBtn);

    row.appendChild(thumb);
    row.appendChild(body);
    row.appendChild(actions);
    return row;
  }

  function renderTreeView() {
    ui.cloudSeriesView.hidden = true;
    ui.cloudSeriesDetail.hidden = true;
    ui.cloudTreeView.hidden = false;

    const q = state.search.trim().toLowerCase();
    const frag = document.createDocumentFragment();
    const cats = state.selectedCategory === 'ALL' ? state.categories : [state.selectedCategory];

    for (const cat of cats) {
      const cMap = state.tree.get(cat);
      if (!cMap) continue;
      const catKey = 'c:' + cat;
      const seriesEntries = Array.from(cMap.entries()).sort((a, b) => collator.compare(a[0], b[0]));

      // Filter series having at least 1 matching item
      const matchingSeries = [];
      for (const [serName, subMap] of seriesEntries) {
        const subFiltered = [];
        for (const [subName, arr] of subMap.entries()) {
          const filtered = arr.filter((it) => itemMatchesFilters(it, q));
          if (filtered.length) subFiltered.push([subName, filtered]);
        }
        if (subFiltered.length) matchingSeries.push([serName, subFiltered]);
      }
      if (!matchingSeries.length) continue;

      const catNode = document.createElement('div');
      catNode.className = 'tree-node';
      const isCatOpen = state.treeOpen.has(catKey) || !!q || cats.length === 1;
      const catHead = document.createElement('button');
      catHead.type = 'button';
      catHead.className = 'tree-head cat';
      catHead.textContent = (isCatOpen ? '▾ ' : '▸ ') + cat + ' (' + matchingSeries.length + ' seri)';
      catHead.addEventListener('click', () => {
        if (state.treeOpen.has(catKey)) state.treeOpen.delete(catKey);
        else state.treeOpen.add(catKey);
        renderTreeView();
      });
      catNode.appendChild(catHead);

      if (isCatOpen) {
        const childWrap = document.createElement('div');
        childWrap.className = 'tree-children';
        for (const [serName, subFiltered] of matchingSeries.slice(0, 200)) {
          const serKey = 's:' + cat + '::' + serName;
          const isSerOpen = state.treeOpen.has(serKey) || !!q;
          const serCount = subFiltered.reduce((sum, pair) => sum + pair[1].length, 0);
          const serBtn = document.createElement('button');
          serBtn.type = 'button';
          serBtn.className = 'tree-head ser';
          serBtn.textContent = (isSerOpen ? '▾ ' : '▸ ') + serName + ' (' + serCount + ')';
          serBtn.addEventListener('click', () => {
            if (state.treeOpen.has(serKey)) state.treeOpen.delete(serKey);
            else state.treeOpen.add(serKey);
            renderTreeView();
          });
          childWrap.appendChild(serBtn);

          if (isSerOpen) {
            const serObj = state.seriesMap.get(cat + '::' + serName);
            const itemsWrap = document.createElement('div');
            itemsWrap.className = 'tree-items';
            for (const [subName, arr] of subFiltered) {
              if (subFiltered.length > 1) {
                const subLabel = document.createElement('div');
                subLabel.className = 'tree-sublabel';
                subLabel.textContent = subName;
                itemsWrap.appendChild(subLabel);
              }
              for (const it of arr) {
                itemsWrap.appendChild(makeIssueRow(it, serObj && serObj.coverId));
              }
            }
            childWrap.appendChild(itemsWrap);
          }
        }
        catNode.appendChild(childWrap);
      }
      frag.appendChild(catNode);
    }

    if (!frag.childNodes.length) {
      const empty = document.createElement('div');
      empty.className = 'cloud-no-match';
      empty.textContent = 'Filtreyle eşleşen öğe bulunamadı.';
      frag.appendChild(empty);
    }
    ui.cloudTreeView.replaceChildren(frag);
  }

  function renderCloud() {
    if (!state.items.length) {
      ui.cloudEmpty.hidden = false;
      ui.cloudContinue.hidden = true;
      ui.cloudSeriesView.hidden = true;
      ui.cloudTreeView.hidden = true;
      ui.cloudSeriesDetail.hidden = true;
      ui.cloudCats.replaceChildren();
      ui.cloudStats.textContent = 'Katalog yüklü değil';
      return;
    }

    ui.cloudEmpty.hidden = true;
    renderCategoryChips();

    const totalSize = state.items.reduce((s, it) => s + it.size, 0);
    ui.cloudStats.textContent = state.items.length + ' dosya · ' + state.seriesList.length + ' seri · ' +
      formatBytes(totalSize) + ' · Önbellek: ' + formatBytes(state.cache.totalBytes) + ' / ' + state.cache.limitMb + ' MB';

    if (state.activeSeriesKey && state.seriesMap.has(state.activeSeriesKey)) {
      renderSeriesDetail(state.seriesMap.get(state.activeSeriesKey));
      return;
    }

    ui.cloudSeriesDetail.hidden = true;
    renderContinueRow();

    if (state.viewMode === 'tree') {
      renderTreeView();
      return;
    }

    ui.cloudTreeView.hidden = true;
    ui.cloudSeriesView.hidden = false;

    const q = state.search.trim().toLowerCase();
    state.filteredSeries = state.seriesList.filter((ser) => {
      if (state.selectedCategory !== 'ALL' && ser.category !== state.selectedCategory) return false;
      return ser.items.some((it) => itemMatchesFilters(it, q));
    });
    renderSeriesBatch(true);
  }

  /* ---------- indirme, önbellek, prefetch ---------- */

  function showDownloadBar(item, current, total, speedBps) {
    ui.cloudDlBar.hidden = false;
    ui.cloudDlTitle.textContent = 'İndiriliyor: ' + item.name;
    const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
    ui.cloudDlFill.style.width = pct + '%';
    const speedMb = speedBps > 0 ? (speedBps / (1024 * 1024)).toFixed(1) + ' MB/sn' : '';
    ui.cloudDlMeta.textContent = '%' + pct + ' · ' + formatBytes(current) + (total > 0 ? ' / ' + formatBytes(total) : '') + (speedMb ? ' · ' + speedMb : '');
  }

  function hideDownloadBar() {
    ui.cloudDlBar.hidden = true;
    state.activeDownloadId = null;
  }

  function openItem(item) {
    if (!item) return;
    if (!state.cache.cached.has(item.id) && !state.tg.loggedIn) {
      App.toast('Bu sayıyı indirmek için önce Telegram hesabına bağlan.', {
        action: { label: 'Ayarlar', fn: openCloudModal },
        duration: 6000
      });
      return;
    }
    state.activeDownloadId = item.id;
    if (!state.cache.cached.has(item.id)) {
      showDownloadBar(item, 0, item.size || 0, 0);
    } else {
      App.setBusy(true, 'Açılıyor…');
    }
    App.postHost({
      type: 'cloud-open-item',
      itemId: item.id,
      name: item.name,
      ext: item.ext,
      chatId: item.tg_chat_id,
      messageId: item.tg_message_id,
      pin: false
    });
  }

  function togglePinItem(item) {
    const isPinned = state.cache.pinned.has(item.id);
    if (isPinned) {
      App.postHost({ type: 'cloud-pin-item', itemId: item.id, pinned: false });
      App.toast('Sabitleme kaldırıldı: ' + item.name, { duration: 2500 });
      return;
    }
    if (state.cache.cached.has(item.id)) {
      App.postHost({ type: 'cloud-pin-item', itemId: item.id, pinned: true });
      App.toast('Çevrimdışı sabitlendi: ' + item.name, { duration: 2500 });
      return;
    }
    if (!state.tg.loggedIn) {
      App.toast('Çevrimdışı indirmek için Telegram bağlantısı gerekli.', { duration: 4000 });
      return;
    }
    state.activeDownloadId = item.id;
    showDownloadBar(item, 0, item.size || 0, 0);
    App.postHost({
      type: 'cloud-open-item',
      itemId: item.id,
      name: item.name,
      ext: item.ext,
      chatId: item.tg_chat_id,
      messageId: item.tg_message_id,
      pin: true
    });
  }

  function getNeighbors(cloudId) {
    const item = state.byId.get(cloudId);
    if (!item) return null;
    const ser = state.seriesMap.get(item.category + '::' + item.series);
    if (!ser) return null;
    const idx = ser.items.findIndex((x) => x.id === cloudId);
    if (idx < 0) return null;
    return {
      prev: idx > 0 ? ser.items[idx - 1] : null,
      next: idx + 1 < ser.items.length ? ser.items[idx + 1] : null
    };
  }

  function onBookOpened(book) {
    hideDownloadBar();
    if (!book || !book.cloudId) return;
    if (!state.config.prefetchNext || !state.tg.loggedIn) return;
    const n = getNeighbors(book.cloudId);
    if (n && n.next && !state.cache.cached.has(n.next.id)) {
      App.postHost({
        type: 'cloud-prefetch-item',
        itemId: n.next.id,
        name: n.next.name,
        ext: n.next.ext,
        chatId: n.next.tg_chat_id,
        messageId: n.next.tg_message_id
      });
    }
  }

  function onBookProgress(book, page) {
    if (!book || !book.cloudId) return;
    state.user.progress[book.cloudId] = {
      page: page,
      pageCount: book.pageCount,
      updatedAt: Date.now()
    };
    if (book.pageCount > 1 && page >= book.pageCount - 1) {
      state.user.completed[book.cloudId] = true;
    }
    saveUserState();
  }

  /* ---------- ayarlar / giriş modalı ---------- */

  function openCloudModal() {
    ui.cloudModal.hidden = false;
    syncModalUI();
  }

  function closeCloudModal() {
    ui.cloudModal.hidden = true;
  }

  function syncModalUI() {
    if (state.config.apiId) ui.tgApiId.value = String(state.config.apiId);
    ui.tgApiHash.placeholder = state.config.hasApiHash ? '•••••••• (kayıtlı)' : 'my.telegram.org API Hash';
    ui.tgChatId.value = String(state.config.chatId || -1005983252781);
    ui.tgTopicId.value = String(state.config.topicId || 1);
    ui.tgCacheLimit.value = String(state.config.cacheLimitMb || 1024);
    ui.tgPrefetch.checked = !!state.config.prefetchNext;

    if (!state.tg.installed) {
      ui.tgStatusBadge.textContent = 'kurigram eksik';
      ui.tgStatusBadge.className = 'tg-badge err';
    } else if (state.tg.loggedIn) {
      const u = state.tg.user;
      const label = u ? ((u.first_name || '') + (u.username ? ' (@' + u.username + ')' : '')).trim() : 'Bağlı';
      ui.tgStatusBadge.textContent = 'Bağlı · ' + label;
      ui.tgStatusBadge.className = 'tg-badge ok';
    } else {
      ui.tgStatusBadge.textContent = 'Bağlı değil';
      ui.tgStatusBadge.className = 'tg-badge';
    }
    ui.tgLogoutBtn.hidden = !state.tg.loggedIn;

    ui.tgCacheSummary.textContent =
      formatBytes(state.cache.totalBytes) + ' / ' + state.cache.limitMb + ' MB (' +
      state.cache.count + ' dosya, ' + state.cache.pinnedCount + ' sabitli)';
  }

  /* ---------- host mesajları ---------- */

  function handleHostMessage(msg) {
    if (msg.type === 'cloud-config') {
      state.config = Object.assign(state.config, msg);
      syncModalUI();
      if (state.config.hasCatalog && !state.catalog) loadCatalog();
      return;
    }

    if (msg.type === 'cloud-cache-status') {
      state.cache.totalBytes = Number(msg.totalBytes) || 0;
      state.cache.pinnedBytes = Number(msg.pinnedBytes) || 0;
      state.cache.count = Number(msg.count) || 0;
      state.cache.pinnedCount = Number(msg.pinnedCount) || 0;
      state.cache.limitMb = Number(msg.limitMb) || state.config.cacheLimitMb;
      state.cache.cached = new Set(Array.isArray(msg.cachedIds) ? msg.cachedIds : []);
      state.cache.pinned = new Set(Array.isArray(msg.pinnedIds) ? msg.pinnedIds : []);
      syncModalUI();
      if (state.activeTab === 'cloud' && !App.viewer.book) renderCloud();
      return;
    }

    if (msg.type === 'cloud-tg-status') {
      const p = msg.payload || {};
      state.tg.installed = p.installed !== false;
      state.tg.loggedIn = !!p.logged_in;
      state.tg.user = p.user || null;
      syncModalUI();
      return;
    }

    if (msg.type === 'cloud-auth-result') {
      const p = msg.payload || {};
      if (msg.step === 'send') {
        if (p.ok) {
          ui.tgCodeRow.hidden = false;
          ui.tgCode.focus();
          App.toast('Doğrulama kodu Telegram hesabına gönderildi.', { duration: 4500 });
        } else {
          App.toast(p.error || 'Kod gönderilemedi.', { duration: 6000 });
        }
      } else if (msg.step === 'signin') {
        if (p.ok && p.logged_in) {
          state.tg.loggedIn = true;
          state.tg.user = p.user || null;
          ui.tgCodeRow.hidden = true;
          ui.tg2faRow.hidden = true;
          syncModalUI();
          App.toast('Telegram bağlantısı başarılı!', { duration: 4000 });
        } else if (p.need_2fa) {
          ui.tg2faRow.hidden = false;
          ui.tg2fa.focus();
          App.toast('2FA şifreni gir.', { duration: 4500 });
        } else {
          App.toast(p.error || 'Giriş başarısız.', { duration: 6000 });
        }
      } else if (msg.step === '2fa') {
        if (p.ok && p.logged_in) {
          state.tg.loggedIn = true;
          state.tg.user = p.user || null;
          ui.tgCodeRow.hidden = true;
          ui.tg2faRow.hidden = true;
          syncModalUI();
          App.toast('Telegram bağlantısı başarılı!', { duration: 4000 });
        } else {
          App.toast(p.error || '2FA doğrulanamadı.', { duration: 6000 });
        }
      } else if (msg.step === 'logout') {
        state.tg.loggedIn = false;
        state.tg.user = null;
        syncModalUI();
        App.toast('Telegram oturumu kapatıldı.', { duration: 3000 });
      }
      return;
    }

    if (msg.type === 'cloud-event') {
      const ev = msg.payload || {};
      if (ev.event === 'download_progress' && !ev.prefetch && ev.item_id === state.activeDownloadId) {
        const item = state.byId.get(ev.item_id);
        if (item) showDownloadBar(item, ev.current || 0, ev.total || item.size || 0, ev.speed_bps || 0);
      } else if (ev.event === 'sync_progress') {
        const pct = ev.total > 0 ? ' (%' + Math.round((ev.current / ev.total) * 100) + ')' : '';
        ui.tgSyncStatus.textContent = (ev.message || 'Senkronize ediliyor…') + pct;
      }
      return;
    }

    if (msg.type === 'cloud-download-done') {
      if (msg.itemId === state.activeDownloadId) hideDownloadBar();
      if (!msg.ok && !msg.prefetch) {
        App.setBusy(false);
        App.toast(msg.error || 'İndirme başarısız.', { duration: 6000 });
      }
      return;
    }

    if (msg.type === 'cloud-sync-done') {
      const p = msg.payload || {};
      ui.cloudSyncBtn.disabled = false;
      ui.tgSyncModalBtn.disabled = false;
      if (!p.ok) {
        ui.tgSyncStatus.textContent = p.error || 'Senkronizasyon hatası.';
        App.toast(p.error || 'Senkronizasyon başarısız.', { duration: 6500 });
        return;
      }
      let note = p.localImport ? (p.message || 'Yerel veriler içe aktarıldı.') : 'Katalog güncellendi.';
      if (p.covers_synced) note += ' ' + (p.covers_count || 0) + ' kapak açıldı.';
      else if (p.covers_missing) note += ' (covers.zip henüz yok; mevcut kapaklar kullanılıyor)';
      ui.tgSyncStatus.textContent = note;
      App.toast(note, { duration: 5000 });
      loadCatalog();
      return;
    }

    if (msg.type === 'cloud-thumb-ready' && msg.itemId) {
      const imgs = document.querySelectorAll('img[data-cover-id="' + msg.itemId + '"]');
      for (const img of imgs) {
        img.src = coverUrl(msg.itemId) + '?t=' + Date.now();
      }
    }
  }

  /* ---------- olay dinleyicileri ---------- */

  ui.tabLocal.addEventListener('click', () => setHomeTab('local'));
  ui.tabCloud.addEventListener('click', () => setHomeTab('cloud'));

  let searchTimer = 0;
  ui.cloudSearch.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = ui.cloudSearch.value || '';
      renderCloud();
    }, 160);
  });

  ui.cloudExtFilter.addEventListener('change', () => {
    state.extFilter = ui.cloudExtFilter.value;
    renderCloud();
  });

  ui.cloudStatusFilter.addEventListener('change', () => {
    state.statusFilter = ui.cloudStatusFilter.value;
    renderCloud();
  });

  ui.cloudViewSeries.addEventListener('click', () => {
    state.viewMode = 'series';
    state.activeSeriesKey = null;
    ui.cloudViewSeries.classList.add('on');
    ui.cloudViewTree.classList.remove('on');
    renderCloud();
  });

  ui.cloudViewTree.addEventListener('click', () => {
    state.viewMode = 'tree';
    state.activeSeriesKey = null;
    ui.cloudViewTree.classList.add('on');
    ui.cloudViewSeries.classList.remove('on');
    renderCloud();
  });

  ui.cloudDetailBack.addEventListener('click', () => {
    state.activeSeriesKey = null;
    renderCloud();
  });

  ui.cloudLoadMore.addEventListener('click', () => renderSeriesBatch(false));

  function triggerSync() {
    if (!state.tg.loggedIn) {
      openCloudModal();
      App.toast('Önce Telegram hesabına giriş yap.', { duration: 4000 });
      return;
    }
    ui.cloudSyncBtn.disabled = true;
    ui.tgSyncModalBtn.disabled = true;
    ui.tgSyncStatus.textContent = 'Senkronizasyon başlatılıyor…';
    App.toast('Telegram kataloğu senkronize ediliyor…', { duration: 3000 });
    App.postHost({ type: 'cloud-sync' });
  }

  ui.cloudSyncBtn.addEventListener('click', triggerSync);
  ui.tgSyncModalBtn.addEventListener('click', triggerSync);
  ui.cloudSettingsBtn.addEventListener('click', openCloudModal);
  ui.cloudModalClose.addEventListener('click', closeCloudModal);
  ui.cloudModal.addEventListener('click', (ev) => {
    if (ev.target === ui.cloudModal) closeCloudModal();
  });

  ui.cloudDlCancel.addEventListener('click', () => {
    if (state.activeDownloadId) {
      App.postHost({ type: 'cloud-cancel-download', itemId: state.activeDownloadId });
      hideDownloadBar();
    }
  });

  ui.tgSendCodeBtn.addEventListener('click', () => {
    App.postHost({
      type: 'cloud-auth-send',
      apiId: Number(ui.tgApiId.value) || state.config.apiId || 0,
      apiHash: ui.tgApiHash.value.trim(),
      phone: ui.tgPhone.value.trim()
    });
  });

  ui.tgSignInBtn.addEventListener('click', () => {
    App.postHost({
      type: 'cloud-auth-signin',
      phone: ui.tgPhone.value.trim(),
      code: ui.tgCode.value.trim()
    });
  });

  ui.tg2faBtn.addEventListener('click', () => {
    App.postHost({ type: 'cloud-auth-2fa', password: ui.tg2fa.value });
  });

  ui.tgLogoutBtn.addEventListener('click', () => {
    App.postHost({ type: 'cloud-auth-logout' });
  });

  ui.tgSaveConfigBtn.addEventListener('click', () => {
    App.postHost({
      type: 'cloud-save-config',
      apiId: Number(ui.tgApiId.value) || state.config.apiId || 0,
      apiHash: ui.tgApiHash.value.trim(),
      chatId: Number(ui.tgChatId.value) || -1005983252781,
      topicId: Number(ui.tgTopicId.value) || 1,
      cacheLimitMb: Number(ui.tgCacheLimit.value) || 1024,
      prefetchNext: ui.tgPrefetch.checked
    });
    ui.tgApiHash.value = '';
    App.toast('Bulut ayarları kaydedildi.', { duration: 2500 });
  });

  ui.tgClearCacheBtn.addEventListener('click', () => {
    App.postHost({ type: 'cloud-clear-cache' });
    App.toast('Sabitlenmemiş geçici önbellek temizlendi.', { duration: 3000 });
  });

  ui.tgImportCatalogBtn.addEventListener('click', () => App.postHost({ type: 'cloud-import-local', mode: 'catalog' }));
  ui.tgImportCoversZipBtn.addEventListener('click', () => App.postHost({ type: 'cloud-import-local', mode: 'covers-zip' }));
  ui.tgImportCoversDirBtn.addEventListener('click', () => App.postHost({ type: 'cloud-import-local', mode: 'covers-dir' }));

  const emptySyncBtn = $('#cloudEmptySync');
  const emptyImportBtn = $('#cloudEmptyImport');
  const emptySettingsBtn = $('#cloudEmptySettings');
  if (emptySyncBtn) emptySyncBtn.addEventListener('click', triggerSync);
  if (emptyImportBtn) emptyImportBtn.addEventListener('click', () => App.postHost({ type: 'cloud-import-local', mode: 'catalog' }));
  if (emptySettingsBtn) emptySettingsBtn.addEventListener('click', openCloudModal);

  window.KareCloud = {
    handleHostMessage: handleHostMessage,
    openItem: openItem,
    getNeighbors: getNeighbors,
    onBookOpened: onBookOpened,
    onBookProgress: onBookProgress,
    refreshView: () => { if (state.activeTab === 'cloud') renderCloud(); },
    openSettings: openCloudModal
  };

  App.postHost({ type: 'cloud-init' });
})();
