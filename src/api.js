/* ============================================================
   API — Supabase(Fetch REST · RPC · Auth) 직접 호출
   외부 SDK·CDN 없이 단일 index.html 로 동작한다.
   ============================================================ */
var API = (function () {
  'use strict';

  var CONFIG = {
    URL: 'https://yihssqunojdvnufhsolw.supabase.co',
    KEY: 'sb_publishable_YDDsAWvWW3aARGqqwX9Hew_7LuEDzUo'
  };

  var SESSION_KEY = 'numelti_admin_v1';
  var session = null;
  var sessionLoaded = false;

  /* ---------- 오류 ---------- */
  function apiError(message, status, data) {
    var e = new Error(message || '요청을 처리하지 못했어요.');
    e.status = status || 0;
    e.data = data || null;
    return e;
  }
  function pickMessage(data, status) {
    if (data) {
      /* 아직 supabase-setup.sql 을 실행하지 않은 상태 */
      if (data.code === 'PGRST205' || data.code === 'PGRST202' || data.code === '42P01' || data.code === '42883') {
        return '데이터베이스 설정이 아직 안 됐어요. Supabase SQL Editor 에서 supabase-setup.sql 을 실행해 주세요.';
      }
      if (data.msg) {
        if (data.msg === 'Invalid login credentials') return '이메일 또는 비밀번호가 맞지 않아요.';
        return data.error_description || data.msg;
      }
      if (data.message) {
        if (/duplicate key/i.test(data.message)) return '이미 접수된 내용이 있어요.';
        return data.message;
      }
      if (data.error_description) return data.error_description;
      if (data.error) return String(data.error);
    }
    if (status === 401) {
      if (/invalid.*(login|credentials)/i.test(String((data && data.msg) || ''))) return '이메일 또는 비밀번호가 맞지 않아요.';
      return '로그인이 만료됐어요. 다시 로그인해 주세요.';
    }
    return '요청을 처리하지 못했어요. (오류 ' + status + ')';
  }

  /* ---------- 운영자 세션(sessionStorage) ---------- */
  function store() {
    try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null; } catch (e) { return null; }
  }
  function loadSession() {
    if (sessionLoaded) return session;
    sessionLoaded = true;
    var s = store();
    if (!s) return null;
    try {
      var raw = s.getItem(SESSION_KEY);
      if (raw) session = JSON.parse(raw);
    } catch (e) { session = null; }
    if (session && (!session.access_token || !session.refresh_token)) session = null;
    return session;
  }
  function saveSession(next) {
    session = next;
    sessionLoaded = true;
    var s = store();
    if (!s) return;
    try { s.setItem(SESSION_KEY, JSON.stringify(next)); } catch (e) { /* 용량 초과 등은 무시 */ }
  }
  function clearSession() {
    session = null;
    sessionLoaded = true;
    var s = store();
    if (!s) return;
    try { s.removeItem(SESSION_KEY); } catch (e) { /* 무시 */ }
  }
  function applyAuth(data, fallbackEmail) {
    if (!data || !data.access_token) return null;
    saveSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: Date.now() + (Number(data.expires_in || 3600) * 1000),
      email: (data.user && data.user.email) || fallbackEmail || ''
    });
    return session;
  }
  function currentSession() { return loadSession(); }
  function isSignedIn() { return !!loadSession(); }
  function adminEmail() { var s = loadSession(); return s ? (s.email || '') : ''; }

  async function ensureToken(force) {
    var s = loadSession();
    if (!s) return null;
    var fresh = s.expires_at ? (s.expires_at - 60000 > Date.now()) : false;
    if (!force && fresh) return s.access_token;
    var data;
    try {
      data = await authRequest('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh_token });
    } catch (e) {
      clearSession();
      return null;
    }
    var next = applyAuth(data, s.email);
    return next ? next.access_token : null;
  }

  /* ---------- Auth ---------- */
  async function authRequest(path, body, token) {
    var headers = { apikey: CONFIG.KEY, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    var res, text = '', data = null;
    try {
      res = await fetch(CONFIG.URL + path, { method: 'POST', headers: headers, body: JSON.stringify(body || {}) });
    } catch (e) {
      throw apiError('서버에 닿지 않았어요. 인터넷 연결을 확인해 주세요.', 0);
    }
    try { text = await res.text(); } catch (e) { text = ''; }
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) throw apiError(pickMessage(data, res.status), res.status, data);
    return data;
  }

  async function signIn(email, password) {
    var data = await authRequest('/auth/v1/token?grant_type=password', {
      email: String(email || '').trim(),
      password: String(password || '')
    });
    return applyAuth(data, email);
  }
  async function signOut() {
    var s = loadSession();
    clearSession();
    if (s && s.access_token) {
      try { await authRequest('/auth/v1/logout', {}, s.access_token); } catch (e) { /* 무시 */ }
    }
  }
  function sendRecovery(email) {
    return authRequest('/auth/v1/recover', { email: String(email || '').trim() });
  }

  /* ---------- 공통 요청 ---------- */
  async function request(path, opts) {
    opts = opts || {};
    var attempt = 0;
    while (true) {
      var headers = { apikey: CONFIG.KEY };
      var token = CONFIG.KEY;
      if (opts.auth === 'admin') {
        var t = await ensureToken(attempt > 0);
        if (!t) throw apiError('로그인이 만료됐어요. 다시 로그인해 주세요.', 401);
        token = t;
      }
      headers.Authorization = 'Bearer ' + token;
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      if (opts.prefer) headers.Prefer = opts.prefer;

      var res, text = '', data = null;
      try {
        res = await fetch(CONFIG.URL + path, {
          method: opts.method || 'GET',
          headers: headers,
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
        });
      } catch (e) {
        throw apiError('서버에 닿지 않았어요. 인터넷 연결을 확인해 주세요.', 0);
      }
      try { text = await res.text(); } catch (e) { text = ''; }
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }

      if (!res.ok) {
        if (res.status === 401 && opts.auth === 'admin' && attempt === 0) { attempt++; continue; }
        throw apiError(pickMessage(data, res.status), res.status, data);
      }
      return data;
    }
  }
  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }

  /* ---------- 행 ↔ 화면 모델 ---------- */
  function mapRound(r) {
    return {
      id: r.id, type: r.type, title: r.title, date: r.date, time: r.time,
      endTime: r.end_time, place: r.place, fee: Number(r.fee || 0), note: r.note || '',
      status: r.status, entryLock: r.entry_lock, strictRoster: r.strict_roster !== false,
      joinCode: r.join_code, createdAt: r.created_at,
      minBirthYear: r.min_birth_year == null ? null : Number(r.min_birth_year),
      maxBirthYear: r.max_birth_year == null ? null : Number(r.max_birth_year)
    };
  }
  function photoList(v) {
    if (!v) return [];
    if (Object.prototype.toString.call(v) === '[object Array]') {
      return v.filter(function (u) { return !!u; }).map(function (u) { return String(u); });
    }
    if (typeof v === 'string') {
      try {
        var o = JSON.parse(v);
        return Object.prototype.toString.call(o) === '[object Array]' ? o.filter(function (u) { return !!u; }) : [];
      } catch (e) { return []; }
    }
    return [];
  }
  function mapApp(a) {
    return {
      id: a.id, roundId: a.round_id, type: a.type, name: a.name, gender: a.gender,
      age: a.age, phone: a.phone, region: a.region, job: a.job, intro: a.intro,
      hobbies: a.hobbies, ideal: a.ideal, mbti: a.mbti || '',
      avoidFriends: !!a.avoid_friends, avoidNote: a.avoid_note || '',
      allergies: a.allergies, channel: a.channel,
      consentMedia: !!a.consent_media, consentPrivacy: a.consent_privacy !== false,
      consentRefund: a.consent_refund !== false,
      height: a.height == null || a.height === '' ? null : Number(a.height),
      whyApply: a.why_apply || '',
      photoUrls: photoList(a.photo_urls),
      phoneVerified: !!a.phone_verified,
      paid: !!a.paid, confirmed: !!a.confirmed,
      number: a.number == null ? null : Number(a.number),
      memo: a.memo || '', createdAt: a.created_at
    };
  }
  function mapVote(v) {
    return { roundId: v.round_id, voterId: v.voter_id, targetNumber: Number(v.target_number) };
  }
  function mapWait(w) {
    return {
      id: w.id, roundId: w.round_id, name: w.name, phone: w.phone,
      status: w.status || 'waiting', note: w.note || '',
      createdAt: w.created_at, promotedAt: w.promoted_at || null
    };
  }
  function mapInterest(i) {
    return {
      id: i.id, roundId: i.round_id, fromId: i.from_id, toId: i.to_id,
      status: i.status, createdAt: i.created_at, updatedAt: i.updated_at
    };
  }
  function roundToRow(r) {
    var row = {
      id: r.id, type: r.type, title: r.title, date: r.date, time: r.time,
      end_time: r.endTime || r.time, place: r.place, fee: Number(r.fee || 0),
      status: r.status, entry_lock: r.entryLock,
      strict_roster: r.strictRoster !== false, join_code: r.joinCode
    };
    /* note 칸이 없는 예전 스키마에서도 회차 생성이 실패하지 않게, 값이 있을 때만 보낸다 */
    if (r.note) row.note = r.note;
    /* 출생연도 제한(step-upgrade.sql) — 값이 있을 때만 보낸다 */
    if (r.minBirthYear !== undefined && r.minBirthYear !== null && r.minBirthYear !== '') {
      row.min_birth_year = Number(r.minBirthYear);
    }
    if (r.maxBirthYear !== undefined && r.maxBirthYear !== null && r.maxBirthYear !== '') {
      row.max_birth_year = Number(r.maxBirthYear);
    }
    return row;
  }
  function appToRow(a) {
    return {
      id: a.id, round_id: a.roundId, type: a.type, name: a.name, gender: a.gender,
      age: Number(a.age), phone: a.phone, region: a.region || '', job: a.job || '',
      intro: a.intro || '', hobbies: a.hobbies || '', ideal: a.ideal || '',
      mbti: a.mbti || '', avoid_friends: !!a.avoidFriends, avoid_note: a.avoidNote || '',
      allergies: a.allergies || '없음', channel: a.channel || '인스타',
      consent_media: !!a.consentMedia, consent_privacy: !!a.consentPrivacy,
      consent_refund: !!a.consentRefund,
      paid: !!a.paid, confirmed: !!a.confirmed,
      number: a.number == null ? null : Number(a.number),
      memo: a.memo || '',
      height: a.height == null || a.height === '' ? null : Number(a.height),
      why_apply: a.whyApply || '',
      photo_urls: a.photoUrls || [],
      phone_verified: !!a.phoneVerified
    };
  }
  /* step-upgrade.sql 을 아직 실행하지 않은 DB(모르는 칸)면 새 칸만 빼고 다시 보낸다 */
  function isUnknownColumn(e) {
    if (!e) return false;
    var text = String((e.data && (e.data.message || e.data.hint)) || e.message || '');
    var named = /height|why_apply|photo_urls|phone_verified|min_birth_year|max_birth_year/i.test(text);
    if (!named) return false;
    if (/column/i.test(text)) return true;
    return !!(e.data && /PGRST204|42703/.test(String(e.data.code || '')));
  }

  /* ---------- 공개(참가자) ---------- */
  async function listRounds() {
    var rows = await request('/rest/v1/rounds?select=*&order=date.asc,time.asc');
    return (rows || []).map(mapRound);
  }
  async function seatCounts() {
    var rows = await request('/rest/v1/rpc/get_round_seat_counts', { method: 'POST', body: {} });
    var out = {};
    (rows || []).forEach(function (r) {
      out[r.round_id] = { M: Number(r.male_count || 0), F: Number(r.female_count || 0) };
    });
    return out;
  }
  /* 확정 참가자 출생연도별 인원 — [{ roundId, gender, age, count }]
     age-stats-rpc.sql 을 아직 실행하지 않았으면(404/42883) 빈 배열로 조용히 넘긴다. */
  async function ageStats() {
    try {
      var rows = await request('/rest/v1/rpc/get_round_age_stats', { method: 'POST', body: {} });
      return (rows || []).map(function (r) {
        return { roundId: r.round_id, gender: r.gender, age: Number(r.age), count: Number(r.cnt || 0) };
      });
    } catch (e) {
      return [];
    }
  }
  async function isDuplicate(roundId, phone) {
    var v = await request('/rest/v1/rpc/check_application_duplicate', {
      method: 'POST', body: { p_round_id: roundId, p_phone: phone }
    });
    return v === true;
  }

  /* ---------- 대기 명단 (회차 정원 마감) ----------
     공개(참가자) 쪽은 '대기 몇 명'이라는 집계 숫자만 받는다.
     이름·연락처 같은 개별 대기자 정보는 운영자(로그인)만 조회한다. */
  async function waitlistCounts() {
    var rows = await request('/rest/v1/rpc/get_round_waitlist_counts', { method: 'POST', body: {} });
    var out = {};
    (rows || []).forEach(function (r) { out[r.round_id] = Number(r.waiting_count || 0); });
    return out;
  }
  async function isWaitlistDuplicate(roundId, phone) {
    var v = await request('/rest/v1/rpc/check_waitlist_duplicate', {
      method: 'POST', body: { p_round_id: roundId, p_phone: phone }
    });
    return v === true;
  }
  /* 대기 신청은 이름 · 연락처 · 회차만 저장한다 (결제 없음) */
  async function createWaitEntry(entry) {
    var row = {
      id: entry.id, round_id: entry.roundId,
      name: String(entry.name || '').trim(), phone: String(entry.phone || '').trim(),
      status: 'waiting'
    };
    try {
      await request('/rest/v1/waitlist', { method: 'POST', body: row, prefer: 'return=minimal' });
    } catch (e) {
      var code = String((e.data && e.data.code) || '');
      var text = String((e.data && e.data.message) || e.message || '');
      if (code === '23505' || /duplicate key/i.test(text)) {
        throw apiError('이미 이 회차에 대기 신청된 번호예요.', e.status, e.data);
      }
      if (code === 'PGRST205' || code === '42P01' || code === 'PGRST202') {
        throw apiError('대기 명단 표가 아직 준비되지 않았어요. 운영자에게 문의해 주세요.', e.status, e.data);
      }
      throw e;
    }
    return entry;
  }
  async function adminWaitlist(roundId) {
    var rows = await request('/rest/v1/waitlist?select=*&round_id=eq.' + enc(roundId) + '&order=created_at.asc', { auth: 'admin' });
    return (rows || []).map(mapWait);
  }
  async function updateWaitEntry(id, patch) {
    var rows = await request('/rest/v1/waitlist?id=eq.' + enc(id), {
      method: 'PATCH', body: patch, prefer: 'return=representation', auth: 'admin'
    });
    return rows && rows[0] ? mapWait(rows[0]) : null;
  }
  async function deleteWaitEntry(id) {
    return await request('/rest/v1/waitlist?id=eq.' + enc(id), { method: 'DELETE', prefer: 'return=minimal', auth: 'admin' });
  }
  async function createApplication(app) {
    /* anon 은 applications SELECT 권한이 없으므로 return=representation 을 쓰지 않는다
       (행은 화면에서 만든 값과 동일하므로 그대로 사용) */
    var row = appToRow(app);
    try {
      await request('/rest/v1/applications', { method: 'POST', body: row, prefer: 'return=minimal' });
    } catch (e) {
      if (!isUnknownColumn(e)) throw e;
      /* 예전 스키마: 새 칸(height·why_apply·photo_urls·phone_verified)만 빼고 재시도 */
      var slim = {};
      Object.keys(row).forEach(function (k) {
        if (['height', 'why_apply', 'photo_urls', 'phone_verified'].indexOf(k) < 0) slim[k] = row[k];
      });
      await request('/rest/v1/applications', { method: 'POST', body: slim, prefer: 'return=minimal' });
      app.degraded = true;
    }
    return app;
  }
  async function lookup(roundId, name, phone) {
    return await request('/rest/v1/rpc/participant_lookup', {
      method: 'POST', body: { p_round_id: roundId, p_name: name, p_phone_input: phone }
    });
  }
  async function castVote(roundId, appId, targetNumber) {
    return await request('/rest/v1/rpc/participant_cast_vote', {
      method: 'POST', body: { p_round_id: roundId, p_app_id: appId, p_target_number: Number(targetNumber) }
    });
  }
  async function saveMemo(appId, memo) {
    return await request('/rest/v1/rpc/participant_save_memo', {
      method: 'POST', body: { p_app_id: appId, p_memo: String(memo == null ? '' : memo) }
    });
  }
  async function sendInterest(roundId, fromId, toId) {
    return await request('/rest/v1/rpc/participant_send_interest', {
      method: 'POST', body: { p_round_id: roundId, p_from_id: fromId, p_to_id: toId }
    });
  }
  async function respondInterest(interestId, toId, decision) {
    return await request('/rest/v1/rpc/participant_respond_interest', {
      method: 'POST', body: { p_interest_id: interestId, p_to_id: toId, p_decision: decision }
    });
  }

  /* ---------- 운영자 ---------- */
  async function adminRounds() {
    var rows = await request('/rest/v1/rounds?select=*&order=date.asc,time.asc', { auth: 'admin' });
    return (rows || []).map(mapRound);
  }
  async function adminApplications(roundId) {
    var rows = await request('/rest/v1/applications?select=*&round_id=eq.' + enc(roundId) + '&order=created_at.asc', { auth: 'admin' });
    return (rows || []).map(mapApp);
  }
  async function adminVotes(roundId) {
    var rows = await request('/rest/v1/votes?select=*&round_id=eq.' + enc(roundId), { auth: 'admin' });
    return (rows || []).map(mapVote);
  }
  async function adminInterests(roundId) {
    var rows = await request('/rest/v1/interests?select=*&round_id=eq.' + enc(roundId) + '&order=created_at.asc', { auth: 'admin' });
    return (rows || []).map(mapInterest);
  }
  async function createRound(round) {
    var row = roundToRow(round);
    try {
      var rows = await request('/rest/v1/rounds', {
        method: 'POST', body: row, prefer: 'return=representation', auth: 'admin'
      });
      return rows && rows[0] ? mapRound(rows[0]) : round;
    } catch (e) {
      if (!isUnknownColumn(e)) throw e;
      var slim = {};
      Object.keys(row).forEach(function (k) {
        if (['min_birth_year', 'max_birth_year'].indexOf(k) < 0) slim[k] = row[k];
      });
      var again = await request('/rest/v1/rounds', {
        method: 'POST', body: slim, prefer: 'return=representation', auth: 'admin'
      });
      return again && again[0] ? mapRound(again[0]) : round;
    }
  }
  async function updateRound(id, patch) {
    var rows = await request('/rest/v1/rounds?id=eq.' + enc(id), {
      method: 'PATCH', body: patch, prefer: 'return=representation', auth: 'admin'
    });
    return rows && rows[0] ? mapRound(rows[0]) : null;
  }
  async function deleteRound(id) {
    return await request('/rest/v1/rounds?id=eq.' + enc(id), { method: 'DELETE', prefer: 'return=minimal', auth: 'admin' });
  }
  async function updateApplication(id, patch) {
    var rows = await request('/rest/v1/applications?id=eq.' + enc(id), {
      method: 'PATCH', body: patch, prefer: 'return=representation', auth: 'admin'
    });
    return rows && rows[0] ? mapApp(rows[0]) : null;
  }
  async function deleteApplication(id) {
    return await request('/rest/v1/applications?id=eq.' + enc(id), { method: 'DELETE', prefer: 'return=minimal', auth: 'admin' });
  }

  /* ---------- Storage(본인 사진) ---------- */
  function b64ToBytes(b64) {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var lookup = {}, i, buf = 0, bits = 0, out = [];
    for (i = 0; i < chars.length; i++) lookup[chars.charAt(i)] = i;
    for (i = 0; i < b64.length; i++) {
      var c = b64.charAt(i);
      if (c === '=') break;
      var v = lookup[c];
      if (v === undefined) continue;
      buf = (buf << 6) | v;
      bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 0xFF); }
    }
    return out;
  }
  function splitDataUrl(dataUrl) {
    var s = String(dataUrl || '');
    var comma = s.indexOf(',');
    var head = comma < 0 ? '' : s.slice(0, comma);
    var body = comma < 0 ? s : s.slice(comma + 1);
    var m = head.match(/^data:([^;]+)/);
    return { mime: m ? m[1].toLowerCase() : 'image/jpeg', base64: body };
  }
  /* applicant-photos 버킷에 올리고 공개 URL 을 돌려준다 */
  async function uploadPhoto(path, dataUrl, bucket) {
    var parts = splitDataUrl(dataUrl);
    var bytes = b64ToBytes(parts.base64);
    if (!bytes.length) throw apiError('사진을 읽지 못했어요. 다른 사진으로 다시 시도해 주세요.', 0);
    var name = String(path || '').replace(/^\/+/, '');
    var url = CONFIG.URL + '/storage/v1/object/' + (bucket || 'applicant-photos') + '/' + name;
    var res, text = '', data = null;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          apikey: CONFIG.KEY,
          Authorization: 'Bearer ' + CONFIG.KEY,
          'Content-Type': parts.mime,
          'x-upsert': 'true',
          'cache-control': 'max-age=3600'
        },
        body: new Uint8Array(bytes)
      });
    } catch (e) {
      throw apiError('사진을 올리지 못했어요. 인터넷 연결을 확인해 주세요.', 0);
    }
    try { text = await res.text(); } catch (e) { text = ''; }
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      if (res.status === 404 || (data && /bucket/i.test(String(data.message || data.error || '')))) {
        throw apiError('사진 저장소(applicant-photos 버킷)가 아직 준비되지 않았어요.', res.status, data);
      }
      throw apiError(pickMessage(data, res.status), res.status, data);
    }
    return CONFIG.URL + '/storage/v1/object/public/' + (bucket || 'applicant-photos') + '/' + name;
  }

  return {
    config: CONFIG,
    isSignedIn: isSignedIn, adminEmail: adminEmail, currentSession: currentSession,
    signIn: signIn, signOut: signOut, sendRecovery: sendRecovery,
    listRounds: listRounds, seatCounts: seatCounts, ageStats: ageStats, isDuplicate: isDuplicate,
    waitlistCounts: waitlistCounts, isWaitlistDuplicate: isWaitlistDuplicate,
    createWaitEntry: createWaitEntry, adminWaitlist: adminWaitlist,
    updateWaitEntry: updateWaitEntry, deleteWaitEntry: deleteWaitEntry,
    createApplication: createApplication, lookup: lookup,
    castVote: castVote, saveMemo: saveMemo, sendInterest: sendInterest, respondInterest: respondInterest,
    adminRounds: adminRounds, adminApplications: adminApplications, adminVotes: adminVotes,
    adminInterests: adminInterests, createRound: createRound, updateRound: updateRound,
    deleteRound: deleteRound, updateApplication: updateApplication, deleteApplication: deleteApplication,
    uploadPhoto: uploadPhoto,
    _map: { round: mapRound, app: mapApp, wait: mapWait, roundToRow: roundToRow, appToRow: appToRow }
  };
})();
