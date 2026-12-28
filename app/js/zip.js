/* Kare — ZIP/CBZ ve CBR/RAR okuma katmanı. */
(function () {
  'use strict';

  const ARCHIVE_ORIGIN = 'https://kare.archive';
  const IMAGE_RE = /\.(jpe?g|jpe|jfif|png|gif|webp|avif|bmp|jxl)$/i;
  const ZIP_RE = /\.(cbz|zip)$/i;
  const RAR_RE = /\.(cbr|rar)$/i;
  const PDF_RE = /\.pdf$/i;
  const EPUB_RE = /\.epub$/i;
  const UNSUPPORTED_ARCHIVE_RE = /\.(cb7|7z)$/i;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

  const MIME = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', jfif: 'image/jpeg',
    png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
    bmp: 'image/bmp', jxl: 'image/jxl'
  };

  function mimeFor(name) {
    const ext = String(name).split('.').pop().toLowerCase();
    return MIME[ext] || 'application/octet-stream';
  }

  function pathOf(file) {
    return file._path || file.webkitRelativePath || file.name;
  }

  function commonRoot(files) {
    if (!files.length) return '';
    const first = pathOf(files[0]);
    if (first.indexOf('/') === -1) return '';
    const root = first.split('/')[0];
    return files.every(function (f) { return pathOf(f).indexOf(root + '/') === 0; }) ? root : '';
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Arşiv açma desteği bulunamadı. Lütfen Kare’yi yeniden başlatın.');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  class ZipArchive {
    constructor(buffer, entries) {
      this.buffer = buffer;
      this.entries = entries;
      this._view = new DataView(buffer);
    }

    async read(entry) {
      if (entry.flags & 1) throw new Error('Şifreli arşivler desteklenmiyor.');
      const dv = this._view;
      const off = entry.offset;
      if (off < 0 || off + 30 > this.buffer.byteLength) throw new Error('Sayfa okunamadı (bozuk arşiv).');
      if (dv.getUint32(off, true) !== 0x04034b50) throw new Error('Sayfa okunamadı (bozuk arşiv).');
      const nameLen = dv.getUint16(off + 26, true);
      const extraLen = dv.getUint16(off + 28, true);
      const start = off + 30 + nameLen + extraLen;
      if (start + entry.csize > this.buffer.byteLength) throw new Error('Sayfa okunamadı (bozuk arşiv).');
      const raw = new Uint8Array(this.buffer, start, entry.csize);
      let out = raw;
      if (entry.method === 8) out = await inflateRaw(raw);
      else if (entry.method !== 0) throw new Error('Desteklenmeyen sıkıştırma yöntemi.');
      return new Blob([out], { type: mimeFor(entry.name) });
    }
  }

  function parseZip(buffer) {
    const bytes = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    if (bytes.length < 22) throw new Error('Dosya bir ZIP arşivi değil ya da bozuk.');

    let eocd = -1;
    const min = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= min; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) throw new Error('ZIP dizini bulunamadı. Dosya bozuk olabilir.');

    let count = dv.getUint16(eocd + 10, true);
    let cdSize = dv.getUint32(eocd + 12, true);
    let cdOffset = dv.getUint32(eocd + 16, true);

    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const loc = eocd - 20;
      if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
        const z = Number(dv.getBigUint64(loc + 8, true));
        if (z >= 0 && z + 56 <= bytes.length && dv.getUint32(z, true) === 0x06064b50) {
          count = Number(dv.getBigUint64(z + 32, true));
          cdSize = Number(dv.getBigUint64(z + 40, true));
          cdOffset = Number(dv.getBigUint64(z + 48, true));
        }
      }
    }

    if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new Error('Bu arşiv biçimi desteklenmiyor.');
    }

    const utf8 = new TextDecoder('utf-8');
    const utf8fatal = new TextDecoder('utf-8', { fatal: true });
    const cp1252 = new TextDecoder('windows-1252');
    const entries = [];
    let p = cdOffset;

    for (let i = 0; i < count; i++) {
      if (p + 46 > bytes.length) break;
      if (dv.getUint32(p, true) !== 0x02014b50) break;

      const flags = dv.getUint16(p + 8, true);
      const method = dv.getUint16(p + 10, true);
      let csize = dv.getUint32(p + 20, true);
      let usize = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      let offset = dv.getUint32(p + 42, true);

      const nameBytes = bytes.subarray(p + 46, p + 46 + nameLen);
      let name;
      if (flags & 0x800) {
        name = utf8.decode(nameBytes);
      } else {
        try { name = utf8fatal.decode(nameBytes); }
        catch (_) { name = cp1252.decode(nameBytes); }
      }

      if (usize === 0xffffffff || csize === 0xffffffff || offset === 0xffffffff) {
        let e = p + 46 + nameLen;
        const eEnd = e + extraLen;
        while (e + 4 <= eEnd) {
          const id = dv.getUint16(e, true);
          const size = dv.getUint16(e + 2, true);
          if (id === 0x0001) {
            let q = e + 4;
            if (usize === 0xffffffff && q + 8 <= eEnd) { usize = Number(dv.getBigUint64(q, true)); q += 8; }
            if (csize === 0xffffffff && q + 8 <= eEnd) { csize = Number(dv.getBigUint64(q, true)); q += 8; }
            if (offset === 0xffffffff && q + 8 <= eEnd) { offset = Number(dv.getBigUint64(q, true)); }
          }
          e += 4 + size;
        }
      }

      entries.push({
        name: name.replace(/\\/g, '/'),
        method: method,
        csize: csize,
        usize: usize,
        offset: offset,
        flags: flags
      });
      p += 46 + nameLen + extraLen + commentLen;
    }

    return new ZipArchive(buffer, entries);
  }

  function imageEntries(archive) {
    return archive.entries
      .filter(function (e) {
        const base = e.name.split('/').pop();
        return IMAGE_RE.test(e.name) &&
          e.usize > 0 &&
          e.name.indexOf('__MACOSX/') !== 0 &&
          base.charAt(0) !== '.' &&
          e.name.charAt(e.name.length - 1) !== '/';
      })
      .sort(function (a, b) { return collator.compare(a.name, b.name); });
  }

  function makeZipBook(file, archive, entries, meta) {
    const extra = meta || {};
    const kind = extra.isEpub || EPUB_RE.test(file.name) ? 'epub' : 'zip';
    const id = extra.cloudId
      ? ('cloud:' + extra.cloudId)
      : [kind, file.name, file.size, file.lastModified || 0].join(':');
    return {
      id: id,
      cloudId: extra.cloudId || null,
      libId: extra.libId || null,
      filePath: extra.filePath || null,
      prevFile: extra.prevFile || null,
      nextFile: extra.nextFile || null,
      name: file.name.replace(/\.[^.]+$/, '') || file.name,
      pageCount: entries.length,
      kind: kind,
      getBlob: function (index) { return archive.read(entries[index]); }
    };
  }

  function isLikelyImageEpub(archive, imgEntries) {
    if (!imgEntries || !imgEntries.length) return false;
    if (imgEntries.length >= 4) return true;
    const textDocs = (archive.entries || []).filter(function (e) {
      return /\.(x?html?|htm)$/i.test(e.name) && e.usize > 2500;
    });
    if (imgEntries.length <= 2 && textDocs.length >= 2) return false;
    return imgEntries.length >= 1;
  }

  async function detectArchiveKind(file) {
    try {
      const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
      if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b &&
          (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07)) {
        return EPUB_RE.test(file.name) ? 'epub' : 'zip';
      }
      if (head.length >= 6 &&
          head[0] === 0x52 && head[1] === 0x61 && head[2] === 0x72 &&
          head[3] === 0x21 && head[4] === 0x1a && head[5] === 0x07) {
        return 'rar';
      }
      for (let i = 0; i <= head.length - 5; i++) {
        if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 &&
            head[i + 3] === 0x46 && head[i + 4] === 0x2d) {
          return 'pdf';
        }
      }
    } catch (_) { /* uzantıya dön */ }
    if (PDF_RE.test(file.name)) return 'pdf';
    if (EPUB_RE.test(file.name)) return 'epub';
    if (RAR_RE.test(file.name)) return 'rar';
    if (ZIP_RE.test(file.name)) return 'zip';
    return null;
  }

  function makeHostBook(meta) {
    const pages = (meta.pages || []).slice().sort(function (a, b) {
      return collator.compare(a.name || '', b.name || '');
    });
    const rawName = meta.name || 'Arşiv';
    const kind = meta.kind || 'rar';
    const id = meta.cloudId
      ? ('cloud:' + meta.cloudId)
      : [kind, rawName, meta.size || 0, meta.lastModified || 0].join(':');
    const sessionId = encodeURIComponent(meta.sessionId);
    const baseRoute = kind === 'pdf' ? '/__pdf/page/' : '/__cbr/page/';
    return {
      id: id,
      cloudId: meta.cloudId || null,
      libId: meta.libId || null,
      filePath: meta.filePath || null,
      prevFile: meta.prevFile || null,
      nextFile: meta.nextFile || null,
      name: rawName.replace(/\.[^.]+$/, '') || rawName,
      pageCount: pages.length,
      kind: kind,
      getBlob: function (index) {
        const entry = pages[index];
        if (!entry) return Promise.reject(new Error('Sayfa bulunamadı.'));
        return fetch(ARCHIVE_ORIGIN + baseRoute + sessionId + '/' + entry.index).then(function (res) {
          if (!res.ok) throw new Error('Sayfa okunamadı.');
          return res.blob();
        });
      }
    };
  }

  function makeImageBook(files) {
    const sorted = files.slice().sort(function (a, b) { return collator.compare(pathOf(a), pathOf(b)); });
    const root = commonRoot(sorted);
    let name;
    if (root) name = root;
    else if (sorted.length === 1) name = pathOf(sorted[0]).replace(/\.[^.]+$/, '');
    else name = sorted.length + ' görsel';
    const total = sorted.reduce(function (sum, f) { return sum + (f.size || 0); }, 0);
    return {
      id: ['img', name, sorted.length, total].join(':'),
      name: name,
      pageCount: sorted.length,
      kind: 'images',
      getBlob: function (index) { return Promise.resolve(sorted[index]); }
    };
  }

  window.KareIO = {
    ARCHIVE_ORIGIN: ARCHIVE_ORIGIN,
    IMAGE_RE: IMAGE_RE,
    ZIP_RE: ZIP_RE,
    RAR_RE: RAR_RE,
    PDF_RE: PDF_RE,
    EPUB_RE: EPUB_RE,
    UNSUPPORTED_ARCHIVE_RE: UNSUPPORTED_ARCHIVE_RE,
    collator: collator,
    isImageName: function (n) { return IMAGE_RE.test(n); },
    isZipName: function (n) { return ZIP_RE.test(n); },
    isRarName: function (n) { return RAR_RE.test(n); },
    isPdfName: function (n) { return PDF_RE.test(n); },
    isEpubName: function (n) { return EPUB_RE.test(n); },
    isArchiveName: function (n) { return ZIP_RE.test(n) || RAR_RE.test(n) || PDF_RE.test(n) || EPUB_RE.test(n); },
    isUnsupportedArchiveName: function (n) { return UNSUPPORTED_ARCHIVE_RE.test(n); },
    isLikelyImageEpub: isLikelyImageEpub,
    detectArchiveKind: detectArchiveKind,
    pathOf: pathOf,
    parseZip: parseZip,
    imageEntries: imageEntries,
    makeZipBook: makeZipBook,
    makeHostBook: makeHostBook,
    makeImageBook: makeImageBook,
    mimeFor: mimeFor
  };
})();
