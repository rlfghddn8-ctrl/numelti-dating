/* ============================================================
   Photo — 본인 사진 3장 (리사이즈 · Supabase Storage 업로드)
   · 브라우저에서 긴 변 1080px JPEG 로 줄여 올린다.
   · 버킷/권한이 아직 없으면(업로드 실패) DataURL 로 되돌려 접수를 막지 않는다.
   ============================================================ */
var Photo = (function () {
  'use strict';

  var SLOTS = [
    { key: 'full', label: '얼굴 나온 전신 사진', short: '전신 사진' },
    { key: 'face', label: '얼굴 전면 셀카', short: '얼굴 셀카' },
    { key: 'express', label: '본인 표현 사진', short: '표현 사진' }
  ];
  var MAX_PX = 1080;
  var QUALITY = 0.82;
  var BUCKET = 'applicant-photos';

  function slotOf(key) {
    for (var i = 0; i < SLOTS.length; i++) if (SLOTS[i].key === key) return SLOTS[i];
    return null;
  }
  function keys() { return SLOTS.map(function (s) { return s.key; }); }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file) { reject(new Error('사진 파일을 찾지 못했어요')); return; }
      if (typeof FileReader === 'undefined') { reject(new Error('이 브라우저에서는 사진을 읽을 수 없어요')); return; }
      try {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result || '')); };
        fr.onerror = function () { reject(new Error('사진을 읽지 못했어요. 다른 사진으로 다시 시도해 주세요')); };
        fr.readAsDataURL(file);
      } catch (e) {
        reject(new Error('사진을 읽지 못했어요. 다른 사진으로 다시 시도해 주세요'));
      }
    });
  }

  /* 긴 변 MAX_PX 로 줄이고 JPEG 로 다시 저장 (캔버스가 없으면 원본 그대로) */
  function shrink(dataUrl) {
    return new Promise(function (resolve) {
      try {
        if (typeof Image === 'undefined' || typeof document === 'undefined' || !document.createElement) {
          resolve(dataUrl); return;
        }
        var img = new Image();
        img.onload = function () {
          try {
            var w = img.width || img.naturalWidth;
            var h = img.height || img.naturalHeight;
            if (!w || !h) { resolve(dataUrl); return; }
            var scale = Math.min(1, MAX_PX / Math.max(w, h));
            var canvas = document.createElement('canvas');
            if (!canvas || !canvas.getContext || !canvas.toDataURL) { resolve(dataUrl); return; }
            canvas.width = Math.round(w * scale);
            canvas.height = Math.round(h * scale);
            var ctx = canvas.getContext('2d');
            if (!ctx || !ctx.drawImage) { resolve(dataUrl); return; }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            var out = canvas.toDataURL('image/jpeg', QUALITY);
            resolve(out || dataUrl);
          } catch (e) { resolve(dataUrl); }
        };
        img.onerror = function () { resolve(dataUrl); };
        img.src = dataUrl;
      } catch (e) { resolve(dataUrl); }
    });
  }

  function mimeOf(dataUrl) {
    var m = String(dataUrl || '').match(/^data:([^;,]+)/);
    return m ? m[1].toLowerCase() : 'image/jpeg';
  }
  function extOf(mime) {
    if (mime.indexOf('png') >= 0) return 'png';
    if (mime.indexOf('webp') >= 0) return 'webp';
    if (mime.indexOf('gif') >= 0) return 'gif';
    return 'jpg';
  }
  function rand(n) {
    var a = 'abcdefghijklmnopqrstuvwxyz0123456789', out = '', i;
    for (i = 0; i < n; i++) out += a.charAt(Math.floor(Math.random() * a.length));
    return out;
  }
  function pathFor(dataUrl) {
    return 'applications/' + new Date().getFullYear() + '/' +
      new Date().getTime().toString(36) + '-' + rand(6) + '.' + extOf(mimeOf(dataUrl));
  }

  /* Storage 업로드 → { url, fallback } (실패하면 DataURL 로 폴백) */
  async function upload(dataUrl) {
    if (!dataUrl) return { url: '', fallback: false };
    var path = pathFor(dataUrl);
    try {
      if (typeof API === 'undefined' || !API.uploadPhoto) throw new Error('storage-unavailable');
      var url = await API.uploadPhoto(path, dataUrl);
      return { url: url, path: BUCKET + '/' + path, fallback: false };
    } catch (e) {
      return { url: dataUrl, fallback: true, error: (e && e.message) || '' };
    }
  }

  /* 파일 → { slot, url, thumb, fallback } */
  async function pick(slotKey, file) {
    var raw = await readFile(file);
    var small = await shrink(raw);
    var up = await upload(small);
    return { slot: slotKey, url: up.url, thumb: small, fallback: !!up.fallback, path: up.path || '' };
  }

  return {
    SLOTS: SLOTS, BUCKET: BUCKET, MAX_PX: MAX_PX,
    slotOf: slotOf, keys: keys,
    readFile: readFile, shrink: shrink, upload: upload, pick: pick,
    pathFor: pathFor, mimeOf: mimeOf
  };
})();
