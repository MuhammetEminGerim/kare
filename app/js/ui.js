/* Kare — kullanıcı etkileşimleri: pencere denetimleri, kısayollar, akıllı tekerlek, büyüteç, sayfaya atlama, slider önizleme. */
(function () {
  'use strict';

  const App = window.KareApp;
  if (!App) return;

  const refs = App.refs;
  const viewer = App.viewer;
  const toast = App.toast;

  /* ---------- pencere denetimleri ---------- */

  refs.winMinBtn.addEventListener('click', () => App.postHost({ type: 'window-min' }));
  refs.winMaxBtn.addEventListener('click', () => App.postHost({ type: 'window-max' }));
  refs.winCloseBtn.addEventListener('click', () => App.postHost({ type: 'window-close' }));
  refs.homeBtn.addEventListener('click', () => App.goHome());
  refs.backHomeBtn.addEventListener('click', () => App.goHome());

  /* ---------- dosya seçimi ---------- */

  function pickFiles() {
    refs.fileInput.value = '';
    refs.fileInput.click();
  }

  function pickFolder() {
    refs.folderInput.value = '';
    refs.folderInput.click();
  }

  refs.openBtn.addEventListener('click', pickFiles);
  refs.emptyOpen.addEventListener('click', pickFiles);
  refs.emptyFolder.addEventListener('click', pickFolder);
  refs.shelfOpenBtn.addEventListener('click', pickFiles);
  refs.shelfFolderBtn.addEventListener('click', pickFolder);

  refs.fileInput.addEventListener('change', () => {
    const files = Array.from(refs.fileInput.files || []);
    refs.fileInput.value = '';
    App.handleFiles(files);
  });

  refs.folderInput.addEventListener('change', () => {
    const files = Array.from(refs.folderInput.files || []);
    refs.folderInput.value = '';
    App.handleFiles(files);
  });

  /* ---------- hızlı okuma modları ---------- */

  refs.quickSpread.addEventListener('click', () => App.setOption('spread', !(viewer.spread && !viewer.strip)));
  refs.quickRtl.addEventListener('click', () => App.setOption('rtl', !viewer.rtl));
  refs.quickStrip.addEventListener('click', () => App.setOption('strip', !viewer.strip));
  refs.quickLoupe.addEventListener('click', () => toggleLoupePin());
  refs.pinBtn.addEventListener('click', () => App.togglePinChrome());

  /* ---------- gezinme & sonraki/önceki sayı ---------- */

  refs.prevBtn.addEventListener('click', () => viewer.prev());
  refs.nextBtn.addEventListener('click', () => viewer.next());
  refs.prevIssueBtn.addEventListener('click', () => App.openPrevIssue());
  refs.nextIssueNavBtn.addEventListener('click', () => App.openNextIssue());
  refs.nextIssueBtn.addEventListener('click', () => App.openNextIssue());
  refs.sidebarBtn.addEventListener('click', () => App.toggleSidebar());
  refs.zoomInBtn.addEventListener('click', () => viewer.zoomIn());
  refs.zoomOutBtn.addEventListener('click', () => viewer.zoomOut());
  refs.zoomLabel.addEventListener('click', () => viewer.resetZoom());

  /* ---------- sayfaya git (inline jump) ---------- */

  function openPageJump() {
    if (!viewer.book) return;
    App.revealChrome(0);
    refs.pageLabel.hidden = true;
    refs.pageJumpInput.hidden = false;
    refs.pageJumpInput.max = String(viewer.book.pageCount);
    refs.pageJumpInput.value = String(viewer.page + 1);
    refs.pageJumpInput.focus();
    refs.pageJumpInput.select();
  }

  function closePageJump(commit) {
    if (refs.pageJumpInput.hidden) return;
    const raw = Number(refs.pageJumpInput.value);
    refs.pageJumpInput.hidden = true;
    refs.pageLabel.hidden = false;
    if (commit && viewer.book && Number.isFinite(raw)) {
      const target = Math.max(1, Math.min(viewer.book.pageCount, Math.round(raw))) - 1;
      viewer.goTo(target);
    }
    App.scheduleHideChrome(2000);
  }

  refs.pageLabel.addEventListener('click', openPageJump);
  refs.pageJumpInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      closePageJump(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closePageJump(false);
    }
  });
  refs.pageJumpInput.addEventListener('blur', () => closePageJump(false));

  /* ---------- slider & önizleme ---------- */

  let seekTimer = null;
  let previewTimer = 0;
  let previewIdx = -1;

  refs.slider.addEventListener('input', () => {
    if (!viewer.book) return;
    clearTimeout(seekTimer);
    const value = Number(refs.slider.value);
    seekTimer = setTimeout(() => viewer.goTo(value), 90);
  });

  refs.slider.addEventListener('change', () => {
    if (!viewer.book) return;
    clearTimeout(seekTimer);
    viewer.goTo(Number(refs.slider.value));
  });

  function updateSliderPreview(event) {
    if (!viewer.book || refs.slider.disabled) {
      refs.sliderPreview.hidden = true;
      return;
    }
    const rect = refs.slider.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * Math.max(0, viewer.book.pageCount - 1));
    refs.sliderPreview.style.left = Math.max(52, Math.min(rect.width - 52, ratio * rect.width)) + 'px';
    refs.sliderPreviewLabel.textContent = (idx + 1) + ' / ' + viewer.book.pageCount;
    refs.sliderPreview.hidden = false;
    if (idx === previewIdx) return;
    previewIdx = idx;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(async () => {
      const target = idx;
      const data = await App.getThumbData(target);
      if (data && previewIdx === target && !refs.sliderPreview.hidden) {
        refs.sliderPreviewImg.src = data;
      }
    }, 65);
  }

  refs.slider.addEventListener('mousemove', updateSliderPreview);
  refs.slider.addEventListener('mouseleave', () => {
    clearTimeout(previewTimer);
    previewIdx = -1;
    refs.sliderPreview.hidden = true;
  });

  /* ---------- otomatik gizlenen çubuklar (hareket / kenar) ---------- */

  let lastRevealCheck = 0;
  window.addEventListener('pointermove', (event) => {
    if (!viewer.book) return;
    if (event.clientY < 56 || event.clientY > window.innerHeight - 60) {
      App.revealChrome(2200);
      return;
    }
    const now = performance.now();
    if (now - lastRevealCheck > 250) {
      lastRevealCheck = now;
      if (!App.state.pinChrome && !App.state.chromeHidden) {
        App.scheduleHideChrome(2400);
      }
    }
  }, { passive: true });

  refs.topbar.addEventListener('mouseenter', () => App.revealChrome(0));
  refs.topbar.addEventListener('mouseleave', () => App.scheduleHideChrome(1800));
  refs.bottombar.addEventListener('mouseenter', () => App.revealChrome(0));
  refs.bottombar.addEventListener('mouseleave', () => App.scheduleHideChrome(1800));

  /* ---------- büyüteç (loupe) ---------- */

  let loupeHold = false;
  let loupeZoom = 2.2;
  let loupeX = 0;
  let loupeY = 0;
  const LOUPE_SIZE = 220;

  function isLoupeActive() {
    return !!viewer.book && (loupeHold || App.state.loupePinned);
  }

  function toggleLoupePin() {
    if (!viewer.book) return;
    App.state.loupePinned = !App.state.loupePinned;
    refs.quickLoupe.classList.toggle('on', App.state.loupePinned);
    if (!App.state.loupePinned) hideLoupe();
    else if (loupeX || loupeY) renderLoupe(loupeX, loupeY);
  }

  function hideLoupe() {
    refs.loupe.hidden = true;
    refs.stage.classList.remove('loupe-active');
  }

  function renderLoupe(clientX, clientY) {
    if (!isLoupeActive()) {
      hideLoupe();
      return;
    }
    const els = document.elementsFromPoint(clientX, clientY);
    const img = els.find((el) => el.tagName === 'IMG' && el.classList.contains('page-img') && el.naturalWidth > 0);
    if (!img) {
      hideLoupe();
      return;
    }
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      hideLoupe();
      return;
    }

    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    const bgW = rect.width * loupeZoom;
    const bgH = rect.height * loupeZoom;
    const posX = -(relX * loupeZoom - LOUPE_SIZE / 2);
    const posY = -(relY * loupeZoom - LOUPE_SIZE / 2);

    refs.loupe.hidden = false;
    refs.stage.classList.add('loupe-active');
    refs.loupe.style.left = clientX + 'px';
    refs.loupe.style.top = clientY + 'px';
    refs.loupe.style.backgroundImage = 'url("' + img.currentSrc + '")';
    refs.loupe.style.backgroundSize = bgW + 'px ' + bgH + 'px';
    refs.loupe.style.backgroundPosition = posX + 'px ' + posY + 'px';
    refs.loupeBadge.textContent = loupeZoom.toFixed(1) + '×';
  }

  refs.stage.addEventListener('contextmenu', (event) => {
    if (viewer.book) event.preventDefault();
  });

  refs.stage.addEventListener('pointerdown', (event) => {
    if (event.button === 2 && viewer.book) {
      event.preventDefault();
      loupeHold = true;
      loupeX = event.clientX;
      loupeY = event.clientY;
      renderLoupe(loupeX, loupeY);
    }
  });

  window.addEventListener('pointermove', (event) => {
    loupeX = event.clientX;
    loupeY = event.clientY;
    if (isLoupeActive()) renderLoupe(loupeX, loupeY);
  }, { passive: true });

  window.addEventListener('pointerup', (event) => {
    if (event.button === 2 && loupeHold) {
      loupeHold = false;
      if (!App.state.loupePinned) hideLoupe();
    }
  });

  /* ---------- ayarlar ---------- */

  function closeSettings() {
    refs.settingsPanel.classList.remove('open');
    refs.settingsBtn.classList.remove('on');
    App.scheduleHideChrome(1800);
  }

  function toggleSettings() {
    const open = !refs.settingsPanel.classList.contains('open');
    refs.settingsPanel.classList.toggle('open', open);
    refs.settingsBtn.classList.toggle('on', open);
    if (open) App.revealChrome(0);
    else App.scheduleHideChrome(1800);
  }

  refs.settingsBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleSettings();
  });

  document.addEventListener('click', (event) => {
    if (!refs.settingsPanel.classList.contains('open')) return;
    if (refs.settingsPanel.contains(event.target)) return;
    if (refs.settingsBtn.contains(event.target)) return;
    closeSettings();
  });

  refs.optRtl.addEventListener('change', () => App.setOption('rtl', refs.optRtl.checked));
  refs.optSpread.addEventListener('change', () => App.setOption('spread', refs.optSpread.checked));
  refs.optCover.addEventListener('change', () => App.setOption('cover', refs.optCover.checked));
  refs.optStrip.addEventListener('change', () => App.setOption('strip', refs.optStrip.checked));
  refs.optTrim.addEventListener('change', () => App.setOption('trim', refs.optTrim.checked));
  refs.optKeepZoom.addEventListener('change', () => App.setOption('keepZoom', refs.optKeepZoom.checked));
  refs.optPinChrome.addEventListener('change', () => App.setOption('pinChrome', refs.optPinChrome.checked));

  function updateTone(b, c, w) {
    App.settings.brightness = b;
    App.settings.contrast = c;
    App.settings.warmth = w;
    App.applyToneFilter();
    App.saveSettings();
  }

  refs.optBrightness.addEventListener('input', () => updateTone(Number(refs.optBrightness.value), App.settings.contrast, App.settings.warmth));
  refs.optContrast.addEventListener('input', () => updateTone(App.settings.brightness, Number(refs.optContrast.value), App.settings.warmth));
  refs.optWarmth.addEventListener('input', () => updateTone(App.settings.brightness, App.settings.contrast, Number(refs.optWarmth.value)));
  refs.toneNightBtn.addEventListener('click', () => updateTone(82, 108, 22));
  refs.toneResetBtn.addEventListener('click', () => updateTone(100, 100, 0));

  refs.fitGroup.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-fit]');
    if (!btn) return;
    App.applyFit(btn.dataset.fit);
  });

  refs.assocBtn.addEventListener('click', () => {
    App.postHost({ type: 'register-assoc' });
  });

  /* ---------- yardım ---------- */

  function openHelp() {
    closeSettings();
    App.revealChrome(0);
    App.openOverlay(refs.helpOverlay);
  }

  function closeHelp() {
    App.closeOverlay(refs.helpOverlay);
    App.scheduleHideChrome(1800);
  }

  document.querySelector('#helpBtn').addEventListener('click', openHelp);
  document.querySelector('#helpClose').addEventListener('click', closeHelp);
  refs.helpOverlay.addEventListener('click', (event) => {
    if (event.target === refs.helpOverlay) closeHelp();
  });

  /* ---------- tam ekran ---------- */

  async function toggleFullscreen() {
    if (window.chrome && window.chrome.webview) {
      App.postHost({ type: 'window-fullscreen' });
      return;
    }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (_) {
      toast('Tam ekran başlatılamadı.');
    }
  }

  document.querySelector('#fullscreenBtn').addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement || !!App.state.fullscreen;
    document.querySelector('#fullscreenBtn').classList.toggle('on', on);
    refs.app.classList.toggle('is-fullscreen', on);
  });

  /* ---------- sahne: tıklama, çift tık, akıllı tekerlek, sürükleme ---------- */

  let suppressClick = false;
  let drag = null;
  let lastWheel = 0;
  let edgeAt = 0;
  let edgeDir = 0;

  refs.stage.addEventListener('click', (event) => {
    if (suppressClick) { suppressClick = false; return; }
    if (!viewer.book) return;
    if (App.state.loupePinned) return;
    if (event.target.closest('button, input, a, label, .home, .next-issue-bar')) return;
    if (viewer.strip) {
      App.revealChrome(2200);
      return;
    }
    const rect = refs.stage.getBoundingClientRect();
    if (!rect.width) return;
    const x = (event.clientX - rect.left) / rect.width;
    if (x < 0.25) {
      if (viewer.rtl) viewer.next(); else viewer.prev();
    } else if (x > 0.75) {
      if (viewer.rtl) viewer.prev(); else viewer.next();
    } else {
      if (App.state.chromeHidden) App.revealChrome(2600);
      else if (!App.state.pinChrome) {
        App.state.chromeHidden = true;
        refs.app.classList.add('chrome-hidden');
      }
    }
  });

  refs.stage.addEventListener('dblclick', (event) => {
    if (!viewer.book || event.target.closest('.home, button')) return;
    const rect = refs.stage.getBoundingClientRect();
    const x = (event.clientX - rect.left) / Math.max(1, rect.width);
    if (x > 0.24 && x < 0.76) {
      event.preventDefault();
      viewer.toggleZoom();
    }
  });

  refs.stage.addEventListener('wheel', (event) => {
    if (!viewer.book) return;

    if (isLoupeActive() && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      loupeZoom = Math.max(1.4, Math.min(4.5, loupeZoom + (event.deltaY < 0 ? 0.25 : -0.25)));
      renderLoupe(loupeX, loupeY);
      return;
    }

    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      if (event.deltaY < 0) viewer.zoomIn();
      else viewer.zoomOut();
      return;
    }

    if (viewer.strip) return;
    if (Math.abs(event.deltaY) < 6) return;

    const stage = refs.stage;
    const overflowsY = stage.scrollHeight > stage.clientHeight + 4;
    const now = performance.now();

    if (!overflowsY) {
      event.preventDefault();
      if (now - lastWheel < 260) return;
      lastWheel = now;
      if (event.deltaY > 0) viewer.next();
      else viewer.prev();
      return;
    }

    // Genişliğe sığdır / yakınlaştırılmış modda akıllı kenar geçişi:
    const dir = event.deltaY > 0 ? 1 : -1;
    const atBottom = stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 4;
    const atTop = stage.scrollTop <= 4;

    if ((dir > 0 && atBottom) || (dir < 0 && atTop)) {
      if (edgeDir === dir && now - edgeAt >= 260 && now - lastWheel >= 360) {
        event.preventDefault();
        lastWheel = now;
        edgeAt = 0;
        edgeDir = 0;
        if (dir > 0) viewer.next();
        else viewer.prev();
      } else if (edgeDir !== dir || edgeAt === 0) {
        edgeDir = dir;
        edgeAt = now;
      }
    } else {
      edgeAt = 0;
      edgeDir = 0;
    }
  }, { passive: false });

  refs.stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !viewer.book) return;
    if (event.target.closest('.home, button')) return;
    const stage = refs.stage;
    const scrollable = stage.scrollHeight > stage.clientHeight + 2 || stage.scrollWidth > stage.clientWidth + 2;
    if (!scrollable) return;
    drag = {
      x: event.clientX,
      y: event.clientY,
      left: stage.scrollLeft,
      top: stage.scrollTop,
      moved: false,
      pointerId: event.pointerId
    };
    try { stage.setPointerCapture(event.pointerId); } catch (_) { /* yoksay */ }
    stage.classList.add('dragging');
  });

  refs.stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
    refs.stage.scrollLeft = drag.left - dx;
    refs.stage.scrollTop = drag.top - dy;
  });

  function endDrag(event) {
    if (!drag) return;
    suppressClick = drag.moved;
    const pointerId = drag.pointerId;
    drag = null;
    refs.stage.classList.remove('dragging');
    try {
      if (refs.stage.hasPointerCapture(pointerId)) refs.stage.releasePointerCapture(pointerId);
    } catch (_) { /* yoksay */ }
    if (event && event.type === 'pointercancel') suppressClick = false;
  }

  refs.stage.addEventListener('pointerup', endDrag);
  refs.stage.addEventListener('pointercancel', endDrag);

  /* ---------- sürükle bırak ---------- */

  const dropOverlay = document.querySelector('#drop');
  let dragDepth = 0;

  function hasFiles(event) {
    const types = event.dataTransfer && event.dataTransfer.types;
    return !!types && Array.from(types).indexOf('Files') !== -1;
  }

  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    dropOverlay.classList.add('show');
  });

  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropOverlay.classList.remove('show');
  });

  window.addEventListener('dragend', () => {
    dragDepth = 0;
    dropOverlay.classList.remove('show');
  });

  window.addEventListener('drop', async (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.remove('show');
    const files = await App.filesFromDrop(event.dataTransfer);
    await App.handleFiles(files);
  });

  /* ---------- klavye ---------- */

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;

    if ((event.ctrlKey || event.metaKey) && (event.key === 'k' || event.key === 'K')) {
      event.preventDefault();
      if (window.KareCloud && typeof window.KareCloud.openCmdK === 'function') {
        window.KareCloud.openCmdK();
      }
      return;
    }

    if (event.key === 'Escape') {
      const cmdkOverlay = document.querySelector('#cmdkOverlay');
      if (cmdkOverlay && !cmdkOverlay.hidden) {
        if (window.KareCloud && typeof window.KareCloud.closeCmdK === 'function') window.KareCloud.closeCmdK();
        else App.closeOverlay(cmdkOverlay);
        return;
      }
      const cloudModal = document.querySelector('#cloudModal');
      if (cloudModal && !cloudModal.hidden) { App.closeOverlay(cloudModal); return; }
      if (!refs.helpOverlay.hidden) { closeHelp(); return; }
      if (refs.settingsPanel.classList.contains('open')) { closeSettings(); return; }
      if (!refs.pageJumpInput.hidden) { closePageJump(false); return; }
      if (App.state.loupePinned || loupeHold) {
        App.state.loupePinned = false;
        loupeHold = false;
        refs.quickLoupe.classList.remove('on');
        hideLoupe();
        return;
      }
      if (App.state.fullscreen) {
        App.postHost({ type: 'window-fullscreen-exit' });
        return;
      }
      App.hideToast();
      return;
    }

    if (!refs.helpOverlay.hidden) return;

    const target = event.target;
    const typing = target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable
    );
    if (typing) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const key = event.key;
    const hasBook = !!viewer.book;

    switch (key) {
      case 'ArrowRight':
        if (!hasBook) return;
        event.preventDefault();
        if (viewer.rtl) viewer.prev(); else viewer.next();
        break;
      case 'ArrowLeft':
        if (!hasBook) return;
        event.preventDefault();
        if (viewer.rtl) viewer.next(); else viewer.prev();
        break;
      case 'ArrowDown':
      case 'PageDown':
      case ' ':
        if (!hasBook) return;
        event.preventDefault();
        if (event.shiftKey) viewer.prev(); else viewer.next();
        break;
      case 'ArrowUp':
      case 'PageUp':
        if (!hasBook) return;
        event.preventDefault();
        viewer.prev();
        break;
      case 'Home':
        if (!hasBook) return;
        event.preventDefault();
        viewer.goTo(0);
        break;
      case 'End':
        if (!hasBook) return;
        event.preventDefault();
        viewer.goTo(viewer.lastStart());
        break;
      case '[':
        if (!hasBook) return;
        event.preventDefault();
        App.openPrevIssue();
        break;
      case ']':
        if (!hasBook) return;
        event.preventDefault();
        App.openNextIssue();
        break;
      case 'g':
      case 'G':
        if (!hasBook) return;
        event.preventDefault();
        openPageJump();
        break;
      case 's':
      case 'S':
        if (!hasBook) return;
        event.preventDefault();
        App.setOption('strip', !viewer.strip);
        break;
      case 'c':
      case 'C':
        if (!hasBook) return;
        event.preventDefault();
        App.setOption('trim', !viewer.trim);
        toast(viewer.trim ? 'Beyaz kenar kırpma açıldı' : 'Beyaz kenar kırpma kapatıldı', { duration: 1800 });
        break;
      case 'p':
      case 'P':
        if (!hasBook || !viewer.spread || viewer.strip) return;
        event.preventDefault();
        App.setOption('cover', !viewer.cover);
        toast(viewer.cover ? 'Çift sayfa: ilk sayfa tek (kapak)' : 'Çift sayfa eşleşmesi kaydırıldı', { duration: 2000 });
        break;
      case 'z':
      case 'Z':
        if (!hasBook) return;
        event.preventDefault();
        toggleLoupePin();
        break;
      case 'h':
      case 'H':
        event.preventDefault();
        App.togglePinChrome();
        break;
      case 'd':
      case 'D':
        if (!hasBook) return;
        event.preventDefault();
        viewer.next();
        break;
      case 'a':
      case 'A':
        if (!hasBook) return;
        event.preventDefault();
        viewer.prev();
        break;
      case 't':
      case 'T':
        if (!hasBook) return;
        event.preventDefault();
        App.toggleSidebar();
        break;
      case 'Backspace':
        if (!hasBook) return;
        event.preventDefault();
        App.goHome();
        break;
      case 'f':
      case 'F':
      case 'F11':
        event.preventDefault();
        toggleFullscreen();
        break;
      case 'o':
      case 'O':
        event.preventDefault();
        pickFiles();
        break;
      case '?':
        event.preventDefault();
        openHelp();
        break;
      case '+':
      case '=':
        if (!hasBook) return;
        event.preventDefault();
        viewer.zoomIn();
        break;
      case '-':
      case '_':
        if (!hasBook) return;
        event.preventDefault();
        viewer.zoomOut();
        break;
      case '0':
        if (!hasBook) return;
        event.preventDefault();
        viewer.resetZoom();
        break;
      default:
        break;
    }
  });

  window.addEventListener('beforeunload', () => viewer.savePosition());

  window.KareApp.uiReady = true;
})();
