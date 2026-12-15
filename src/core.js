/* ============================================================
   Core — 순수 규칙·표시 유틸 (DOM·저장소·네트워크 없음)
   화면(UI)은 이 규칙들과 API 를 통해서만 데이터를 다룬다.
   ============================================================ */
var Core = (function () {
  'use strict';

  var STATUS_LABEL = {
    open: '모집중',
    voting: '진행중 (투표 열림)',
    revealed: '결과공개',
    closed: '회차종료 (QR 만료)'
  };
  var STATUS_ORDER = ['open', 'voting', 'revealed', 'closed'];

  var MBTI_TYPES = ['ISTJ','ISFJ','INFJ','INTJ','ISTP','ISFP','INFP','INTP',
    'ESTP','ESFP','ENFP','ENTP','ESTJ','ESFJ','ENFJ','ENTJ'];

  /* ---------- 유틸 ---------- */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  var ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
  function rand(n, alphabet) {
    var out = '', i, buf;
    alphabet = alphabet || ID_ALPHABET;
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      buf = new Uint8Array(n);
      crypto.getRandomValues(buf);
      for (i = 0; i < n; i++) out += alphabet.charAt(buf[i] % alphabet.length);
      return out;
    }
    for (i = 0; i < n; i++) out += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
    return out;
  }
  function uid(prefix) {
    return (prefix || 'x') + '-' + Date.now().toString(36) + rand(5);
  }
  var TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function newToken() { return rand(8, TOKEN_ALPHABET); }
  function digits(s) { return String(s == null ? '' : s).replace(/[^0-9]/g, ''); }
  function last4(phone) { return digits(phone).slice(-4); }
  function maskPhone(phone) {
    var d = digits(phone);
    if (d.length < 7) return phone || '';
    return d.slice(0, 3) + '-****-' + d.slice(-4);
  }
  function money(n) { return String(Number(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '원'; }
  function partnerGender(g) { return g === 'M' ? 'F' : 'M'; }
  function genderLabel(g) { return g === 'M' ? '남자' : '여자'; }
  function numLabel(g, n) { return genderLabel(g) + ' ' + n + '번'; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function dateLabel(isoDate) {
    if (!isoDate) return '';
    var parts = String(isoDate).split('-');
    if (parts.length !== 3) return isoDate;
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    var wd = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    return Number(parts[1]) + '월 ' + Number(parts[2]) + '일(' + wd + ')';
  }
  function hm(d) {
    if (!d) return '';
    var t = d instanceof Date ? d : new Date(d);
    if (isNaN(t.getTime())) return '';
    return pad2(t.getHours()) + ':' + pad2(t.getMinutes());
  }
  function normalizeMbti(v) {
    var t = String(v == null ? '' : v).trim().toUpperCase();
    return MBTI_TYPES.indexOf(t) >= 0 ? t : '';
  }

  /* ---------- 입장 시각 ----------
     본 행사(투표·매칭) 입장은 행사 시작 30분 전부터 열린다.
     그 전에는 참가자에게 본 행사 화면 대신 '신청 확인 내역'만 보여 준다. */
  var ENTRY_OPEN_MIN = 30;
  function startAt(round) {
    if (!round) return null;
    var d = String(round.date || '').split('-');
    if (d.length !== 3) return null;
    var t = String(round.time || '19:00').split(':');
    var hh = Number(t[0]), mm = Number(t[1] || 0);
    if (isNaN(hh)) hh = 19;
    if (isNaN(mm)) mm = 0;
    return new Date(Number(d[0]), Number(d[1]) - 1, Number(d[2]), hh, mm, 0, 0);
  }
  function entryOpensAt(round) {
    var s = startAt(round);
    if (!s) return null;
    return new Date(s.getTime() - ENTRY_OPEN_MIN * 60000);
  }
  /* ---------- 회차 종료 시각 ----------
     회차는 날짜 + 종료 시간(endTime)이 지나면 끝난 것으로 본다.
     · 종료 시간이 비었거나 형식이 틀리면 기본 진행 시간(2시간) 뒤로 본다.
     · 종료가 시작보다 이르면 자정을 넘긴 회차(23:00~01:00)로 보고 다음 날로 계산한다.
     종료 시각이 지난 회차는 DB status 가 closed 가 아니어도 화면에서는 종료된 회차로 다룬다. */
  var DEFAULT_ROUND_MIN = 120;
  function endAt(round) {
    var s = startAt(round);
    if (!s) return null;
    var raw = String(round.endTime == null ? '' : round.endTime);
    var m = /^(\d{1,2}):(\d{2})/.exec(raw);
    if (!m) return new Date(s.getTime() + DEFAULT_ROUND_MIN * 60000);
    var hh = Number(m[1]), mm = Number(m[2]);
    if (hh > 23 || mm > 59) return new Date(s.getTime() + DEFAULT_ROUND_MIN * 60000);
    var e = new Date(s.getFullYear(), s.getMonth(), s.getDate(), hh, mm, 0, 0);
    if (e.getTime() <= s.getTime()) e = new Date(e.getTime() + 24 * 60 * 60000);
    return e;
  }
  /* 종료 시각이 지났는가 (정확히 종료 시각부터 지난 것으로 본다) */
  function hasEnded(round, now) {
    var e = endAt(round);
    if (!e) return false;
    var t = now instanceof Date ? now.getTime() : (now ? new Date(now).getTime() : Date.now());
    if (isNaN(t)) t = Date.now();
    return t >= e.getTime();
  }
  /* 화면에서 종료된 회차로 다뤄야 하는가 — DB status 가 closed 이거나 종료 시각이 지났을 때 */
  function isClosedNow(round, now) {
    if (!round) return true;
    if (round.status === 'closed') return true;
    return hasEnded(round, now);
  }
  /* 자동으로 닫힌 회차 — DB 는 아직 closed 가 아닌데 종료 시각만 지난 경우 */
  function autoClosed(round, now) {
    return !!round && round.status !== 'closed' && hasEnded(round, now);
  }
  /* 화면에 보여 줄 상태 이름 (지난 회차는 '회차종료 (자동)') */
  function statusLabel(round, now) {
    if (!round) return '';
    if (autoClosed(round, now)) return '회차종료 (자동)';
    return STATUS_LABEL[round.status] || round.status;
  }

  /* 'preview' = 본 행사 전(신청 확인 내역) · 'live' = 본 행사 입장 */
  function entryPhase(round, now) {
    if (!round) return 'live';
    if (round.status !== 'open') return 'live';
    var opens = entryOpensAt(round);
    if (!opens) return 'live';
    var t = now instanceof Date ? now.getTime() : (now ? new Date(now).getTime() : Date.now());
    if (isNaN(t)) t = Date.now();
    return t < opens.getTime() ? 'preview' : 'live';
  }

  /* ---------- 명단 · 배치 ---------- */
  function appsFor(apps, roundId) {
    return (apps || []).filter(function (a) { return a.roundId === roundId; });
  }
  function assignedFor(apps, roundId) {
    var list = appsFor(apps, roundId).filter(function (a) { return a.number != null; });
    list.sort(function (a, b) {
      if (a.gender !== b.gender) return a.gender === 'M' ? -1 : 1;
      return a.number - b.number;
    });
    return list;
  }
  function slotApp(apps, roundId, gender, number) {
    var list = appsFor(apps, roundId);
    for (var i = 0; i < list.length; i++) {
      if (list[i].gender === gender && Number(list[i].number) === Number(number)) return list[i];
    }
    return null;
  }
  function nextFreeSlot(apps, roundId, gender) {
    for (var n = 1; n <= 4; n++) if (!slotApp(apps, roundId, gender, n)) return n;
    return null;
  }
  function seatsOf(apps, roundId) {
    var list = appsFor(apps, roundId);
    var count = function (g) {
      return list.filter(function (a) { return a.gender === g && a.confirmed; }).length;
    };
    return { M: count('M'), F: count('F') };
  }

  /* ---------- 정원 · 대기 신청 ----------
     4:4 는 남자 4 · 여자 4 (정원 8), 1:1 촬영은 1자리.
     정원이 다 찬 회차에서만 '대기 신청하기' 버튼이 나온다. */
  var CAP_44 = 4;
  function seatsPerGender(round) { return round && round.type === '11' ? 1 : CAP_44; }
  function capOf(round) { return round && round.type === '11' ? 1 : CAP_44 * 2; }
  function confirmedCount(seats) {
    var s = seats || {};
    return Number(s.M || 0) + Number(s.F || 0);
  }
  /* 남은 자리 — 남자·여자 각각의 빈자리 합계 (정원을 넘긴 쪽은 0으로 본다) */
  function seatsLeftOf(round, seats) {
    var s = seats || {};
    if (round && round.type === '11') return Math.max(0, 1 - confirmedCount(s));
    var per = seatsPerGender(round);
    var m = Math.min(per, Math.max(0, Number(s.M || 0)));
    var f = Math.min(per, Math.max(0, Number(s.F || 0)));
    return Math.max(0, (per - m) + (per - f));
  }
  /* 정원이 가득 참 = 남자 4 · 여자 4 가 모두 찼을 때 (한쪽만 찬 것은 아직 자리가 남은 것) */
  function roundIsFull(round, seats) {
    var s = seats || {};
    if (round && round.type === '11') return confirmedCount(s) >= 1;
    var per = seatsPerGender(round);
    return Number(s.M || 0) >= per && Number(s.F || 0) >= per;
  }
  /* 회차 시작 시각이 이미 지났는지 (지난 회차에는 대기 버튼을 띄우지 않는다) */
  function hasStarted(round, now) {
    var s = startAt(round);
    if (!s) return false;
    var t = now instanceof Date ? now.getTime() : (now ? new Date(now).getTime() : Date.now());
    if (isNaN(t)) t = Date.now();
    return t >= s.getTime();
  }
  /* '대기 신청하기' 버튼 조건 — 다가오는(모집중·시작 전) 4:4 회차이면서 정원이 이미 참 */
  function waitMode(round, seats, now) {
    if (!round) return false;
    if (round.type === '11') return false;
    if (round.status !== 'open') return false;
    if (hasStarted(round, now)) return false;
    return roundIsFull(round, seats);
  }
  function waitLabel(n) { return '대기 ' + Number(n || 0) + '명'; }

  /* ---------- 선발 후 입금 ----------
     입금 안내는 '선발 확정된 사람'에게만 나간다. 입금 기한은 행사 3일 전
     (환불 규정의 기준일과 같은 날)로 두고 회차 날짜에서 계산한다. */
  var PAY_DEADLINE_DAYS = 3;
  function payDeadline(round) {
    var s = startAt(round);
    if (!s) return null;
    return new Date(s.getFullYear(), s.getMonth(), s.getDate() - PAY_DEADLINE_DAYS);
  }
  function payDeadlineKey(round) {
    var d = payDeadline(round);
    if (!d) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function payDeadlineLabel(round) {
    var key = payDeadlineKey(round);
    return key ? dateLabel(key) + '까지' : '';
  }
  /* 계좌·금액은 '운영자가 확정자에게 보내는 문자 문안'에만 들어간다.
     신청자 화면(신청 폼 · 입장 화면)에는 절대 그리지 않는다. */
  var ACCOUNT = { bank: '국민은행', number: '250537-04-008302', holder: '길홍우(뜨물)' };
  function accountText() { return ACCOUNT.bank + ' ' + ACCOUNT.number + ' · 예금주 ' + ACCOUNT.holder; }
  /* 신청자에게 보이는 현재 상태 한 줄 */
  function applyStateLabel(app, round) {
    if (!app) return '';
    if (app.paid && app.number != null) return '참가 확정 (' + numLabel(app.gender, app.number) + ') · 입금 확인 완료';
    if (app.paid) return '입금 확인 완료 · 번호 배정 대기';
    if (app.confirmed) return '선발 확정 · 입금 확인 대기';
    return '선발 결과 대기';
  }
  /* 운영자용: 확정 안내 문자 문안 초안 — 사용자가 자기 휴대폰으로 직접 보낸다.
     name 을 비우면 이름 없는 공통 문안이 된다. */
  function selectMessage(round, name, fee) {
    var who = String(name || '').trim();
    var dateStr = round ? dateLabel(round.date) : '';
    var timeStr = round ? String(round.time || '') : '';
    var endStr = round ? String(round.endTime || round.time || '') : '';
    var amount = fee == null ? (round ? Number(round.fee || 0) : 30000) : Number(fee);
    var lines = ['안녕하세요, 누멜티 소개팅입니다.'];
    if (who) lines.push(who + '님, 신청하신 회차가 확정되었습니다.');
    else lines.push('신청하신 회차가 확정되었습니다.');
    lines.push('');
    lines.push('· 일정: ' + dateStr + (timeStr ? ' ' + timeStr : '') + (endStr && endStr !== timeStr ? ' ~ ' + endStr : ''));
    if (round && round.place) lines.push('· 장소: ' + round.place);
    if (amount > 0) {
      lines.push('· 참가비: ' + money(amount) + ' (' + accountText() + ')');
      lines.push('· 입금 기한: 금일 오후 10시(22:00)까지 (사정이 있으면 미리 알려 주세요)');
      lines.push('');
      lines.push('입금자명은 신청하실 때 이름' + (who ? '(' + who + ')' : '') + '과 똑같이 적어 주세요.');
      lines.push('입금이 확인되면 참가가 최종 확정되고, 번호와 자리를 따로 안내드립니다.');
    } else {
      lines.push('· 참가비: 없음 (유튜브 촬영 콘텐츠)');
      lines.push('');
      lines.push('촬영 시간과 준비물은 따로 안내드립니다.');
    }
    lines.push('감사합니다.');
    return lines.join('\n');
  }
  /* 운영자가 대기자에게 보낼 '자리가 났어요' 안내 문구 (복사용 · 자동 발송 없음) */
  function waitInviteText(round, entry, link) {
    var when = round ? (dateLabel(round.date) + ' ' + round.time) : '';
    return '[누멜티] ' + String((entry && entry.name) || '') + '님, ' +
      (when ? when + ' ' : '') + '회차 자리가 났어요.\n' +
      '아래 링크에서 신청서를 마저 작성해 주세요 (문자 인증 · 사진 3장 필요).\n' +
      String(link || '') + '\n' +
      '신청서를 제출하면 참가비 입금 안내가 나옵니다.';
  }

  /* ---------- 나이 · 출생연도 ----------
     화면과 DB 는 기존 정수 age(한국 나이) 하나만 그대로 쓴다.
     출생연도 = 기준연도 - 나이 + 1   (2026년 · 29살 → 1998년생 · '98년생') */
  var DEFAULT_YEAR = 2026;
  function baseYear(now) {
    var d = now instanceof Date ? now : (now ? new Date(now) : new Date());
    var y = d.getFullYear();
    return isNaN(y) ? DEFAULT_YEAR : y;
  }
  function birthYearOf(age, now) {
    var n = Number(age);
    if (!n || n < 1) return null;
    return baseYear(now) - n + 1;
  }
  function ageFromBirthYear(year, now) {
    var y = Number(year);
    if (!y) return null;
    return baseYear(now) - y + 1;
  }
  function birthYearLabel(age, now) {
    var by = birthYearOf(age, now);
    return by == null ? '' : String(by).slice(-2) + '년생';
  }
  /* 신청서 드롭다운 범위 — 20~41살 (2026년 기준 1986년생 ~ 2007년생) */
  var AGE_MIN = 20, AGE_MAX = 41;
  function birthYearRange(now) {
    var y = baseYear(now);
    return { min: y - AGE_MAX + 1, max: y - AGE_MIN + 1 };
  }

  /* 확정자 출생연도별 인원 — rows: [{ round_id, gender, age, cnt }]
     같은 성별 안에서 가장 많은 인원을 100% 로 두고 가로 막대 길이를 정한다. */
  function ageStatsFor(rows, roundId, gender, now) {
    var map = {}, out = [];
    (rows || []).forEach(function (r) {
      if (!r) return;
      var rid = r.roundId != null ? r.roundId : r.round_id;
      if (rid !== roundId) return;
      if (r.gender !== gender) return;
      var cnt = Number(r.cnt != null ? r.cnt : r.count);
      if (!(cnt > 0)) return;
      var by = birthYearOf(r.age, now);
      if (by == null) return;
      if (map[by]) map[by].count += cnt;
      else map[by] = { birthYear: by, label: String(by).slice(-2) + '년생', count: cnt, age: Number(r.age) };
    });
    Object.keys(map).forEach(function (k) { out.push(map[k]); });
    /* 출생연도 오름차순(연장자 먼저) */
    out.sort(function (a, b) { return a.birthYear - b.birthYear; });
    var max = 0;
    out.forEach(function (r) { if (r.count > max) max = r.count; });
    out.forEach(function (r) { r.pct = max ? Math.round(r.count / max * 100) : 0; });
    return out;
  }
  function ageStatTotal(list) {
    var n = 0;
    (list || []).forEach(function (r) { n += Number(r.count || 0); });
    return n;
  }

  /* ---------- 투표 · 매칭 ---------- */
  function voteOf(votes, appId) {
    var list = votes || [];
    for (var i = 0; i < list.length; i++) if (list[i].voterId === appId) return list[i];
    return null;
  }
  function votesInRound(votes, roundId) {
    return (votes || []).filter(function (v) { return v.roundId === roundId; });
  }
  function chosenBy(app, apps, votes) {
    var out = [];
    if (!app || app.number == null) return out;
    var list = votes || [];
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (v.roundId !== app.roundId || Number(v.targetNumber) !== Number(app.number)) continue;
      var voter = null;
      for (var j = 0; j < apps.length; j++) if (apps[j].id === v.voterId) voter = apps[j];
      if (!voter || voter.gender === app.gender) continue;
      out.push(voter);
    }
    return out;
  }
  function matchResult(app, apps, votes) {
    if (!app || app.number == null) return { kind: 'unassigned', myChoice: null, target: null, mutual: null, chosen: [] };
    var vote = voteOf(votes, app.id);
    var mine = null, target = null;
    if (vote) {
      mine = Number(vote.targetNumber);
      for (var i = 0; i < apps.length; i++) {
        if (apps[i].roundId === app.roundId && apps[i].gender === partnerGender(app.gender) && Number(apps[i].number) === mine) target = apps[i];
      }
    }
    var chosen = chosenBy(app, apps, votes);
    var mutual = null;
    if (target) {
      var theirVote = voteOf(votes, target.id);
      if (theirVote && Number(theirVote.targetNumber) === Number(app.number)) mutual = target;
    }
    var kind;
    if (!vote) kind = 'novote';
    else if (mutual) kind = 'success';
    else if (chosen.length) kind = 'almost';
    else kind = 'none';
    return { kind: kind, myChoice: mine, target: target, mutual: mutual, chosen: chosen };
  }
  function statsFor(apps, votes, roundId) {
    var list = appsFor(apps, roundId);
    var confirmed = list.filter(function (a) { return a.confirmed; });
    var paid = list.filter(function (a) { return a.paid; });
    var assigned = list.filter(function (a) { return a.number != null; });
    var cast = votesInRound(votes, roundId).filter(function (v) {
      return assigned.some(function (a) { return a.id === v.voterId; });
    });
    return {
      apps: list.length, confirmed: confirmed.length, paid: paid.length,
      assigned: assigned.length, votes: cast.length, slots: 8
    };
  }

  /* ---------- 회피 메모 ----------
     쉼표·슬래시·가운뎃점·괄호·공백으로 구분, 2글자 이상 토큰만 */
  function avoidTokens(note) {
    var seen = {};
    return String(note || '')
      .split(/[\s,\/\\|;:·ㆍ・、，()\[\]{}\-–—_]+/)
      .map(function (t) { return t.trim(); })
      .filter(function (t) {
        if (t.replace(/\s+/g, '').length < 2) return false;
        if (/^[0-9]+$/.test(t)) return false;
        if (seen[t]) return false;
        seen[t] = true;
        return true;
      });
  }
  function avoidConflictsFor(apps, roundId) {
    var list = appsFor(apps, roundId);
    var out = [];
    list.forEach(function (a) {
      var note = String(a.avoidNote || '').trim();
      if (!note) return;
      var noteDigits = note.replace(/\D+/g, '');
      var tokens = avoidTokens(note);
      list.forEach(function (b) {
        if (a.id === b.id) return;
        var bName = String(b.name || '').trim();
        var bLast4 = last4(b.phone);
        var hitName = bName.length >= 2 && note.indexOf(bName) !== -1;
        var hitLast4 = bLast4.length === 4 && noteDigits.indexOf(bLast4) !== -1;
        if (hitName) {
          out.push({ requester: a, target: b, reason: '이름 일치(' + bName + ')' });
          return;
        }
        if (hitLast4) {
          out.push({ requester: a, target: b, reason: '뒷4자리 일치(' + bLast4 + ')' });
          return;
        }
        var info = String(b.job || '') + ' ' + String(b.region || '');
        for (var i = 0; i < tokens.length; i++) {
          if (info.indexOf(tokens[i]) !== -1) {
            out.push({ requester: a, target: b, reason: '회사/학교·정보 일치(' + tokens[i] + ')' });
            return;
          }
        }
      });
    });
    return out;
  }

  /* ---------- 메모(상대 번호별) ----------
     DB 의 applications.memo 한 칸에 JSON 으로 담는다. */
  function parseMemo(raw) {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
      var o = JSON.parse(raw);
      if (o && typeof o === 'object') return o;
    } catch (e) { /* 예전 값이 일반 텍스트면 1번 칸으로 */ }
    return { '1': String(raw) };
  }
  function stringifyMemo(memos) {
    var out = {}, any = false;
    Object.keys(memos || {}).forEach(function (k) {
      var v = String(memos[k] == null ? '' : memos[k]);
      if (v.trim()) { out[k] = v; any = true; }
    });
    return any ? JSON.stringify(out) : '';
  }

  /* ---------- 신청 검증 ---------- */
  function validateApplication(data, round) {
    if (!round) return { ok: false, reason: '신청할 회차를 선택해 주세요', field: 'roundId' };
    /* 종료 시각이 지난 일정은 목록에서 빠지지만, 열어 둔 화면에서 제출을 누르는 경우도 막는다 */
    if (isClosedNow(round)) return { ok: false, reason: '마감된 일정이에요. 다른 일정을 골라 주세요', field: 'roundId' };
    var name = String(data.name || '').trim();
    var phone = String(data.phone || '').trim();
    if (!name) return { ok: false, reason: '이름을 입력해 주세요', field: 'name' };
    if (data.phoneVerified === false) return { ok: false, reason: '전화번호 인증을 먼저 완료해 주세요', field: 'phoneVerified' };
    if (data.gender !== 'M' && data.gender !== 'F') return { ok: false, reason: '성별을 선택해 주세요', field: 'gender' };
    var age = Number(data.age);
    if (!(age >= 19 && age <= 60)) return { ok: false, reason: '나이를 확인해 주세요 (19~60세)', field: 'age' };
    if (digits(phone).length < 10) return { ok: false, reason: '휴대폰 번호를 정확히 입력해 주세요', field: 'phone' };
    var fit = roundAcceptsBirthYear(round, data.birthYear);
    if (!fit.ok) return { ok: false, reason: fit.reason, field: 'roundId' };
    if (data.height !== undefined && data.height !== null && data.height !== '') {
      var hv = validateHeight(data.height);
      if (!hv.ok) return hv;
    }
    if (data.ideal !== undefined) {
      var iv = validateIdeal(data.ideal);
      if (!iv.ok) return iv;
    }
    if (data.photos) {
      if (!data.photos.full || !data.photos.face || !data.photos.express) {
        return { ok: false, reason: '본인 사진 3장을 모두 올려 주세요', field: 'photos' };
      }
    }
    if (!data.consentPrivacy) return { ok: false, reason: '개인정보 수집·이용 동의가 필요합니다', field: 'consentPrivacy' };
    if (round.type !== '11' && !data.consentRefund) return { ok: false, reason: '환불 규정 동의가 필요합니다', field: 'consentRefund' };
    if (round.type === '11' && !data.consentMedia) {
      return { ok: false, reason: '1:1 촬영은 초상권·2차 편집 동의가 필요합니다', field: 'consentMedia' };
    }
    return { ok: true };
  }

  /* ---------- 전화번호 (숫자만 · 한국 휴대폰) ---------- */
  function normalizePhone(v) {
    var d = digits(v);
    if (d.indexOf('82') === 0 && d.charAt(0) !== '0') d = '0' + d.slice(2);
    return /^01[016789][0-9]{7,8}$/.test(d) ? d : '';
  }
  function formatPhone(v) {
    var d = normalizePhone(v) || digits(v);
    if (d.length === 11) return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
    if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    return d;
  }
  function toE164(v) {
    var d = normalizePhone(v);
    return d ? '+82' + d.slice(1) : '';
  }

  /* ---------- 키 · 한 줄 이상형 ---------- */
  var HEIGHT_MIN = 130, HEIGHT_MAX = 220;
  function validateHeight(v) {
    var n = Number(v);
    if (v === '' || v == null) return { ok: false, reason: '키를 입력해 주세요 (cm)', field: 'height' };
    if (!isFinite(n) || n < HEIGHT_MIN || n > HEIGHT_MAX) {
      return { ok: false, reason: '키는 ' + HEIGHT_MIN + '~' + HEIGHT_MAX + 'cm 사이로 입력해 주세요', field: 'height' };
    }
    return { ok: true };
  }
  var IDEAL_MIN = 5, IDEAL_MAX = 25;
  function idealLength(v) { return String(v == null ? '' : v).trim().length; }
  function validateIdeal(v) {
    var n = idealLength(v);
    if (n < IDEAL_MIN) return { ok: false, reason: '한 줄 이상형을 ' + IDEAL_MIN + '자 이상 적어 주세요', field: 'ideal' };
    if (n > IDEAL_MAX) return { ok: false, reason: '한 줄 이상형은 ' + IDEAL_MAX + '자까지 적을 수 있어요', field: 'ideal' };
    return { ok: true };
  }

  /* ---------- 회차 출생연도 제한 ----------
     rounds.min_birth_year ~ max_birth_year (비어 있으면 전체)
     신청자의 출생연도가 제한 밖이면 신청을 막는다. */
  function roundAcceptsBirthYear(round, birthYear) {
    if (!round) return { ok: true, reason: '' };
    var y = Number(birthYear);
    var min = Number(round.minBirthYear || 0);
    var max = Number(round.maxBirthYear || 0);
    if (!min && !max) return { ok: true, reason: '' };
    if (!y) return { ok: true, reason: '' };
    if ((min && y < min) || (max && y > max)) {
      return { ok: false, reason: '신청하신 출생연도와 맞지 않는 회차예요' };
    }
    return { ok: true, reason: '' };
  }
  function roundAgeLimitLabel(round) {
    if (!round) return '';
    var min = Number(round.minBirthYear || 0);
    var max = Number(round.maxBirthYear || 0);
    if (!min && !max) return '';
    if (min && max) return min + '~' + max + '년생';
    if (min) return min + '년생 이후';
    return max + '년생 이전';
  }

  /* ---------- 5단계 신청서 ---------- */
  var APPLY_STEPS = [
    { n: 1, key: 'basic', title: '기본 정보', sub: '이름 · 전화번호 인증' },
    { n: 2, key: 'about', title: '성별 · 출생연도', sub: '인스타 팔로우 필수' },
    { n: 3, key: 'date', title: '참가 날짜', sub: '참가 가능한 일정 선택' },
    { n: 4, key: 'profile', title: '프로필', sub: '키 · MBTI · 지역 · 직업' },
    { n: 5, key: 'photo', title: '사진 · 이상형', sub: '본인 사진 3장 · 동의' }
  ];
  /* 입력값이 어느 단계에 속하는지 (검증 실패 시 그 단계로 되돌린다) */
  function stepForField(field) {
    var map = {
      name: 1, phone: 1, phoneVerified: 1,
      gender: 2, birthYear: 2, age: 2, instaFollow: 2,
      roundId: 3,
      height: 4, mbti: 4,
      photos: 5, ideal: 5, whyApply: 5,
      consentPrivacy: 5, privacy: 5, consentRefund: 5, refund: 5, consentMedia: 5, media: 5
    };
    return map[field] || 1;
  }
  /* data: 신청서 상태 + { photos: {full, face, express} } */
  function stepCheck(step, data, round, rounds) {
    data = data || {};
    if (step === 1) {
      if (!String(data.name || '').trim()) return { ok: false, reason: '이름을 입력해 주세요', field: 'name' };
      if (!normalizePhone(data.phone)) {
        return { ok: false, reason: '휴대폰 번호를 정확히 입력해 주세요 (하이픈 없이 숫자만)', field: 'phone' };
      }
      if (!data.phoneVerified) return { ok: false, reason: '전화번호 인증이 필요해요', field: 'phoneVerified' };
      return { ok: true };
    }
    if (step === 2) {
      if (data.gender !== 'M' && data.gender !== 'F') return { ok: false, reason: '성별을 선택해 주세요', field: 'gender' };
      var range = birthYearRange();
      var by = Number(data.birthYear);
      if (!by || by < range.min || by > range.max) {
        return { ok: false, reason: range.min + '~' + range.max + '년생만 신청할 수 있어요', field: 'birthYear' };
      }
      if (!data.instaFollow) return { ok: false, reason: '누멜티 인스타그램 팔로우를 완료해 주세요', field: 'instaFollow' };
      return { ok: true };
    }
    if (step === 3) {
      if (!data.roundId) return { ok: false, reason: '참가할 날짜를 선택해 주세요', field: 'roundId' };
      var list = rounds || [];
      var hit = null;
      for (var i = 0; i < list.length; i++) if (list[i].id === data.roundId) hit = list[i];
      if (!hit) return { ok: false, reason: '선택한 일정을 찾을 수 없어요', field: 'roundId' };
      if (isClosedNow(hit)) return { ok: false, reason: '마감된 일정이에요. 다른 일정을 골라 주세요', field: 'roundId' };
      var fit = roundAcceptsBirthYear(hit, data.birthYear);
      if (!fit.ok) return { ok: false, reason: fit.reason, field: 'roundId' };
      return { ok: true };
    }
    if (step === 4) {
      var hv = validateHeight(data.height);
      if (!hv.ok) return hv;
      if (!normalizeMbti(data.mbti)) return { ok: false, reason: 'MBTI를 선택해 주세요', field: 'mbti' };
      return { ok: true };
    }
    if (step === 5) {
      var ph = data.photos || {};
      if (!ph.full || !ph.face || !ph.express) return { ok: false, reason: '본인 사진 3장을 모두 올려 주세요', field: 'photos' };
      var iv = validateIdeal(data.ideal);
      if (!iv.ok) return iv;
      var is11 = round && round.type === '11';
      if (!data.privacy) return { ok: false, reason: '개인정보 수집·이용 동의가 필요합니다', field: 'privacy' };
      if (!is11 && !data.refund) return { ok: false, reason: '환불 규정 동의가 필요합니다', field: 'refund' };
      if (is11 && !data.media) return { ok: false, reason: '1:1 촬영은 초상권·2차 편집 동의가 필요합니다', field: 'media' };
      return { ok: true };
    }
    return { ok: true };
  }

  function csvFor(round, apps) {
    var head = ['신청일시', '회차', '번호', '이름', '성별', '나이', '출생연도', '키', '연락처', '전적인증',
      '거주지역', '직업', '한줄소개', '취미', '이상형', '신청이유', 'MBTI', '지인회피', '알레르기', '유입채널',
      '사진', '입금', '확정', '촬영동의'];
    var rows = [head.join(',')];
    appsFor(apps, round ? round.id : null).forEach(function (a) {
      var photos = (a.photoUrls || []).length;
      rows.push([
        String(a.createdAt || '').replace('T', ' ').slice(0, 16), round ? round.title : '',
        a.number == null ? '' : numLabel(a.gender, a.number),
        a.name, a.gender === 'M' ? '남' : '여', a.age, birthYearOf(a.age) || '',
        a.height == null || a.height === '' ? '' : a.height, a.phone, a.phoneVerified ? 'Y' : 'N',
        a.region, a.job, a.intro, a.hobbies, a.ideal, a.whyApply || '', a.mbti || '',
        a.avoidNote || (a.avoidFriends ? 'Y' : 'N'), a.allergies, a.channel,
        photos ? photos + '장' : '',
        a.paid ? 'Y' : 'N', a.confirmed ? 'Y' : 'N', a.consentMedia ? 'Y' : 'N'
      ].map(function (v) {
        var s = String(v == null ? '' : v);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(','));
    });
    return rows.join('\n');
  }

  return {
    STATUS_LABEL: STATUS_LABEL,
    STATUS_ORDER: STATUS_ORDER,
    MBTI_TYPES: MBTI_TYPES,
    AGE_MIN: AGE_MIN, AGE_MAX: AGE_MAX,
    ENTRY_OPEN_MIN: ENTRY_OPEN_MIN,
    DEFAULT_ROUND_MIN: DEFAULT_ROUND_MIN,
    startAt: startAt, entryOpensAt: entryOpensAt, entryPhase: entryPhase,
    endAt: endAt, hasEnded: hasEnded, isClosedNow: isClosedNow, autoClosed: autoClosed, statusLabel: statusLabel,
    appsFor: appsFor, assignedFor: assignedFor, slotApp: slotApp, nextFreeSlot: nextFreeSlot, seatsOf: seatsOf,
    CAP_44: CAP_44, seatsPerGender: seatsPerGender, capOf: capOf, confirmedCount: confirmedCount,
    seatsLeftOf: seatsLeftOf, roundIsFull: roundIsFull, hasStarted: hasStarted, waitMode: waitMode,
    waitLabel: waitLabel, waitInviteText: waitInviteText,
    PAY_DEADLINE_DAYS: PAY_DEADLINE_DAYS, payDeadline: payDeadline, payDeadlineKey: payDeadlineKey,
    payDeadlineLabel: payDeadlineLabel, applyStateLabel: applyStateLabel,
    ACCOUNT: ACCOUNT, accountText: accountText, selectMessage: selectMessage,
    ageStatsFor: ageStatsFor, ageStatTotal: ageStatTotal,
    voteOf: voteOf, votesInRound: votesInRound, chosenBy: chosenBy, matchResult: matchResult, statsFor: statsFor,
    avoidTokens: avoidTokens, avoidConflictsFor: avoidConflictsFor,
    parseMemo: parseMemo, stringifyMemo: stringifyMemo,
    validateApplication: validateApplication, csvFor: csvFor,
    APPLY_STEPS: APPLY_STEPS,
    HEIGHT_MIN: HEIGHT_MIN, HEIGHT_MAX: HEIGHT_MAX, IDEAL_MIN: IDEAL_MIN, IDEAL_MAX: IDEAL_MAX,
    normalizePhone: normalizePhone, formatPhone: formatPhone, toE164: toE164,
    validateHeight: validateHeight, validateIdeal: validateIdeal, idealLength: idealLength,
    roundAcceptsBirthYear: roundAcceptsBirthYear, roundAgeLimitLabel: roundAgeLimitLabel,
    stepForField: stepForField, stepCheck: stepCheck,
    util: {
      iso: iso, uid: uid, newToken: newToken, rand: rand, digits: digits, last4: last4, maskPhone: maskPhone,
      money: money, partnerGender: partnerGender, genderLabel: genderLabel, numLabel: numLabel,
      dateLabel: dateLabel, hm: hm, clone: clone, normalizeMbti: normalizeMbti,
      baseYear: baseYear, birthYearOf: birthYearOf, ageFromBirthYear: ageFromBirthYear,
      birthYearLabel: birthYearLabel, birthYearRange: birthYearRange,
      normalizePhone: normalizePhone, formatPhone: formatPhone, toE164: toE164
    }
  };
})();
