/* ============================================================
   QRLite — 의존성 없는 순수 JS QR 생성기
   · byte 모드(UTF-8), 오류정정 레벨 M, 버전 1~10
   · 외부 CDN/라이브러리 없이 오프라인에서도 동작
   ============================================================ */
var QR = (function () {
  'use strict';

  /* 버전별 [블록당 EC 코드워드, 그룹1 블록수, 그룹1 데이터, 그룹2 블록수, 그룹2 데이터] */
  var EC_M = {
    1:  [10, 1, 16, 0, 0],
    2:  [16, 1, 28, 0, 0],
    3:  [26, 1, 44, 0, 0],
    4:  [18, 2, 32, 0, 0],
    5:  [24, 2, 43, 0, 0],
    6:  [16, 4, 27, 0, 0],
    7:  [18, 4, 31, 0, 0],
    8:  [22, 2, 38, 2, 39],
    9:  [22, 3, 36, 2, 37],
    10: [26, 4, 43, 1, 44]
  };
  var ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50]
  };

  /* ---- GF(256) ---- */
  var EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  (function () {
    var x = 1, i;
    for (i = 0; i < 255; i++) {
      EXP[i] = x; LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  function gmul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]]; }

  /* ---- 인코딩 유틸 ---- */
  function utf8Bytes(str) {
    var out = [], i, c, c2, cp;
    for (i = 0; i < str.length; i++) {
      c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        c2 = str.charCodeAt(i + 1);
        cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        i++;
      } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return out;
  }

  function dataCodewords(ver) {
    var e = EC_M[ver];
    return e[1] * e[2] + e[3] * e[4];
  }

  function putBits(bits, value, len) {
    for (var i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  }

  function packBits(bits) {
    var out = [], i, j, b;
    for (i = 0; i < bits.length; i += 8) {
      b = 0;
      for (j = 0; j < 8; j++) b = (b << 1) | (bits[i + j] || 0);
      out.push(b);
    }
    return out;
  }

  function pickVersion(byteLen) {
    for (var v = 1; v <= 10; v++) {
      var cntBits = v <= 9 ? 8 : 16;
      if (4 + cntBits + byteLen * 8 <= dataCodewords(v) * 8) return v;
    }
    return 0;
  }

  function makeCodewords(bytes, ver) {
    var cap = dataCodewords(ver), bits = [], i;
    putBits(bits, 4, 4);                                  // byte 모드
    putBits(bits, bytes.length, ver <= 9 ? 8 : 16);
    for (i = 0; i < bytes.length; i++) putBits(bits, bytes[i], 8);
    var capBits = cap * 8;
    var term = Math.min(4, capBits - bits.length);
    for (i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    var cw = packBits(bits);
    var pad = [0xec, 0x11], k = 0;
    while (cw.length < cap) { cw.push(pad[k % 2]); k++; }
    return cw;
  }

  function genPoly(n) {
    var g = [1], i, j, ng;
    for (i = 0; i < n; i++) {
      ng = new Array(g.length + 1);
      for (j = 0; j < ng.length; j++) ng[j] = 0;
      for (j = 0; j < g.length; j++) {
        ng[j] ^= gmul(g[j], EXP[i]);
        ng[j + 1] ^= g[j];
      }
      g = ng;
    }
    return g.reverse(); /* 최고차항이 g[0] 이 되도록 뒤집기 */
  }

  function rsEncode(data, ecLen) {
    var g = genPoly(ecLen);
    var res = data.slice(0);
    for (var i = 0; i < ecLen; i++) res.push(0);
    for (var i2 = 0; i2 < data.length; i2++) {
      var factor = res[i2];
      if (factor === 0) continue;
      for (var j = 0; j < g.length; j++) res[i2 + j] ^= gmul(g[j], factor);
    }
    return res.slice(data.length);
  }

  function interleave(cw, ver) {
    var e = EC_M[ver], ecLen = e[0], idx = 0, blocks = [], i, b;
    for (b = 0; b < e[1]; b++) { blocks.push(cw.slice(idx, idx + e[2])); idx += e[2]; }
    for (b = 0; b < e[3]; b++) { blocks.push(cw.slice(idx, idx + e[4])); idx += e[4]; }
    var ecs = [];
    for (i = 0; i < blocks.length; i++) ecs.push(rsEncode(blocks[i], ecLen));
    var maxLen = 0;
    for (i = 0; i < blocks.length; i++) maxLen = Math.max(maxLen, blocks[i].length);
    var out = [];
    for (i = 0; i < maxLen; i++) for (b = 0; b < blocks.length; b++) if (i < blocks[b].length) out.push(blocks[b][i]);
    for (i = 0; i < ecLen; i++) for (b = 0; b < blocks.length; b++) out.push(ecs[b][i]);
    return out;
  }

  /* ---- 행렬 ---- */
  function blank(n) {
    var a = [], i;
    for (i = 0; i < n; i++) a.push(new Array(n).fill(0));
    return a;
  }
  function falses(n) {
    var a = [], i;
    for (i = 0; i < n; i++) a.push(new Array(n).fill(false));
    return a;
  }

  function buildBase(ver) {
    var size = 17 + 4 * ver;
    var m = blank(size), res = falses(size);
    function fn(r, c, v) { m[r][c] = v; res[r][c] = true; }

    function finder(r0, c0) {
      for (var r = -1; r <= 7; r++) for (var c = -1; c <= 7; c++) {
        var rr = r0 + r, cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        var inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        var dark = inside && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        fn(rr, cc, dark ? 1 : 0);
      }
    }
    finder(0, 0); finder(0, size - 7); finder(size - 7, 0);

    var i, j;
    for (i = 8; i < size - 8; i++) { fn(6, i, i % 2 === 0 ? 1 : 0); fn(i, 6, i % 2 === 0 ? 1 : 0); }

    var pos = ALIGN[ver];
    for (i = 0; i < pos.length; i++) for (j = 0; j < pos.length; j++) {
      var pr = pos[i], pc = pos[j];
      if ((pr === 6 && pc === 6) || (pr === 6 && pc === size - 7) || (pr === size - 7 && pc === 6)) continue;
      for (var dr = -2; dr <= 2; dr++) for (var dc = -2; dc <= 2; dc++) {
        var dark2 = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
        fn(pr + dr, pc + dc, dark2 ? 1 : 0);
      }
    }

    fn(size - 8, 8, 1); /* dark module */

    /* 형식정보 영역 예약 */
    for (i = 0; i < 9; i++) {
      if (!res[8][i]) { m[8][i] = 0; res[8][i] = true; }
      if (!res[i][8]) { m[i][8] = 0; res[i][8] = true; }
    }
    for (i = 0; i < 8; i++) {
      if (!res[8][size - 1 - i]) { m[8][size - 1 - i] = 0; res[8][size - 1 - i] = true; }
      if (!res[size - 1 - i][8]) { m[size - 1 - i][8] = 0; res[size - 1 - i][8] = true; }
    }
    /* 버전정보 영역 예약 (v7+) */
    if (ver >= 7) {
      for (i = 0; i < 6; i++) for (j = 0; j < 3; j++) {
        fn(i, size - 11 + j, 0);
        fn(size - 11 + j, i, 0);
      }
    }
    return { size: size, m: m, res: res };
  }

  function maskFn(pattern, r, c) {
    switch (pattern) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return (((r * c) % 3) + ((r + c) % 2)) % 2 === 0;
    }
  }

  function placeData(base, cw, pattern) {
    var size = base.size, m = base.m, res = base.res;
    var bits = [], i, b;
    for (i = 0; i < cw.length; i++) for (b = 7; b >= 0; b--) bits.push((cw[i] >> b) & 1);
    var idx = 0, inc = -1, row = size - 1;
    for (var col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      while (true) {
        for (var c = 0; c < 2; c++) {
          var cc = col - c;
          if (!res[row][cc]) {
            var bit = idx < bits.length ? bits[idx] : 0;
            if (maskFn(pattern, row, cc)) bit ^= 1;
            m[row][cc] = bit ? 1 : 0;
            idx++;
          }
        }
        row += inc;
        if (row < 0 || row >= size) { row -= inc; inc = -inc; break; }
      }
    }
    return idx;
  }

  function bchFormat(data) {
    var d = data << 10;
    var g = 0x537;
    for (var i = 4; i >= 0; i--) if ((d >> (i + 10)) & 1) d ^= g << i;
    return ((data << 10) | d) ^ 0x5412;
  }

  function bchVersion(ver) {
    var d = ver << 12, g = 0x1f25;
    for (var i = 5; i >= 0; i--) if ((d >> (i + 12)) & 1) d ^= g << i;
    return (ver << 12) | d;
  }

  function placeFormat(m, size, pattern) {
    var bits = bchFormat((0 << 3) | pattern); /* EC level M = 00 */
    for (var i = 0; i < 15; i++) {
      var bit = (bits >> i) & 1;
      if (i < 6) m[i][8] = bit;
      else if (i < 8) m[i + 1][8] = bit;
      else m[size - 15 + i][8] = bit;

      if (i < 8) m[8][size - 1 - i] = bit;
      else if (i < 9) m[8][15 - i] = bit;
      else m[8][15 - i - 1] = bit;
    }
    m[size - 8][8] = 1;
  }

  function placeVersion(m, size, ver) {
    var bits = bchVersion(ver);
    for (var i = 0; i < 18; i++) {
      var bit = (bits >> i) & 1;
      m[Math.floor(i / 3)][(i % 3) + size - 11] = bit;
      m[(i % 3) + size - 11][Math.floor(i / 3)] = bit;
    }
  }

  function penalty(m, size) {
    var score = 0, r, c, run, i;
    for (r = 0; r < size; r++) {
      run = 1;
      for (c = 1; c < size; c++) {
        if (m[r][c] === m[r][c - 1]) { run++; if (run === 5) score += 3; else if (run > 5) score += 1; }
        else run = 1;
      }
      run = 1;
      for (c = 1; c < size; c++) {
        if (m[c][r] === m[c - 1][r]) { run++; if (run === 5) score += 3; else if (run > 5) score += 1; }
        else run = 1;
      }
    }
    for (r = 0; r < size - 1; r++) for (c = 0; c < size - 1; c++) {
      var v = m[r][c];
      if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) score += 3;
    }
    var pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    var pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    function matchLine(get, len) {
      var s = 0;
      for (var a = 0; a + 11 <= len; a++) {
        var ok1 = true, ok2 = true;
        for (var k = 0; k < 11; k++) {
          var val = get(a + k);
          if (val !== pat1[k]) ok1 = false;
          if (val !== pat2[k]) ok2 = false;
        }
        if (ok1) s += 40;
        if (ok2) s += 40;
      }
      return s;
    }
    for (r = 0; r < size; r++) {
      score += matchLine(function (k) { return m[r][k]; }, size);
      score += matchLine(function (k) { return m[k][r]; }, size);
    }
    var dark = 0;
    for (r = 0; r < size; r++) for (c = 0; c < size; c++) dark += m[r][c];
    var pct = dark * 100 / (size * size);
    score += 10 * Math.floor(Math.abs(pct - 50) / 5);
    return score;
  }

  /* ---- 공개 API ---- */
  function encode(text) {
    var bytes = utf8Bytes(String(text));
    var ver = pickVersion(bytes.length);
    if (!ver) throw new Error('QR: 내용이 너무 깁니다 (버전 10/M 최대 약 213바이트)');
    var cw = interleave(makeCodewords(bytes, ver), ver);
    var best = null;
    for (var p = 0; p < 8; p++) {
      var base = buildBase(ver);
      placeData(base, cw, p);
      placeFormat(base.m, base.size, p);
      if (ver >= 7) placeVersion(base.m, base.size, ver);
      var score = penalty(base.m, base.size);
      if (!best || score < best.score) best = { score: score, m: base.m, size: base.size, pattern: p };
    }
    return { version: ver, size: best.size, modules: best.m, mask: best.pattern };
  }

  function toPath(modules, size) {
    var d = '', r, c;
    for (r = 0; r < size; r++) {
      c = 0;
      while (c < size) {
        if (modules[r][c]) {
          var start = c;
          while (c < size && modules[r][c]) c++;
          d += 'M' + start + ' ' + r + 'h' + (c - start) + 'v1H' + start + 'z';
        } else c++;
      }
    }
    return d;
  }

  function svg(text, opts) {
    opts = opts || {};
    var q = encode(text);
    var quiet = opts.quiet === undefined ? 3 : opts.quiet;
    var total = q.size + quiet * 2;
    var px = opts.px || 220;
    var fg = opts.fg || '#2c2521';
    var bg = opts.bg || '#ffffff';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + px + '" height="' + px + '" viewBox="0 0 ' + total + ' ' + total +
      '" shape-rendering="crispEdges" role="img" aria-label="QR 코드">' +
      '<rect width="' + total + '" height="' + total + '" fill="' + bg + '"/>' +
      '<g transform="translate(' + quiet + ',' + quiet + ')" fill="' + fg + '">' +
      '<path d="' + toPath(q.modules, q.size) + '"/></g></svg>';
  }

  return { encode: encode, svg: svg, toPath: toPath, version: function (t) { return encode(t).version; },
    _internal: { makeCodewords: makeCodewords, interleave: interleave, utf8Bytes: utf8Bytes, pickVersion: pickVersion } };
})();
