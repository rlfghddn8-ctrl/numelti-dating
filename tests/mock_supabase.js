/* 테스트용 Supabase 대역(mock).
   실제 index.html 이 부르는 REST/RPC/Auth 주소와 규칙만 그대로 흉내 낸다.
   supabase-setup.sql 의 RLS·RPC 동작(입장 게이트·투표·2차 연결)을 JS 로 옮겨 놓은 것. */
var __mock = (function () {
  'use strict';

  var db = { rounds: [], applications: [], votes: [], interests: [], waitlist: [] };
  var storage = [];            /* Storage 업로드 기록 */
  var users = [{ email: 'owner@numelti.com', password: 'numelti-pw-1234' }];
  var tokens = {};
  var clock = null;          /* null 이면 실제 현재 시각 */
  var calls = [];            /* 요청 로그 (검증용) */
  var failMode = null;       /* 'offline' | null */
  var missingRpcs = {};      /* 의도적으로 없는 RPC (SQL 미실행 상황 재현) */
  var missingBucket = false; /* applicant-photos 버킷이 없는 상황 */
  var missingColumns = false; /* step-upgrade.sql 미실행(예전 스키마) 상황 */

  function now() { return clock == null ? Date.now() : clock; }
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function digits(s) { return String(s == null ? '' : s).replace(/[^0-9]/g, ''); }
  function isoNow() { return new Date(now()).toISOString(); }

  function seatCounts() {
    var out = [];
    db.rounds.forEach(function (r) {
      var mine = db.applications.filter(function (a) { return a.round_id === r.id; });
      var m = mine.filter(function (a) { return a.gender === 'M' && a.confirmed; }).length;
      var f = mine.filter(function (a) { return a.gender === 'F' && a.confirmed; }).length;
      if (mine.length) out.push({ round_id: r.id, male_count: m, female_count: f });
    });
    return out;
  }

  /* 확정 참가자 성별·나이별 인원 (get_round_age_stats) */
  function ageStats() {
    var out = [];
    db.applications.forEach(function (a) {
      if (!a.confirmed) return;
      var hit = null;
      for (var i = 0; i < out.length; i++) {
        if (out[i].round_id === a.round_id && out[i].gender === a.gender && out[i].age === a.age) { hit = out[i]; break; }
      }
      if (hit) hit.cnt += 1;
      else out.push({ round_id: a.round_id, gender: a.gender, age: a.age, cnt: 1 });
    });
    return out;
  }

  /* 회차별 대기 인원 (get_round_waitlist_counts) — 숫자만 */
  function waitlistCounts() {
    var out = [];
    db.waitlist.forEach(function (w) {
      if (w.status !== 'waiting') return;
      var hit = null;
      for (var i = 0; i < out.length; i++) if (out[i].round_id === w.round_id) { hit = out[i]; break; }
      if (hit) hit.waiting_count += 1;
      else out.push({ round_id: w.round_id, waiting_count: 1 });
    });
    return out;
  }
  function waitlistDuplicate(roundId, phone) {
    var tail = digits(phone).slice(-8);
    return db.waitlist.some(function (w) {
      return w.round_id === roundId && w.status !== 'canceled' && digits(w.phone).slice(-8) === tail;
    });
  }

  function startsAt(round) {
    var p = String(round.date).split('-');
    var t = String(round.time || '19:00').split(':');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), Number(t[0]), Number(t[1] || 0), 0, 0).getTime();
  }

  function participantLookup(p) {
    var round = db.rounds.filter(function (r) { return r.id === p.p_round_id; })[0];
    if (!round) return { ok: false, reason: '회차를 찾을 수 없어요.' };
    if (round.status === 'closed') return { ok: false, reason: '종료된 회차입니다.' };
    if (round.entry_lock === 'locked') return { ok: false, reason: '지금은 입장이 일시 잠금 상태예요.' };
    var d = digits(p.p_phone_input);
    if (d.length < 4) return { ok: false, reason: '휴대폰 번호 뒷 4자리 이상 입력해 주세요.' };
    var nameKey = String(p.p_name || '').replace(/\s+/g, '');
    var app = db.applications.filter(function (a) {
      if (a.round_id !== p.p_round_id) return false;
      if (String(a.name).replace(/\s+/g, '') !== nameKey) return false;
      var ph = digits(a.phone);
      return d.length === 4 ? ph.slice(-4) === d : ph === d;
    })[0];
    if (!app) return { ok: false, reason: '입력하신 이름과 번호가 명단에 없어요.' };

    var opensAt = startsAt(round) - 30 * 60000;
    var phase = (round.status === 'open' && now() < opensAt) ? 'preview' : 'live';
    if (phase === 'live' && round.strict_roster && (!app.confirmed || app.number == null)) {
      return { ok: false, reason: '이번 회차 확정 명단에 아직 배정되지 않았어요. 진행자에게 문의해 주세요.' };
    }
    var myVoteRow = db.votes.filter(function (v) { return v.round_id === p.p_round_id && v.voter_id === app.id; })[0];
    var myVote = myVoteRow ? myVoteRow.target_number : null;

    var partner = null;
    if (myVote != null) {
      var t = db.applications.filter(function (a) {
        return a.round_id === p.p_round_id && a.gender !== app.gender && a.number === myVote;
      })[0];
      if (t) {
        var back = db.votes.filter(function (v) { return v.round_id === p.p_round_id && v.voter_id === t.id && v.target_number === app.number; })[0];
        if (back) {
          partner = { matched: true, id: t.id, number: t.number, gender: t.gender, name: t.name,
            mbti: t.mbti, intro: t.intro, phone: t.phone };
        }
      }
    }
    var chosenBy = db.votes.filter(function (v) { return v.round_id === p.p_round_id && v.target_number === app.number; })
      .map(function (v) { return db.applications.filter(function (a) { return a.id === v.voter_id; })[0]; })
      .filter(function (a) { return a && a.gender !== app.gender; })
      .map(function (a) { return { id: a.id, number: a.number, gender: a.gender, name: a.name, mbti: a.mbti, intro: a.intro }; });

    var sent = db.interests.filter(function (i) { return i.round_id === p.p_round_id && i.from_id === app.id; })
      .map(function (i) {
        var t = db.applications.filter(function (a) { return a.id === i.to_id; })[0] || {};
        return { id: i.id, toId: i.to_id, status: i.status, targetNumber: t.number, targetGender: t.gender,
          targetName: t.name, targetPhone: i.status === 'accepted' ? t.phone : null };
      });
    var incoming = db.interests.filter(function (i) { return i.round_id === p.p_round_id && i.to_id === app.id; })
      .map(function (i) {
        var f = db.applications.filter(function (a) { return a.id === i.from_id; })[0] || {};
        return { id: i.id, fromId: i.from_id, status: i.status, fromNumber: f.number, fromGender: f.gender,
          fromName: f.name, fromMbti: f.mbti, fromPhone: i.status === 'accepted' ? f.phone : null };
      });

    var hh = String(Math.floor((opensAt % 86400000) / 3600000));
    var openD = new Date(opensAt);
    return {
      ok: true, phase: phase,
      opensAt: ('0' + openD.getHours()).slice(-2) + ':' + ('0' + openD.getMinutes()).slice(-2),
      round: { id: round.id, type: round.type, title: round.title, date: round.date, time: round.time,
        endTime: round.end_time, place: round.place, fee: round.fee, status: round.status },
      app: { id: app.id, name: app.name, gender: app.gender, number: app.number, paid: app.paid,
        confirmed: app.confirmed, mbti: app.mbti, memo: app.memo },
      myVote: myVote, partner: partner, chosenBy: chosenBy,
      sentInterests: sent, incomingInterests: incoming
    };
  }

  function err(status, body) {
    var e = new Error(body && (body.message || body.msg) || 'error');
    e.__status = status;
    e.__body = body;
    return e;
  }
  function pgError(code, message) { return { code: code, message: message, details: null, hint: null }; }

  function findRound(id) { return db.rounds.filter(function (r) { return r.id === id; })[0]; }
  function parseQuery(path) {
    var i = path.indexOf('?');
    var base = i < 0 ? path : path.slice(0, i);
    var q = {};
    if (i >= 0) {
      path.slice(i + 1).split('&').forEach(function (kv) {
        if (!kv) return;
        var j = kv.indexOf('=');
        q[decodeURIComponent(j < 0 ? kv : kv.slice(0, j))] = j < 0 ? '' : decodeURIComponent(kv.slice(j + 1));
      });
    }
    return { base: base, q: q };
  }
  function filters(q) {
    var out = [];
    Object.keys(q).forEach(function (k) {
      if (['select', 'order', 'limit', 'offset'].indexOf(k) >= 0) return;
      var v = String(q[k]);
      var m = v.match(/^eq\.(.*)$/);
      if (m) out.push([k, decodeURIComponent(m[1])]);
    });
    return out;
  }
  function applyFilters(rows, f) {
    return rows.filter(function (r) {
      return f.every(function (kv) { return String(r[kv[0]]) === String(kv[1]); });
    });
  }

  async function handle(url, opts) {
    opts = opts || {};
    var method = (opts.method || 'GET').toUpperCase();
    var headers = opts.headers || {};
    var rawBody = opts.body;
    var body = null;
    if (rawBody != null) {
      if (typeof rawBody === 'string') {
        try { body = JSON.parse(rawBody); } catch (e) { body = null; }
      } else if (typeof rawBody.length === 'number') {
        body = { bytes: rawBody.length };   /* Uint8Array 등 바이너리 본문 */
      }
    }
    var auth = String(headers.Authorization || '');
    var bearer = auth.replace(/^Bearer\s+/i, '');
    var apiKey = String(headers.apikey || '');
    calls.push({ method: method, url: url, body: body, bearer: bearer,
      bytes: (typeof rawBody === 'object' && rawBody && rawBody.length) || 0,
      contentType: headers['Content-Type'] || '' });

    if (failMode === 'offline') throw new Error('network');
    if (!apiKey) return { status: 401, body: { message: 'No API key found in request' } };

    var parsed = parseQuery(url.replace(/^https?:\/\/[^\/]+/, ''));
    var base = parsed.base;
    var q = parsed.q;

    /* ---------- Storage ---------- */
    if (base.indexOf('/storage/v1/object/') === 0) {
      if (missingBucket) {
        return { status: 404, body: { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' } };
      }
      var key = base.slice('/storage/v1/object/'.length);
      if (key.indexOf('applicant-photos/') !== 0) {
        return { status: 400, body: { error: 'InvalidBucketName', message: 'invalid bucket' } };
      }
      if (method === 'POST' || method === 'PUT') {
        var size = body && body.bytes ? body.bytes : 0;
        if (!size) return { status: 400, body: { error: 'InvalidRequest', message: 'empty file' } };
        storage.push({ key: key, bytes: size, contentType: headers['Content-Type'] });
        return { status: 200, body: { Key: key, Id: 'st-' + storage.length } };
      }
      return { status: 405, body: { error: 'method not allowed', message: 'method not allowed' } };
    }

    /* ---------- Auth ---------- */
    if (base === '/auth/v1/token') {
      if (q.grant_type === 'password') {
        var u = users.filter(function (x) { return x.email === body.email && x.password === body.password; })[0];
        if (!u) return { status: 400, body: { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' } };
        var t = 'tok-' + Math.random().toString(36).slice(2);
        tokens[t] = u.email;
        return { status: 200, body: { access_token: t, refresh_token: 'ref-' + t, token_type: 'bearer', expires_in: 3600, user: { email: u.email } } };
      }
      if (q.grant_type === 'refresh_token') {
        var rt = String(body.refresh_token || '').replace(/^ref-/, '');
        if (!tokens[rt]) return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid Refresh Token' } };
        var t2 = 'tok-' + Math.random().toString(36).slice(2);
        tokens[t2] = tokens[rt];
        return { status: 200, body: { access_token: t2, refresh_token: 'ref-' + t2, token_type: 'bearer', expires_in: 3600, user: { email: tokens[rt] } } };
      }
      return { status: 400, body: { msg: 'unsupported grant' } };
    }
    if (base === '/auth/v1/recover') {
      return { status: 200, body: {} };
    }
    if (base === '/auth/v1/logout') {
      delete tokens[bearer];
      return { status: 204, body: null };
    }

    var isAdmin = !!tokens[bearer];
    function needAdmin() {
      if (!isAdmin) return { status: 401, body: { code: 401, message: '권한이 없습니다.' } };
      return null;
    }

    /* ---------- RPC ---------- */
    if (base.indexOf('/rest/v1/rpc/') === 0) {
      var fn = base.slice('/rest/v1/rpc/'.length);
      if (missingRpcs[fn]) return { status: 404, body: pgError('PGRST202', 'Could not find the function public.' + fn) };
      if (fn === 'get_round_seat_counts') return { status: 200, body: seatCounts() };
      if (fn === 'get_round_age_stats') return { status: 200, body: ageStats() };
      if (fn === 'get_round_waitlist_counts') return { status: 200, body: waitlistCounts() };
      if (fn === 'check_waitlist_duplicate') {
        return { status: 200, body: waitlistDuplicate(body.p_round_id, body.p_phone) };
      }
      if (fn === 'check_application_duplicate') {
        var tail = digits(body.p_phone).slice(-8);
        var dup = db.applications.some(function (a) {
          return a.round_id === body.p_round_id && digits(a.phone).slice(-8) === tail;
        });
        return { status: 200, body: dup };
      }
      if (fn === 'participant_lookup') return { status: 200, body: participantLookup(body) };
      if (fn === 'participant_cast_vote') {
        var rd = findRound(body.p_round_id);
        if (!rd || rd.status !== 'voting') return { status: 200, body: { ok: false, reason: '지금은 투표 시간이 아니에요.' } };
        var n = Number(body.p_target_number);
        if (!(n >= 1 && n <= 4)) return { status: 200, body: { ok: false, reason: '올바른 번호를 골라 주세요.' } };
        var row = db.votes.filter(function (v) { return v.round_id === body.p_round_id && v.voter_id === body.p_app_id; })[0];
        if (row) { row.target_number = n; row.updated_at = isoNow(); }
        else db.votes.push({ round_id: body.p_round_id, voter_id: body.p_app_id, target_number: n, updated_at: isoNow() });
        return { status: 200, body: { ok: true } };
      }
      if (fn === 'participant_save_memo') {
        var target = db.applications.filter(function (a) { return a.id === body.p_app_id; })[0];
        if (target) target.memo = body.p_memo || '';
        return { status: 204, body: null };
      }
      if (fn === 'participant_send_interest') {
        var key = body.p_round_id + '|' + body.p_from_id + '|' + body.p_to_id;
        var ex = db.interests.filter(function (i) { return (i.round_id + '|' + i.from_id + '|' + i.to_id) === key; })[0];
        if (ex) {
          if (ex.status === 'declined') { ex.status = 'requested'; ex.updated_at = isoNow(); }
        } else {
          db.interests.push({ id: 'int-' + Math.random().toString(36).slice(2, 10), round_id: body.p_round_id,
            from_id: body.p_from_id, to_id: body.p_to_id, status: 'requested',
            created_at: isoNow(), updated_at: isoNow() });
        }
        return { status: 200, body: { ok: true } };
      }
      if (fn === 'participant_respond_interest') {
        if (['accepted', 'declined'].indexOf(body.p_decision) < 0) return { status: 200, body: { ok: false } };
        var it = db.interests.filter(function (i) { return i.id === body.p_interest_id && i.to_id === body.p_to_id; })[0];
        if (it) { it.status = body.p_decision; it.updated_at = isoNow(); }
        return { status: 200, body: { ok: true } };
      }
      return { status: 404, body: pgError('PGRST202', 'Could not find the function public.' + fn) };
    }

    /* ---------- REST 테이블 ---------- */
    if (base === '/rest/v1/rounds') {
      if (method === 'GET') return { status: 200, body: applyFilters(clone(db.rounds), filters(q)) };
      var guard = needAdmin(); if (guard) return guard;
      if (method === 'POST') {
        var r = clone(body);
        r.created_at = isoNow();
        if (!r.note) r.note = '';
        if (missingColumns) {
          if (r.min_birth_year != null || r.max_birth_year != null) {
            return { status: 400, body: pgError('PGRST204', "Could not find the 'min_birth_year' column of 'rounds' in the schema cache") };
          }
        }
        db.rounds.push(r);
        return { status: 201, body: [clone(r)] };
      }
      if (method === 'PATCH') {
        var ids = applyFilters(db.rounds, filters(q));
        ids.forEach(function (target) {
          Object.keys(body).forEach(function (k) { target[k] = body[k]; });
        });
        return { status: 200, body: clone(ids) };
      }
      if (method === 'DELETE') {
        var del = applyFilters(db.rounds, filters(q)).map(function (x) { return x.id; });
        db.rounds = db.rounds.filter(function (x) { return del.indexOf(x.id) < 0; });
        db.applications = db.applications.filter(function (a) { return del.indexOf(a.round_id) < 0; });
        db.votes = db.votes.filter(function (v) { return del.indexOf(v.round_id) < 0; });
        db.interests = db.interests.filter(function (i) { return del.indexOf(i.round_id) < 0; });
        db.waitlist = db.waitlist.filter(function (w) { return del.indexOf(w.round_id) < 0; });
        return { status: 204, body: null };
      }
    }
    if (base === '/rest/v1/applications') {
      if (method === 'GET') { var g1 = needAdmin(); if (g1) return g1; return { status: 200, body: applyFilters(clone(db.applications), filters(q)) }; }
      if (method === 'POST') {
        var a = clone(body);
        if (missingColumns) {
          var bad = Object.keys(a).filter(function (k) {
            return ['height', 'why_apply', 'photo_urls', 'phone_verified'].indexOf(k) >= 0;
          })[0];
          if (bad) {
            return { status: 400, body: pgError('PGRST204', "Could not find the '" + bad + "' column of 'applications' in the schema cache") };
          }
        }
        if (db.applications.some(function (x) { return x.id === a.id; })) {
          return { status: 409, body: pgError('23505', 'duplicate key value violates unique constraint "applications_pkey"') };
        }
        var defaults = { paid: false, confirmed: false, number: null, memo: '', consent_privacy: true, consent_refund: true, consent_media: false };
        Object.keys(defaults).forEach(function (k) { if (a[k] === undefined) a[k] = defaults[k]; });
        a.created_at = isoNow();
        db.applications.push(a);
        return { status: 201, body: null };
      }
      if (method === 'PATCH') {
        var g2 = needAdmin(); if (g2) return g2;
        var rows = applyFilters(db.applications, filters(q));
        rows.forEach(function (target) { Object.keys(body).forEach(function (k) { target[k] = body[k]; }); });
        return { status: 200, body: clone(rows) };
      }
      if (method === 'DELETE') {
        var g3 = needAdmin(); if (g3) return g3;
        var delIds = applyFilters(db.applications, filters(q)).map(function (x) { return x.id; });
        db.applications = db.applications.filter(function (x) { return delIds.indexOf(x.id) < 0; });
        db.votes = db.votes.filter(function (v) { return delIds.indexOf(v.voter_id) < 0; });
        db.interests = db.interests.filter(function (i) { return delIds.indexOf(i.from_id) < 0 && delIds.indexOf(i.to_id) < 0; });
        return { status: 204, body: null };
      }
    }
    if (base === '/rest/v1/votes') {
      var g4 = needAdmin(); if (g4) return g4;
      if (method === 'GET') return { status: 200, body: applyFilters(clone(db.votes), filters(q)) };
    }
    /* 대기 명단 — RLS: 대기 신청(INSERT)만 공개, 읽기·수정·삭제는 운영자만 */
    if (base === '/rest/v1/waitlist') {
      if (method === 'POST') {
        var w = clone(body);
        if (db.waitlist.some(function (x) {
          return x.round_id === w.round_id && x.status !== 'canceled' && digits(x.phone).slice(-8) === digits(w.phone).slice(-8);
        })) {
          return { status: 409, body: pgError('23505', 'duplicate key value violates unique constraint "waitlist_round_phone_uidx"') };
        }
        w.status = w.status || 'waiting';
        w.note = w.note || '';
        w.promoted_at = null;
        w.created_at = isoNow();
        db.waitlist.push(w);
        return { status: 201, body: null };
      }
      var gw = needAdmin(); if (gw) return gw;
      if (method === 'GET') return { status: 200, body: applyFilters(clone(db.waitlist), filters(q)) };
      if (method === 'PATCH') {
        var wrows = applyFilters(db.waitlist, filters(q));
        wrows.forEach(function (target) { Object.keys(body).forEach(function (k) { target[k] = body[k]; }); });
        return { status: 200, body: clone(wrows) };
      }
      if (method === 'DELETE') {
        var wdel = applyFilters(db.waitlist, filters(q)).map(function (x) { return x.id; });
        db.waitlist = db.waitlist.filter(function (x) { return wdel.indexOf(x.id) < 0; });
        return { status: 204, body: null };
      }
    }
    if (base === '/rest/v1/interests') {
      var g5 = needAdmin(); if (g5) return g5;
      if (method === 'GET') return { status: 200, body: applyFilters(clone(db.interests), filters(q)) };
    }

    return { status: 404, body: pgError('PGRST205', "Could not find the table '" + base + "' in the schema cache") };
  }

  function response(status, body) {
    return {
      ok: status >= 200 && status < 300,
      status: status,
      headers: {},
      text: function () { return Promise.resolve(body == null ? '' : JSON.stringify(body)); },
      json: function () { return Promise.resolve(body); }
    };
  }

  globalThis.fetch = async function (url, opts) {
    var res;
    try {
      res = await handle(url, opts);
    } catch (e) {
      throw e;
    }
    return response(res.status, res.body);
  };

  /* ---------- 테스트 도우미 ---------- */
  return {
    db: db,
    storage: storage,
    calls: calls,
    setNow: function (ms) { clock = ms; },
    resetClock: function () { clock = null; },
    setMissingBucket: function (on) { missingBucket = !!on; },
    setMissingColumns: function (on) { missingColumns = !!on; },
    clearStorage: function () { storage.length = 0; },
    addUser: function (email, password) { users.push({ email: email, password: password }); },
    addRound: function (r) {
      var base = {
        id: 'r-' + (db.rounds.length + 1), type: '44', title: '테스트 회차',
        date: '2027-01-10', time: '19:00', end_time: '21:00', place: '서울대입구역 4번 출구 도보 1분',
        fee: 30000, note: '', status: 'open', entry_lock: 'open', strict_roster: true,
        join_code: 'CODE' + (db.rounds.length + 1), created_at: isoNow(),
        min_birth_year: null, max_birth_year: null
      };
      Object.keys(r || {}).forEach(function (k) { base[k] = r[k]; });
      db.rounds.push(base);
      return base;
    },
    addApp: function (r) {
      var base = {
        id: 'a-' + (db.applications.length + 1), round_id: db.rounds[0] ? db.rounds[0].id : 'r-1',
        type: '44', name: '테스트', gender: 'M', age: 30, phone: '010-0000-' + String(1000 + db.applications.length),
        region: '', job: '', intro: '', hobbies: '', ideal: '', mbti: '', avoid_friends: false, avoid_note: '',
        allergies: '없음', channel: '인스타', consent_media: false, consent_privacy: true, consent_refund: true,
        paid: true, confirmed: true, number: null, memo: '', created_at: isoNow(),
        height: null, why_apply: '', photo_urls: [], phone_verified: false
      };
      Object.keys(r || {}).forEach(function (k) { base[k] = r[k]; });
      db.applications.push(base);
      return base;
    },
    addVote: function (roundId, voterId, target) {
      db.votes.push({ round_id: roundId, voter_id: voterId, target_number: target, updated_at: isoNow() });
    },
    addWait: function (r) {
      var base = {
        id: 'w-' + (db.waitlist.length + 1),
        round_id: db.rounds[0] ? db.rounds[0].id : 'r-1',
        name: '대기자' + (db.waitlist.length + 1), phone: '010-2000-' + String(1000 + db.waitlist.length),
        status: 'waiting', note: '', created_at: isoNow(), promoted_at: null
      };
      Object.keys(r || {}).forEach(function (k) { base[k] = r[k]; });
      db.waitlist.push(base);
      return base;
    },
    clearCalls: function () { calls.length = 0; },
    setFailMode: function (m) { failMode = m; },
    /* SQL 을 아직 실행하지 않은 상황(404) 재현 */
    setMissingRpc: function (name, on) {
      if (on === false) delete missingRpcs[name];
      else missingRpcs[name] = true;
    }
  };
})();
