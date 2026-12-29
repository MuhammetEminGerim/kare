/* Kare — görüntüleyici çekirdeği: sayfa önbelleği, çift sayfa, dikey şerit (webtoon), yakınlaştırma. */
(function () {
  'use strict';

  const MAX_CACHE = 16;
  const MAX_STRIP_CACHE = 26;

  class KareViewer {
    constructor(options) {
      this.stage = options.stage;
      this.pagesEl = options.pages;
      this.hooks = options.hooks || {};

      this.book = null;
      this.page = 0;
      this.zoom = null;
      this.zoomFloor = 1;
      this.rtl = false;
      this.spread = false;
      this.cover = true;
      this.strip = false;
      this.trim = false;
      this.fit = 'height';
      this.keepZoom = false;
      this.visible = [];

      this._renderToken = 0;
      this._bookToken = 0;
      this._cache = new Map();
      this._trimCache = new Map();
      this._tick = 0;
      this._stripObserver = null;
      this._stripSlots = [];
      this._stripScrollRaf = 0;
      this._stripVisibleSet = new Set();
      this._navDir = 0;
      this._initialFocus = false;

      this._onStageScrollBound = () => this._onStripScroll();
    }

    static positionKey(id) { return 'kare:pos:' + id; }
    static bookSettingsKey(id) { return 'kare:book:' + id; }

    static readPosition(id) {
      try {
        const value = Number(localStorage.getItem(KareViewer.positionKey(id)));
        return Number.isFinite(value) ? value : 0;
      } catch (_) { return 0; }
    }

    static readBookSettings(id) {
      if (!id) return null;
      try {
        const raw = localStorage.getItem(KareViewer.bookSettingsKey(id));
        return raw ? JSON.parse(raw) : null;
      } catch (_) { return null; }
    }

    static saveBookSettings(id, data) {
      if (!id || !data) return;
      try {
        localStorage.setItem(KareViewer.bookSettingsKey(id), JSON.stringify({
          rtl: !!data.rtl,
          spread: !!data.spread,
          cover: !!data.cover,
          strip: !!data.strip,
          trim: !!data.trim,
          fit: data.fit || 'height'
        }));
      } catch (_) { /* depolama kapalı olabilir */ }
    }

    savePosition() {
      if (!this.book) return;
      try { localStorage.setItem(KareViewer.positionKey(this.book.id), String(this.page)); }
      catch (_) { /* depolama kapalı olabilir */ }
      if (typeof this.hooks.onProgress === 'function') {
        this.hooks.onProgress(this.book, this.page);
      }
    }

    async open(book, initialPage) {
      this._reset();
      this.book = book;
      this.page = Math.max(0, Math.min(book.pageCount - 1, Number(initialPage) || 0));
      this.zoom = null;
      this._navDir = 0;
      this._initialFocus = true;
      await this.render();
    }

    close() {
      this._reset();
      this._emit();
    }

    _destroyStrip() {
      if (this._stripObserver) {
        this._stripObserver.disconnect();
        this._stripObserver = null;
      }
      this.stage.removeEventListener('scroll', this._onStageScrollBound);
      if (this._stripScrollRaf) {
        cancelAnimationFrame(this._stripScrollRaf);
        this._stripScrollRaf = 0;
      }
      this._stripSlots = [];
      this._stripVisibleSet.clear();
    }

    _reset() {
      this._renderToken++;
      this._bookToken++;
      this._destroyStrip();
      this._revokeAll();
      this.pagesEl.replaceChildren();
      this.pagesEl.className = 'pages';
      this.book = null;
      this.page = 0;
      this.zoom = null;
      this.zoomFloor = 1;
      this.visible = [];
      this.stage.scrollTop = 0;
      this.stage.scrollLeft = 0;
    }

    _revokeAll() {
      for (const entry of this._cache.values()) {
        if (entry.url) URL.revokeObjectURL(entry.url);
      }
      this._cache.clear();
      for (const entry of this._trimCache.values()) {
        if (entry.url) URL.revokeObjectURL(entry.url);
      }
      this._trimCache.clear();
    }

    _emit() {
      if (typeof this.hooks.onState === 'function') this.hooks.onState();
    }

    _toast(message) {
      if (typeof this.hooks.onToast === 'function') this.hooks.onToast(message);
    }

    normalizeStart(index) {
      if (!this.book) return 0;
      let i = Math.max(0, Math.min(this.book.pageCount - 1, Math.floor(index) || 0));
      if (this.strip || !this.spread) return i;
      if (this.cover) {
        if (i <= 0) return 0;
        return 1 + Math.floor((i - 1) / 2) * 2;
      }
      return i - (i % 2);
    }

    viewIndices(start) {
      const indices = [start];
      if (this.book && !this.strip && this.spread && start + 1 < this.book.pageCount) {
        if (!(this.cover && start === 0)) indices.push(start + 1);
      }
      return indices;
    }

    lastStart() {
      return this.normalizeStart(this.book ? this.book.pageCount - 1 : 0);
    }

    canPrev() { return !!this.book && this.page > 0; }
    canNext() { return !!this.book && this.page < this.lastStart(); }

    _rawPageURL(index) {
      const book = this.book;
      const bookToken = this._bookToken;
      const cached = this._cache.get(index);
      if (cached) {
        cached.last = ++this._tick;
        if (cached.url) return Promise.resolve(cached.url);
        if (cached.promise) return cached.promise;
      }

      const entry = { last: ++this._tick, url: null, promise: null };
      this._cache.set(index, entry);

      entry.promise = (async () => {
        const blob = await book.getBlob(index);
        if (this.book !== book || this._bookToken !== bookToken) throw new Error('cancelled');
        const url = URL.createObjectURL(blob);
        entry.url = url;
        this._evict();
        return url;
      })();

      entry.promise.catch(() => {
        if (this._cache.get(index) === entry && !entry.url) this._cache.delete(index);
      });
      return entry.promise;
    }

    _detectTrimBox(img) {
      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      if (!nw || !nh || nw < 40 || nh < 40) return null;
      const scale = Math.min(1, 200 / Math.max(nw, nh));
      const w = Math.max(20, Math.round(nw * scale));
      const h = Math.max(20, Math.round(nh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      let data;
      try { data = ctx.getImageData(0, 0, w, h).data; }
      catch (_) { return null; }

      // Köşelerin ortalama parlaklığına göre beyaz/açık ya da koyu/siyah kenar modunu seç.
      const samplePts = [
        [0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]
      ];
      let cornerLuma = 0;
      for (const [sx, sy] of samplePts) {
        const i = (sy * w + sx) * 4;
        cornerLuma += (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
      }
      cornerLuma /= samplePts.length;
      const isLight = cornerLuma >= 210;
      const isDark = cornerLuma <= 30;
      if (!isLight && !isDark) return null;

      function isUniformMarginRow(y) {
        let bad = 0;
        const step = Math.max(1, Math.floor(w / 90));
        let total = 0;
        for (let x = 0; x < w; x += step) {
          const i = (y * w + x) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const luma = r * 0.299 + g * 0.587 + b * 0.114;
          const spread = Math.max(r, g, b) - Math.min(r, g, b);
          const ok = isLight ? (luma >= 232 && spread <= 24) : (luma <= 20 && spread <= 20);
          if (!ok) bad++;
          total++;
        }
        return bad / Math.max(1, total) <= 0.02;
      }

      function isUniformMarginCol(x, topY, botY) {
        let bad = 0;
        const step = Math.max(1, Math.floor((botY - topY) / 90));
        let total = 0;
        for (let y = topY; y <= botY; y += step) {
          const i = (y * w + x) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const luma = r * 0.299 + g * 0.587 + b * 0.114;
          const spread = Math.max(r, g, b) - Math.min(r, g, b);
          const ok = isLight ? (luma >= 232 && spread <= 24) : (luma <= 20 && spread <= 20);
          if (!ok) bad++;
          total++;
        }
        return bad / Math.max(1, total) <= 0.02;
      }

      const maxX = Math.floor(w * 0.2);
      const maxY = Math.floor(h * 0.2);
      let top = 0, bottom = h - 1, left = 0, right = w - 1;
      while (top < maxY && isUniformMarginRow(top)) top++;
      while (bottom > h - 1 - maxY && isUniformMarginRow(bottom)) bottom--;
      while (left < maxX && isUniformMarginCol(left, top, bottom)) left++;
      while (right > w - 1 - maxX && isUniformMarginCol(right, top, bottom)) right--;

      const pad = 1;
      top = Math.max(0, top - pad);
      left = Math.max(0, left - pad);
      bottom = Math.min(h - 1, bottom + pad);
      right = Math.min(w - 1, right + pad);

      const trimFrac = (top + (h - 1 - bottom)) / h + (left + (w - 1 - right)) / w;
      if (trimFrac < 0.03) return null;

      return {
        x: Math.round((left / w) * nw),
        y: Math.round((top / h) * nh),
        w: Math.max(1, Math.round(((right - left + 1) / w) * nw)),
        h: Math.max(1, Math.round(((bottom - top + 1) / h) * nh))
      };
    }

    _pageURL(index) {
      if (!this.trim) return this._rawPageURL(index);
      const book = this.book;
      const bookToken = this._bookToken;
      const cached = this._trimCache.get(index);
      if (cached) {
        cached.last = ++this._tick;
        if (cached.url) return Promise.resolve(cached.url);
        if (cached.promise) return cached.promise;
      }

      const entry = { last: ++this._tick, url: null, promise: null };
      this._trimCache.set(index, entry);

      entry.promise = (async () => {
        const rawUrl = await this._rawPageURL(index);
        if (this.book !== book || this._bookToken !== bookToken) throw new Error('cancelled');
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('load'));
          el.src = rawUrl;
        });
        if (this.book !== book || this._bookToken !== bookToken) throw new Error('cancelled');
        const box = this._detectTrimBox(img);
        if (!box) return rawUrl;
        const canvas = document.createElement('canvas');
        canvas.width = box.w;
        canvas.height = box.h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.92));
        if (!blob || this.book !== book || this._bookToken !== bookToken) return rawUrl;
        const url = URL.createObjectURL(blob);
        entry.url = url;
        this._evictTrim();
        return url;
      })();

      entry.promise.catch(() => {
        if (this._trimCache.get(index) === entry && !entry.url) this._trimCache.delete(index);
      });
      return entry.promise;
    }

    _evictTrim() {
      const limit = this.strip ? MAX_STRIP_CACHE : MAX_CACHE;
      if (this._trimCache.size <= limit) return;
      const protect = new Set(this.visible);
      if (this.strip) {
        for (const i of this._stripVisibleSet) protect.add(i);
      }
      const candidates = Array.from(this._trimCache.entries())
        .filter(([i, entry]) => entry.url && !protect.has(i))
        .sort((a, b) => a[1].last - b[1].last);
      while (this._trimCache.size > limit && candidates.length) {
        const [i, entry] = candidates.shift();
        this._trimCache.delete(i);
        if (entry.url) URL.revokeObjectURL(entry.url);
      }
    }

    _evict() {
      const limit = this.strip ? MAX_STRIP_CACHE : MAX_CACHE;
      if (this._cache.size <= limit) return;
      const protect = new Set(this.visible);
      if (this.strip) {
        for (const i of this._stripVisibleSet) protect.add(i);
      }
      const candidates = Array.from(this._cache.entries())
        .filter(([i, entry]) => entry.url && !protect.has(i))
        .sort((a, b) => a[1].last - b[1].last);
      while (this._cache.size > limit && candidates.length) {
        const [i, entry] = candidates.shift();
        this._cache.delete(i);
        if (this.strip && this._stripSlots[i]) {
          const slot = this._stripSlots[i];
          const img = slot.querySelector('img');
          if (img) {
            img.removeAttribute('src');
            delete slot.dataset.loaded;
          }
        }
        if (entry.url) URL.revokeObjectURL(entry.url);
      }
    }

    async render() {
      if (!this.book) return;
      if (this.strip) {
        await this._renderStrip();
        return;
      }
      this._destroyStrip();

      const book = this.book;
      const token = ++this._renderToken;
      this.page = this.normalizeStart(this.page);
      const indices = this.viewIndices(this.page);
      this.visible = indices;

      const results = await Promise.allSettled(indices.map((i) => this._pageURL(i)));
      if (token !== this._renderToken || this.book !== book) return;

      const pages = [];
      let failed = 0;
      results.forEach((result, k) => {
        if (result.status === 'fulfilled') pages.push({ index: indices[k], url: result.value });
        else failed++;
      });

      if (!pages.length) {
        this._toast('Sayfa yüklenemedi. Arşiv bozuk olabilir.');
        this._emit();
        return;
      }
      if (failed && pages.length < indices.length) this._toast('Bir sayfa yüklenemedi.');

      if (this.rtl && pages.length === 2) pages.reverse();

      const images = pages.map((page) => {
        const img = document.createElement('img');
        img.className = 'page-img';
        img.dataset.index = String(page.index);
        img.alt = 'Sayfa ' + (page.index + 1);
        img.draggable = false;
        img.decoding = 'async';
        img.src = page.url;
        img.addEventListener('error', () => img.classList.add('page-error'));
        img.addEventListener('load', () => {
          if (this.zoom != null) this.applyView();
        });
        return img;
      });

      this.pagesEl.replaceChildren(...images);
      this.stage.scrollTop = 0;
      this.stage.scrollLeft = 0;
      this.applyView();
      if (this._initialFocus) {
        this._initialFocus = false;
        this.pagesEl.classList.add('page-focus-in');
      } else if (this._navDir !== 0) {
        const visualDir = this.rtl ? -this._navDir : this._navDir;
        this.pagesEl.classList.add(visualDir > 0 ? 'page-turn-next' : 'page-turn-prev');
      }
      this._navDir = 0;
      this._emit();
      this._prefetch();
    }

    async _renderStrip() {
      this._destroyStrip();
      const book = this.book;
      const token = ++this._renderToken;
      this.page = Math.max(0, Math.min(book.pageCount - 1, this.page));
      this.visible = [this.page];

      const frag = document.createDocumentFragment();
      const slots = [];
      for (let i = 0; i < book.pageCount; i++) {
        const slot = document.createElement('div');
        slot.className = 'strip-slot';
        slot.dataset.index = String(i);
        const badge = document.createElement('span');
        badge.className = 'strip-num';
        badge.textContent = String(i + 1);
        slot.appendChild(badge);
        frag.appendChild(slot);
        slots.push(slot);
      }
      this._stripSlots = slots;
      this.pagesEl.replaceChildren(frag);
      this.applyView();

      const targetSlot = slots[this.page];
      if (targetSlot) {
        this._loadStripSlot(targetSlot, book, token);
      }

      if (typeof IntersectionObserver !== 'undefined') {
        this._stripObserver = new IntersectionObserver((entries) => {
          if (this._renderToken !== token || this.book !== book) return;
          for (const entry of entries) {
            const idx = Number(entry.target.dataset.index);
            if (entry.isIntersecting) {
              this._stripVisibleSet.add(idx);
              this._loadStripSlot(entry.target, book, token);
            } else {
              this._stripVisibleSet.delete(idx);
            }
          }
        }, { root: this.stage, rootMargin: '1100px 0px' });
        for (const s of slots) this._stripObserver.observe(s);
      } else {
        for (const s of slots.slice(0, 8)) this._loadStripSlot(s, book, token);
      }

      this.stage.addEventListener('scroll', this._onStageScrollBound, { passive: true });
      requestAnimationFrame(() => {
        if (this._renderToken !== token || this.book !== book) return;
        this._scrollToStripIndex(this.page, false);
        this._emit();
      });
    }

    async _loadStripSlot(slot, book, token) {
      if (!slot || slot.dataset.loaded || slot.dataset.loading) return;
      const idx = Number(slot.dataset.index);
      slot.dataset.loading = '1';
      slot.classList.add('loading');
      try {
        const url = await this._pageURL(idx);
        if (this._renderToken !== token || this.book !== book) return;
        let img = slot.querySelector('img');
        if (!img) {
          img = document.createElement('img');
          img.className = 'page-img';
          img.dataset.index = String(idx);
          img.alt = 'Sayfa ' + (idx + 1);
          img.draggable = false;
          img.decoding = 'async';
          slot.insertBefore(img, slot.firstChild);
        }
        img.onload = () => {
          if (img.naturalWidth && img.naturalHeight) {
            slot.style.aspectRatio = img.naturalWidth + ' / ' + img.naturalHeight;
          }
          if (this.zoom != null) {
            img.style.width = Math.max(1, Math.round(img.naturalWidth * this.zoom)) + 'px';
            img.style.height = 'auto';
          }
          slot.classList.remove('loading');
        };
        img.onerror = () => {
          img.classList.add('page-error');
          slot.classList.remove('loading');
        };
        img.src = url;
        slot.dataset.loaded = '1';
      } catch (_) {
        slot.classList.remove('loading');
      } finally {
        delete slot.dataset.loading;
      }
    }

    _scrollToStripIndex(index, smooth) {
      const slot = this._stripSlots[index];
      if (!slot) return;
      const top = Math.max(0, slot.offsetTop - 8);
      if (smooth) this.stage.scrollTo({ top: top, behavior: 'smooth' });
      else this.stage.scrollTop = top;
    }

    _onStripScroll() {
      if (!this.strip || !this._stripSlots.length || this._stripScrollRaf) return;
      this._stripScrollRaf = requestAnimationFrame(() => {
        this._stripScrollRaf = 0;
        if (!this.strip || !this.book) return;
        const probe = this.stage.scrollTop + this.stage.clientHeight * 0.35;
        let lo = 0;
        let hi = this._stripSlots.length - 1;
        let found = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const slot = this._stripSlots[mid];
          if (slot.offsetTop <= probe) {
            found = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        if (found !== this.page) {
          this.page = found;
          this.visible = [found];
          this.savePosition();
          this._emit();
        }
      });
    }

    _prefetch() {
      if (!this.book) return;
      const book = this.book;
      for (let k = 1; k <= 4; k++) {
        const index = this.page + k;
        if (index >= book.pageCount) break;
        this._pageURL(index).catch(() => {});
      }
    }

    goTo(index, options) {
      if (!this.book) return Promise.resolve();
      const target = this.normalizeStart(index);
      const force = !!(options && options.force);
      if (this.strip) {
        this.page = target;
        this.visible = [target];
        this._scrollToStripIndex(target, !(options && options.instant));
        this.savePosition();
        this._emit();
        return Promise.resolve();
      }
      if (!force && target === this.page && this.pagesEl.children.length) {
        this.savePosition();
        this._emit();
        return Promise.resolve();
      }
      const prevPage = this.page;
      this.page = target;
      if (options && typeof options.dir === 'number') this._navDir = options.dir;
      else if (target !== prevPage) this._navDir = target > prevPage ? 1 : -1;
      else this._navDir = 0;
      if (!this.keepZoom) this.zoom = null;
      this.savePosition();
      return this.render();
    }

    step(direction) {
      if (!this.book) return Promise.resolve();
      let p = this.page;
      if (this.strip) {
        p = Math.max(0, Math.min(this.book.pageCount - 1, p + direction));
        if (p === this.page) return Promise.resolve();
        return this.goTo(p);
      }
      if (this.spread) {
        if (direction > 0) {
          p = (p === 0 && this.cover) ? 1 : p + 2;
        } else {
          p = p <= 1 ? 0 : p - 2;
        }
      } else {
        p += direction;
      }
      p = Math.max(0, Math.min(this.lastStart(), p));
      if (p === this.page) return Promise.resolve();
      return this.goTo(p);
    }

    next() { return this.step(1); }
    prev() { return this.step(-1); }

    setFit(fit) {
      if (fit !== 'height' && fit !== 'width' && fit !== 'original') return;
      this.fit = fit;
      this.zoom = null;
      this.applyView();
      this._emit();
    }

    setSpread(value) {
      this.spread = !!value;
      if (this.spread && this.strip) this.strip = false;
      this.zoom = null;
      this.page = this.normalizeStart(this.page);
      return this.render();
    }

    setCover(value) {
      this.cover = !!value;
      this.zoom = null;
      this.page = this.normalizeStart(this.page);
      return this.render();
    }

    setRtl(value) {
      this.rtl = !!value;
      this.zoom = null;
      return this.render();
    }

    setStrip(value) {
      this.strip = !!value;
      this.zoom = null;
      this.page = this.normalizeStart(this.page);
      return this.render();
    }

    setTrim(value) {
      this.trim = !!value;
      this.zoom = null;
      return this.render();
    }

    fitScale(image) {
      const img = image || this.pagesEl.querySelector('.page-img');
      if (!img || !img.naturalWidth || !img.clientWidth) return this.zoomFloor || 1;
      return img.clientWidth / img.naturalWidth;
    }

    applyView() {
      if (this.strip) {
        this.pagesEl.className = 'pages mode-strip';
        const imgs = Array.from(this.pagesEl.querySelectorAll('.page-img'));
        if (this.zoom != null) {
          this.pagesEl.classList.add('strip-zoomed');
          for (const img of imgs) {
            if (!img.naturalWidth) continue;
            img.style.width = Math.max(1, Math.round(img.naturalWidth * this.zoom)) + 'px';
            img.style.height = 'auto';
          }
        } else {
          if (this.fit === 'width') this.pagesEl.classList.add('strip-width');
          else if (this.fit === 'original') this.pagesEl.classList.add('strip-original');
          for (const img of imgs) {
            img.style.width = '';
            img.style.height = '';
          }
        }
        return;
      }

      const images = Array.from(this.pagesEl.querySelectorAll('.page-img'));
      this.pagesEl.className = 'pages';
      this.pagesEl.classList.toggle('multi', images.length > 1);
      if (!images.length) return;

      if (this.zoom != null) {
        this.pagesEl.classList.add('zoomed');
        for (const img of images) {
          if (!img.naturalWidth) continue;
          img.style.width = Math.max(1, Math.round(img.naturalWidth * this.zoom)) + 'px';
          img.style.height = 'auto';
        }
      } else {
        this.pagesEl.classList.add('mode-' + this.fit);
        for (const img of images) {
          img.style.width = '';
          img.style.height = '';
        }
      }
    }

    zoomBy(factor) {
      if (!this.book) return;
      const images = Array.from(this.pagesEl.querySelectorAll('.page-img'));
      if (!images.length) return;

      const refImg = images.find((i) => i.naturalWidth > 0 && i.clientWidth > 0) || images[0];
      if (this.zoom == null) {
        this.zoomFloor = this.fitScale(refImg);
        this.zoom = this.zoomFloor * factor;
      } else {
        this.zoom *= factor;
      }

      if (!this.keepZoom && this.zoom <= this.zoomFloor * 1.01) {
        this.resetZoom();
        return;
      }
      this.zoom = Math.max(0.2, Math.min(8, this.zoom));

      const cx = (this.stage.scrollLeft + this.stage.clientWidth / 2) / Math.max(1, this.stage.scrollWidth);
      const cy = (this.stage.scrollTop + this.stage.clientHeight / 2) / Math.max(1, this.stage.scrollHeight);
      this.applyView();
      this._scrollToRatio(cx, cy);
      this._emit();
    }

    _scrollToRatio(cx, cy) {
      const stage = this.stage;
      const maxLeft = Math.max(0, stage.scrollWidth - stage.clientWidth);
      const maxTop = Math.max(0, stage.scrollHeight - stage.clientHeight);
      stage.scrollLeft = Math.min(maxLeft, Math.max(0, cx * stage.scrollWidth - stage.clientWidth / 2));
      stage.scrollTop = Math.min(maxTop, Math.max(0, cy * stage.scrollHeight - stage.clientHeight / 2));
    }

    zoomIn() { this.zoomBy(1.25); }
    zoomOut() { this.zoomBy(1 / 1.25); }

    resetZoom() {
      this.zoom = null;
      this.applyView();
      if (!this.strip) {
        this.stage.scrollTop = 0;
        this.stage.scrollLeft = 0;
      }
      this._emit();
    }

    toggleZoom() {
      if (this.zoom != null) {
        this.resetZoom();
        return;
      }
      const base = this.fitScale();
      this.zoomFloor = base;
      this.zoom = base >= 0.97 ? Math.min(8, base * 2) : 1;
      this.applyView();
      this._scrollToRatio(0.5, 0.5);
      this._emit();
    }

    zoomPercent() {
      return this.zoom == null ? null : Math.round(this.zoom * 100);
    }
  }

  window.KareViewer = KareViewer;
})();
