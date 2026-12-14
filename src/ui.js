/* ============================================================
   UI — 화면 조립과 이벤트 (Core · API · QR)
   탭: 소개 · 신청 · 투표·매칭 (+ 운영자: 이메일 로그인 후)
   실제 배포 URL: ?mode=admin · #admin · ?join=공통코드
   ============================================================ */
var UI = (function () {
  'use strict';

  var ENTRY_KEY = 'numelti_entry_v1';
  var NOTICE_KEY = 'numelti_notice_v1';

  /* ---------- 5단계 신청서 초기값 ---------- */
  function newApply() {
    return {
      name: '', phone: '', phoneVerified: false,
      gender: '', birthYear: '', instaFollow: false,
      roundId: '', timeAck: false,
      height: '', mbti: '', region: '', job: '', avoidNote: '', allergies: '', channel: '인스타',
      ideal: '', whyApply: '',
      privacy: false, refund: false, media: false
    };
  }
  function emptyPhoto() { return { url: '', thumb: '', uploading: false, error: '', fallback: false }; }
  function newPhotos() { return { full: emptyPhoto(), face: emptyPhoto(), express: emptyPhoto() }; }

  var view = {
    mode: 'intro',
    tab: '44',
    ready: false, loading: false, loadError: '', busy: '',
    rounds: [], seats: {}, ageStats: [], ageOpen: {},
    waiting: {}, waitReady: false, wait: null,
    applyConfirm: null, applyNoticeAck: false,

    /* 5단계 신청서 상태 */
    apply: newApply(), photo: newPhotos(), applyStep: 1, applyError: '',
    modal: null, photoView: null,
    sms: { sent: false, left: 0, code: '', error: '', sending: false, confirming: false },
    submitting: false, submitted: null,
    adminEmail: '', adminPw: '', adminError: '', adminBusy: false,
    adminRounds: [], adminRoundId: null, adminTab: 'rounds',
    adminApps: [], adminVotes: [], adminInterests: [], adminWait: [],
    roundForm: {}, roundError: '', roundFormMode: 'create', roundFormOpen: false,

    joinCode: '', entryRoundId: '', entryName: '', entryPhone: '',
    entryError: '', entryLoading: false, entry: null,
    memo: {}, votePick: null, resultOpen: false,

    qr: null, printSheet: false, toast: '', msg: null,

    /* 젤라또 머신 → '현재 일정' 시트
       gelatoTurned: 한 번이라도 돌린 기계인가(다시 누르면 바로 열린다)
       gelatoOpen: 시트가 열려 있는가 · gelatoSpinning: 1초 도는 중인가
       gelatoOpening: 방금 열려서 여는 애니메이션을 한 번만 재생하는 표시 */
    gelatoTurned: false, gelatoOpen: false, gelatoSpinning: false, gelatoOpening: false
  };
  var booted = false;

  /* ---------- 유틸 ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { return Core.util.money(n); }
  function hm(d) { return Core.util.hm(d); }
  function timeAdd(t, mins) {
    var p = String(t || '19:00').split(':');
    var total = Number(p[0]) * 60 + Number(p[1] || 0) + mins;
    total = ((total % 1440) + 1440) % 1440;
    var h = Math.floor(total / 60), m = total % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }
  function baseUrl() {
    var href = 'index.html';
    try { href = location.href; } catch (e) {}
    return href.split('#')[0].split('?')[0];
  }
  function joinLink(code) { return baseUrl() + '?join=' + encodeURIComponent(code); }
  function store() {
    try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null; } catch (e) { return null; }
  }
  function readCreds() {
    var s = store();
    if (!s) return null;
    try { var raw = s.getItem(ENTRY_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  function saveCreds(c) {
    var s = store();
    if (!s) return;
    try { s.setItem(ENTRY_KEY, JSON.stringify(c)); } catch (e) {}
  }
  function clearCreds() {
    var s = store();
    if (!s) return;
    try { s.removeItem(ENTRY_KEY); } catch (e) {}
  }
  /* 참가 안내('확인했습니다')는 이 탭(세션)에서 한 번만 보여 준다 */
  function readNoticeAck() {
    var s = store();
    if (!s) return false;
    try { return s.getItem(NOTICE_KEY) === '1'; } catch (e) { return false; }
  }
  function saveNoticeAck() {
    var s = store();
    if (!s) return;
    try { s.setItem(NOTICE_KEY, '1'); } catch (e) {}
  }

  function roundOf(id, list) {
    var arr = list || view.rounds;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }
  function adminRoundOf(id) { return roundOf(id, view.adminRounds); }
  function waitOf(id) {
    for (var i = 0; i < view.adminWait.length; i++) if (view.adminWait[i].id === id) return view.adminWait[i];
    return null;
  }
  /* 대기자에게 보낼 본 신청 링크 (신청서 화면) */
  function applyLink() { return baseUrl() + '#apply'; }
  function appOf(id) {
    for (var i = 0; i < view.adminApps.length; i++) if (view.adminApps[i].id === id) return view.adminApps[i];
    return null;
  }
function seatsFor(round) { return (round && view.seats[round.id]) || { M: 0, F: 0 }; }
  /* 회차별 대기 신청 인원 (공개 집계 숫자 하나) */
  function waitCountOf(roundId) { return Number(view.waiting[roundId] || 0); }
  /* 정원이 찬 다가오는 회차인가 — '대기 신청하기' 버튼 조건 */
  function waitModeFor(round) {
    if (!view.waitReady) return false;
    return Core.waitMode(round, seatsFor(round), new Date());
  }
  /* 정원 / 확정 / 대기 — 한눈에 보이는 숫자 줄 */
  function summaryHtml(cap, confirmed, waiting) {
    return '<div class="seat-summary">' +
      '<span>정원 <b>' + cap + '</b></span>' +
      '<span class="dot">·</span>' +
      '<span>확정 <b>' + confirmed + '</b></span>' +
      (Number(waiting) > 0
        ? '<span class="dot">·</span><span class="wait">' + esc(Core.waitLabel(waiting)) + '</span>'
        : '') +
      '</div>';
  }
  function seatSummary(r) {
    return summaryHtml(Core.capOf(r), Core.confirmedCount(seatsFor(r)), waitCountOf(r.id));
  }
  /* 일정 카드의 '참가자 나이 보기' — 성별 · 출생연도별 확정 인원 */
  function ageStatsOf(roundId, gender) {
    return Core.ageStatsFor(view.ageStats, roundId, gender, new Date());
  }
  function ageText(a) {
    var by = Core.util.birthYearLabel(a.age);
    return by ? by + ' (' + a.age + '세)' : (a.age + '세');
  }

  function statusPill(round) {
    return '<span class="pill ' + esc(round.status) + '">' + esc(Core.STATUS_LABEL[round.status] || round.status) + '</span>';
  }
  function lockLabel(round) {
    if (round.status === 'closed') return '회차 종료';
    if (round.entryLock === 'locked') return '일시 잠금';
    return '입장 허용';
  }

  /* ---------- 라우팅 ----------
     일반 화면: #intro · #apply · #vote · ?join=코드
     운영자 모드: ?mode=admin 또는 #admin 에서만. 해시가 우선. */
  function parseRoute() {
    var search = '', hash = '';
    try { search = location.search || ''; hash = (location.hash || '').replace(/^#\/?/, ''); } catch (e) {}
    var q = {};
    if (search.charAt(0) === '?') {
      search.slice(1).split('&').forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf('='), k = decodeURIComponent(i < 0 ? kv : kv.slice(0, i));
        q[k] = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1));
      });
    }
    if (hash === 'admin') { view.mode = 'admin'; return; }
    if (hash === 'apply') { view.mode = 'apply'; return; }
    if (hash === 'intro') { view.mode = 'intro'; return; }
    if (hash === 'vote' || hash === 'entry' || hash === 'join') { view.mode = 'vote'; return; }
    if (hash) { view.mode = 'intro'; return; }
    if (q.mode === 'admin') { view.mode = 'admin'; return; }
    if (q.join) { view.mode = 'vote'; view.joinCode = String(q.join).toUpperCase(); return; }
    view.mode = 'intro';
  }

  function setHash(mode) {
    var hash = '#' + mode;
    try {
      if (location.hash !== hash) {
        if (typeof history !== 'undefined' && history.replaceState) history.replaceState(null, '', hash);
        else location.hash = hash;
      }
    } catch (e) {}
  }
  function go(mode) {
    /* 다른 화면으로 나가면 '현재 일정' 시트는 닫아 둔다(돌린 기계 상태는 남긴다) */
    if (mode !== 'intro') { view.gelatoOpen = false; view.gelatoOpening = false; }
    view.mode = mode;
    setHash(mode);
    render();
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  /* ---------- 토스트 / 복사 ---------- */
  function toast(msg) {
    view.toast = msg;
    render();
    if (typeof setTimeout !== 'function') return;
    setTimeout(function () {
      view.toast = '';
      /* 모달(문자 인증 등)이 열려 있으면 전체를 다시 그리지 않는다 —
         입력 중인 칸이 사라지기 때문. 토스트 상자만 지운다. */
      var el = document.querySelector('.toast');
      if (el && el.parentNode && el.parentNode.removeChild) {
        try { el.parentNode.removeChild(el); } catch (e) {}
      }
      if (!view.modal) render();
    }, 2600);
  }
  function fallbackCopy(text, done) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      done();
    } catch (e) { toast('자동 복사가 안 돼요. 길게 눌러 복사해 주세요.'); }
  }
  function copy(text, msg) {
    var done = function () { toast(msg || '복사했어요'); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
        return;
      }
    } catch (e) { /* fallback */ }
    fallbackCopy(text, done);
  }
  function confirmOk(msg) {
    try { if (typeof window !== 'undefined' && window.confirm) return window.confirm(msg); } catch (e) {}
    return true;
  }

  /* ---------- 데이터 ---------- */
  async function loadPublic() {
    view.loading = true; view.loadError = '';
    render();
    try {
      var res = await Promise.all([API.listRounds(), API.seatCounts(), API.ageStats(),
        API.waitlistCounts().then(function (c) { return c; }, function () { return null; })]);
      view.rounds = res[0] || [];
      view.seats = res[1] || {};
      view.ageStats = res[2] || [];
      /* 대기 집계 RPC 가 없으면(마이그레이션 SQL 미실행) 대기 버튼 없이 예전처럼 동작한다 */
      view.waiting = res[3] || {};
      view.waitReady = !!res[3];
      view.ready = true;
    } catch (e) {
      view.loadError = e.message || '일정을 불러오지 못했어요.';
    }
    view.loading = false;
    render();
  }

  function normalizeEntry(res) {
    var out = res || { ok: false };
    if (out.ok && out.round && out.app) {
      out.app.roundId = out.round.id;
      out.app.memo = out.app.memo || '';
    }
    return out;
  }

  /* 이름·번호가 틀린 경우는 입장 폼으로 되돌려 다시 칠 수 있게 한다
     (종료·잠금·미배정은 안내 카드로 막는다) */
  function retryableReason(reason) {
    return /입력하신 이름과 번호가 명단에 없어요|휴대폰 번호 뒷 4자리/.test(String(reason || ''));
  }

  async function doLookup(roundId, name, phone) {
    view.entryLoading = true; view.entryError = ''; view.busy = 'entry';
    render();
    try {
      var res = normalizeEntry(await API.lookup(roundId, name, phone));
      if (res.ok) {
        view.entry = res;
        view.memo = Core.parseMemo(res.app.memo);
        saveCreds({ roundId: roundId, name: name, phone: phone });
      } else {
        view.entryError = res.reason || '입장할 수 없어요. 진행자에게 문의해 주세요.';
        view.entry = retryableReason(res.reason) ? null : res;
        if (!view.entry) clearCreds();
      }
    } catch (e) {
      view.entryError = e.message || '입장 정보를 확인하지 못했어요.';
    }
    view.entryLoading = false; view.busy = '';
    render();
  }

  async function reloadEntry() {
    var creds = readCreds();
    if (!creds) return;
    await doLookup(creds.roundId, creds.name, creds.phone);
  }

  async function loadAdmin() {
    if (!API.isSignedIn()) return;
    view.adminBusy = true; view.adminError = '';
    render();
    try {
      view.adminRounds = await API.adminRounds();
      if (!view.adminRounds.length) {
        view.adminRoundId = null; view.adminApps = []; view.adminVotes = []; view.adminInterests = [];
      } else {
        if (!adminRoundOf(view.adminRoundId)) view.adminRoundId = view.adminRounds[0].id;
        await loadAdminRound(view.adminRoundId, true);
      }
    } catch (e) {
      view.adminError = e.message || '운영자 데이터를 불러오지 못했어요.';
      if (e.status === 401) { view.adminError = '로그인이 만료됐어요. 다시 로그인해 주세요.'; }
    }
    view.adminBusy = false;
    render();
  }

  async function loadAdminRound(id, noRender) {
    var res = await Promise.all([
      API.adminApplications(id), API.adminVotes(id), API.adminInterests(id), API.adminWaitlist(id)
    ]);
    view.adminApps = res[0] || [];
    view.adminVotes = res[1] || [];
    view.adminInterests = res[2] || [];
    view.adminWait = res[3] || [];
    if (!noRender) render();
  }

  /* ============================================================
     상단
     ============================================================ */
  function navTabs() {
    var tabs = [['intro', '소개'], ['apply', '신청'], ['vote', '투표·매칭']];
    if (API.isSignedIn() || view.mode === 'admin') tabs.push(['admin', '운영자']);
    return tabs;
  }
  function tabButton(key, label) {
    var on = view.mode === key;
    return '<button type="button" class="' + (on ? 'on' : '') + '" aria-current="' + (on ? 'page' : 'false') +
      '" data-act="mode" data-mode="' + key + '">' + label + '</button>';
  }
  function adminBar() {
    return '<div class="admin-bar">' +
      '<b>ADMIN</b><span class="sep">·</span><span>운영자 모드</span>' +
      '<span class="sep">·</span><button type="button" data-act="mode" data-mode="intro">사이트 보기</button>' +
      (API.isSignedIn()
        ? '<span class="sep">·</span><button type="button" data-act="admin-refresh">새로고침</button>' +
          '<span class="sep">·</span><button type="button" data-act="admin-logout">로그아웃</button>'
        : '') +
      '</div>';
  }
  function headerInner() {
    var html = (view.mode === 'admin') ? adminBar() : '';
    html += '<nav class="tabs">' + navTabs().map(function (t) { return tabButton(t[0], t[1]); }).join('') + '</nav>';
    return html;
  }
  function toastHtml() {
    return view.toast ? '<div class="toast" data-act="toast-close">' + esc(view.toast) + '</div>' : '';
  }
  function foot() {
    return '<div class="foot">누멜티 · 서울대입구 4:4 소개팅 &amp; 1:1 촬영 콘텐츠<br>' +
      '문의 · 카카오톡 @누멜티 · 070-8979-4818<br>' +
      '개인정보는 행사 종료 후 30일 이내 파기됩니다.</div>';
  }
  function loadingCard(text) {
    return '<div class="card center muted">' + esc(text || '불러오는 중…') + '</div>';
  }
  function errorCard(msg) {
    return '<div class="card center"><div class="form-error">' + esc(msg) + '</div>' +
      '<div class="mt16"><button class="btn ghost sm" data-act="reload">다시 시도</button></div></div>';
  }

  /* ============================================================
     소개
     ============================================================ */
  function introView() {
    var html = '<div class="wrap">' + hero() + gelatoSection() + howSection() + whySection() + faqSection() + oneOnOneBand() + foot() + '</div>';
    html += ctaDock();
    return html;
  }
  function hero() {
    var img = (typeof HERO_IMG !== 'undefined' && HERO_IMG) ? HERO_IMG : '';
    return '<section class="hero">' +
      (img ? '<div class="hero-photo"><img src="' + img + '" alt="단백질 쉐이크와 디저트"></div>' : '') +
      '<div class="kicker">서울대입구 4:4 로테이션 소개팅</div>' +
      '<h1>25분씩 네 번,<br><em>마음이 가는 사람</em> 찾기</h1>' +
      '<p class="hero-sub">남자 4명, 여자 4명. 모든 상대와 한 번씩<br>천천히 대화하는 소규모 소개팅이에요.</p>' +
      '<div class="chips">' +
      chip('📍', '서울대입구역 인근') +
      chip('👥', '남자 4 · 여자 4') +
      chip('🧾', '참가비 30,000원') +
      chip('⏱', '2시간') +
      '</div>' +
      '<div class="mt16"><button type="button" class="btn ghost" data-act="intro-apply" data-id="__11__">🎬 유튜브 촬영 1:1 소개팅 무료 신청하기</button></div>' +
      '</section>';
  }
  function chip(icon, text) {
    return '<span class="chip"><span aria-hidden="true">' + icon + '</span>' + esc(text) + '</span>';
  }
  /* ============================================================
     젤라또 머신 → '현재 일정' 시트
     기계를 오른쪽으로 밀거나(24px) 톡 누르면 기계가 1초 돌고,
     그 뒤 일정 목록이 팝업 시트로 열린다. 일정은 본문이 아니라 시트 안에만 산다.
     ============================================================ */
  var GELATO_SWIPE = 24;      /* 이만큼 오른쪽으로 밀면 돌아간다 (px) */
  var GELATO_SPIN_MS = 1000;  /* 기계가 도는 시간 — 이 뒤에 시트가 열린다 */

  function gelatoHint() {
    if (view.gelatoSpinning) return '기계를 돌리는 중…';
    if (view.gelatoTurned) return '<b>현재 일정</b> 다시 보기';
    return '오른쪽으로 밀어서 <b>현재 일정</b> 보기' +
      '<span class="gelato-arrow" aria-hidden="true">→</span>';
  }
  function gelatoSection() {
    var cls = 'gelato-mach' + (view.gelatoSpinning ? ' spinning' : '') + (view.gelatoTurned && !view.gelatoSpinning ? ' turned' : '');
    return '<section class="sec gelato-sec">' +
      '<div class="gelato-card">' +
      '<div class="gelato-kicker">🍨 누멜티 젤라또 머신</div>' +
      '<button type="button" class="' + cls + '" data-act="gelato-turn" data-gelato="1"' +
      ' aria-haspopup="dialog" aria-label="젤라또 기계를 돌려 현재 일정 보기">' + gelatoSvg() + '</button>' +
      '<p class="gelato-hint">' + gelatoHint() + '</p>' +
      '</div></section>';
  }
  /* 통 안의 젤라또(주름 + 크럼블)는 .gm-idle 로 늘 천천히 시계방향으로 돌고,
     사용자가 밀거나 누르면 .gm-boost 가 그 위에 1초 동안 빠른 회전을 더한다.
     두 그룹 모두 translate 로 축을 옮긴 안쪽 g 라 어떤 브라우저에서도 제자리에서 돈다. */
  function gelatoSvg() {
    return '<svg class="gm-svg" viewBox="0 0 240 252" aria-hidden="true" focusable="false">' +
      '<defs>' +
      '<radialGradient id="gmRim" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#8A9094"/><stop offset="88%" stop-color="#8E9498"/><stop offset="91%" stop-color="#5F6569"/><stop offset="94%" stop-color="#F4F7F8"/><stop offset="96.5%" stop-color="#B5BBBF"/><stop offset="98.6%" stop-color="#DFE4E6"/><stop offset="100%" stop-color="#9BA1A5"/></radialGradient>' +
      '<radialGradient id="gmGelato" cx="40%" cy="30%" r="80%"><stop offset="0" stop-color="#FFFEFC"/><stop offset="46%" stop-color="#FCF4E7"/><stop offset="80%" stop-color="#F4E8D4"/><stop offset="100%" stop-color="#E9D9BF"/></radialGradient>' +
      '<radialGradient id="gmHub" cx="34%" cy="26%" r="80%"><stop offset="0" stop-color="#F6F8F9"/><stop offset="30%" stop-color="#D6DBDD"/><stop offset="64%" stop-color="#A6ACB0"/><stop offset="100%" stop-color="#7A8084"/></radialGradient>' +
      '<pattern id="gmBrush" width="3.4" height="3.4" patternUnits="userSpaceOnUse" patternTransform="rotate(-28)"><rect x="0" y="0" width="1.1" height="3.4" fill="#FFFFFF" opacity="0.20"/><rect x="2" y="0" width="0.7" height="3.4" fill="#4E5458" opacity="0.16"/></pattern>' +
      '</defs>' +
      '<ellipse cx="120" cy="243" rx="96" ry="6" fill="#D3BEA5" opacity="0.34"/>' +
      '<circle cx="120" cy="120" r="112" fill="url(#gmRim)"/>' +
      '<circle cx="120" cy="120" r="112" fill="url(#gmBrush)" opacity="0.55"/>' +
      '<circle cx="120" cy="120" r="112" fill="none" stroke="#71777C" stroke-width="1.4" opacity="0.5"/>' +
      '<path d="M10.7 127.6 A109.6 109.6 0 0 1 104.7 11.5" fill="none" stroke="#FFFFFF" stroke-width="2" opacity="0.75" stroke-linecap="round"/>' +
      '<path d="M180.2 209.2 A107.6 107.6 0 0 1 86.7 222.3" fill="none" stroke="#FFFFFF" stroke-width="1.1" opacity="0.45" stroke-linecap="round"/>' +
      '<path d="M228.1 139.1 A109.8 109.8 0 0 1 153.9 224.4" fill="none" stroke="#666C70" stroke-width="2.6" opacity="0.2" stroke-linecap="round"/>' +
      '<circle cx="120" cy="120" r="104" fill="none" stroke="#6E7478" stroke-width="2.4" opacity="0.45"/>' +
      '<circle cx="120" cy="120" r="104" fill="url(#gmGelato)"/>' +
      '<g transform="translate(120 120)"><g class="gm-idle"><g class="gm-boost"><g transform="scale(1.62)">' +
      '<path d="M10.7 -5.4 C11.1 -5 12.4 -3.8 13.1 -2.8 C13.8 -1.8 14.4 -0.5 14.7 0.8 C15 2 15.2 3.5 15 4.9 C14.7 6.2 14.2 7.6 13.5 8.8 C12.8 9.9 11.7 11 10.6 11.7 C9.5 12.5 8.1 13.1 6.8 13.4 C5.5 13.7 4.2 13.7 2.9 13.7 C1.7 13.6 0.4 13.3 -0.7 13 C-1.8 12.7 -2.8 12.3 -3.9 11.9 C-4.9 11.5 -5.9 11.1 -6.8 10.5 C-7.8 10 -8.9 9.5 -9.9 8.9 C-10.9 8.2 -11.9 7.5 -12.9 6.6 C-13.8 5.6 -14.8 4.6 -15.6 3.3 C-16.3 2.1 -16.9 0.6 -17.2 -0.9 C-17.5 -2.4 -17.6 -4.1 -17.3 -5.6 C-17.1 -7.2 -16.4 -8.8 -15.6 -10.1 C-14.7 -11.4 -13.5 -12.7 -12.2 -13.6 C-11 -14.5 -9.4 -15.2 -8 -15.6 C-6.5 -16 -4.9 -16.1 -3.4 -16.1 C-2 -16.1 -0.5 -15.8 0.8 -15.5 C2.2 -15.2 3.6 -14.7 4.6 -14.3 C5.6 -13.9 6.4 -13.5 6.8 -13.3" fill="none" stroke="#E0C9A6" stroke-width="2.4" stroke-linecap="round" opacity="0.3"/><path d="M20.5 10.9 C19.6 11.5 17 13.3 15.3 14.3 C13.7 15.4 12.3 16.2 10.7 17.2 C9.2 18.2 7.9 19.3 6.2 20.3 C4.6 21.3 2.8 22.5 0.8 23.2 C-1.2 23.8 -3.5 24.4 -5.6 24.2 C-7.7 24 -10 23.3 -11.7 22.1 C-13.5 20.9 -15 19 -16 17.2 C-17 15.3 -17.4 13 -17.8 11.1 C-18.1 9.1 -17.9 7.2 -17.9 5.5 C-18 3.7 -17.9 2.3 -18 0.6 C-18.1 -1 -18.4 -2.5 -18.5 -4.3 C-18.6 -6 -18.8 -8 -18.5 -9.8 C-18.2 -11.7 -17.6 -13.8 -16.5 -15.4 C-15.4 -17 -13.8 -18.5 -12.1 -19.3 C-10.3 -20.1 -8.1 -20.4 -6.2 -20.3 C-4.3 -20.2 -2.3 -19.4 -0.7 -18.7 C1 -18 2.4 -16.9 3.7 -16.1 C5.1 -15.3 6.1 -14.5 7.4 -13.9 C8.7 -13.3 10.3 -12.7 11.4 -12.2 C12.5 -11.8 13.6 -11.2 14.1 -11" fill="none" stroke="#E0C9A6" stroke-width="3.5" stroke-linecap="round" opacity="0.3"/><path d="M14.4 -34 C15.8 -33.2 20.4 -31.2 22.8 -29.2 C25.2 -27.1 27.4 -24.5 28.9 -21.8 C30.5 -19.1 31.6 -16 32.3 -13 C33 -10.1 33.1 -7 33 -4.1 C32.9 -1.1 32.3 1.7 31.6 4.4 C30.9 7.2 29.9 9.7 28.8 12.2 C27.7 14.7 26.4 17.1 24.9 19.4 C23.3 21.7 21.6 24 19.7 26.1 C17.7 28.2 15.4 30.2 12.9 31.9 C10.3 33.5 7.5 35.1 4.4 36 C1.4 37 -2 37.6 -5.3 37.6 C-8.6 37.5 -12.1 37 -15.2 35.8 C-18.3 34.7 -21.4 32.9 -24 30.7 C-26.5 28.6 -28.8 25.8 -30.5 23 C-32.2 20.2 -33.4 16.9 -34.1 13.8 C-34.8 10.7 -35 7.4 -34.9 4.3 C-34.8 1.2 -34.3 -1.8 -33.5 -4.7 C-32.8 -7.6 -31.8 -10.3 -30.6 -13 C-29.4 -15.6 -28 -18.2 -26.4 -20.6 C-24.8 -23.1 -23 -25.5 -20.8 -27.6 C-18.7 -29.8 -16.3 -32 -13.6 -33.7 C-10.9 -35.4 -6.6 -37.1 -4.7 -38 C-2.7 -38.8 -2.5 -38.6 -2 -38.7" fill="none" stroke="#E0C9A6" stroke-width="3.4" stroke-linecap="round" opacity="0.3"/><path d="M18.1 35.5 C16.4 36 11.5 37.5 8.2 38.4 C4.8 39.3 1.5 40.2 -2.1 40.7 C-5.7 41.1 -9.6 41.6 -13.4 41.1 C-17.1 40.7 -21.2 39.7 -24.6 37.9 C-28 36.1 -31.3 33.3 -33.6 30.3 C-35.9 27.2 -37.6 23.3 -38.6 19.7 C-39.5 16 -39.6 12 -39.4 8.4 C-39.3 4.8 -38.5 1.3 -37.9 -2 C-37.2 -5.3 -36.4 -8.4 -35.5 -11.5 C-34.7 -14.7 -33.9 -18 -32.6 -21.2 C-31.3 -24.4 -29.8 -27.8 -27.7 -30.7 C-25.5 -33.6 -22.8 -36.6 -19.6 -38.6 C-16.5 -40.5 -12.6 -41.9 -9 -42.4 C-5.4 -42.9 -1.3 -42.3 2.2 -41.3 C5.6 -40.4 9 -38.4 11.9 -36.5 C14.8 -34.7 17.2 -32.3 19.6 -30.2 C22 -28.1 24.1 -26 26.4 -23.7 C28.6 -21.5 30.9 -19.3 32.9 -16.8 C34.9 -14.3 37.4 -10.2 38.3 -8.8" fill="none" stroke="#E0C9A6" stroke-width="3.8" stroke-linecap="round" opacity="0.3"/><path d="M46.2 -14.1 C46.7 -12.1 48.5 -6 49 -1.7 C49.5 2.5 49.6 7 49.1 11.3 C48.6 15.7 47.6 20.2 45.9 24.4 C44.3 28.6 42 32.9 39.2 36.5 C36.3 40.2 32.8 43.6 28.9 46.3 C25.1 48.9 20.5 51.1 16 52.5 C11.5 53.8 6.6 54.4 1.9 54.3 C-2.8 54.2 -7.6 53.3 -12 51.8 C-16.3 50.4 -20.6 48.2 -24.3 45.7 C-28 43.2 -31.4 40.1 -34.4 36.9 C-37.3 33.6 -39.9 30 -42 26.3 C-44.2 22.5 -46 18.6 -47.3 14.5 C-48.7 10.4 -49.7 6.1 -50.2 1.8 C-50.6 -2.6 -50.7 -7.1 -50.2 -11.6 C-49.7 -16 -48.6 -20.7 -46.9 -25 C-45.2 -29.2 -42.9 -33.6 -40 -37.3 C-37.1 -41 -33.5 -44.5 -29.5 -47.2 C-25.6 -50 -21 -52.2 -16.4 -53.6 C-11.8 -54.9 -6.7 -55.6 -1.9 -55.5 C2.8 -55.4 7.9 -54.3 12.2 -53 C16.6 -51.6 22.1 -48.2 24.1 -47.2" fill="none" stroke="#E0C9A6" stroke-width="2.9" stroke-linecap="round" opacity="0.2"/><path d="M-27 13.8 C-27.7 12.6 -30.4 9.1 -30.9 6.6 C-31.4 4 -30.8 0.9 -29.9 -1.6 C-29.1 -4.1 -27.2 -6.3 -25.9 -8.4 C-24.5 -10.5 -23 -12.1 -21.8 -14.1 C-20.5 -16.2 -19.8 -18.3 -18.4 -20.5 C-17.1 -22.6 -15.7 -25.3 -13.8 -27 C-11.8 -28.8 -9.1 -30.4 -6.6 -30.9 C-4 -31.4 -0.9 -30.8 1.6 -29.9 C4.1 -29.1 6.3 -27.2 8.4 -25.9 C10.5 -24.5 12.1 -23 14.1 -21.8 C16.2 -20.5 18.3 -19.8 20.5 -18.4 C22.6 -17.1 25.3 -15.7 27 -13.8 C28.8 -11.8 30.4 -9.1 30.9 -6.6 C31.4 -4 30.8 -0.9 29.9 1.6 C29.1 4.1 27.2 6.3 25.9 8.4 C24.5 10.5 22.6 12.9 21.8 14.1 C20.9 15.4 21 15.5 20.9 15.7" fill="none" stroke="#E0C9A6" stroke-width="2.2" stroke-linecap="round" opacity="0.2"/><path d="M-38.9 -25.3 C-37.4 -26.6 -32.9 -30.7 -29.8 -33.1 C-26.6 -35.4 -23.4 -37.4 -20 -39.2 C-16.6 -41.1 -13.2 -42.9 -9.4 -44.3 C-5.7 -45.7 -1.6 -47 2.5 -47.5 C6.6 -47.9 11.2 -48 15.3 -47 C19.4 -46.1 23.7 -44.3 27.2 -41.9 C30.7 -39.5 33.8 -36 36.2 -32.6 C38.5 -29.1 40.1 -25 41.3 -21.1 C42.6 -17.2 43.1 -13.1 43.5 -9.3 C44 -5.4 44 -1.6 44 2.3 C43.9 6.2 43.8 10.1 43.1 14 C42.4 17.9 41.5 22.1 39.9 25.9 C38.2 29.7 36 33.7 33.1 36.8 C30.2 39.9 26.5 42.7 22.7 44.5 C18.8 46.3 14.3 47.3 10.1 47.6 C5.9 47.9 0.2 46.7 -2.4 46.3 C-5 46 -5.1 45.6 -5.6 45.5" fill="none" stroke="#E0C9A6" stroke-width="2.5" stroke-linecap="round" opacity="0.2"/><path d="M-14.6 -6.2 C-14.2 -6.7 -12.9 -8.3 -12.1 -9.5 C-11.3 -10.6 -10.6 -11.7 -9.7 -12.9 C-8.8 -14.1 -7.9 -15.4 -6.7 -16.5 C-5.4 -17.5 -3.9 -18.6 -2.3 -19.1 C-0.8 -19.6 1.1 -19.8 2.7 -19.5 C4.4 -19.3 6.1 -18.4 7.4 -17.4 C8.7 -16.4 9.8 -15 10.7 -13.6 C11.5 -12.3 12 -10.8 12.6 -9.5 C13.2 -8.2 13.7 -7 14.2 -5.8 C14.8 -4.5 15.5 -3.3 16 -2 C16.6 -0.6 17.3 0.9 17.6 2.5 C17.9 4.1 18.1 5.9 17.7 7.5 C17.4 9.1 16.6 10.9 15.5 12.1 C14.5 13.4 12.3 14.5 11.4 15.1 C10.5 15.7 10.3 15.5 10.1 15.5" fill="none" stroke="#E0C9A6" stroke-width="2" stroke-linecap="round" opacity="0.2"/>' +
      '<path d="M8.2 -4.7 C8.5 -4.5 9.5 -3.7 10.1 -3.1 C10.7 -2.4 11.4 -1.7 11.8 -0.8 C12.3 0 12.7 1 12.8 2 C13 3 13 4.2 12.9 5.2 C12.7 6.2 12.3 7.3 11.7 8.2 C11.1 9.1 10.4 9.9 9.5 10.6 C8.7 11.2 7.6 11.7 6.7 12 C5.7 12.3 4.6 12.4 3.6 12.4 C2.6 12.4 1.5 12.2 0.6 12 C-0.3 11.8 -1.1 11.4 -2 11.1 C-2.8 10.7 -3.5 10.3 -4.2 9.9 C-4.9 9.5 -5.6 9.1 -6.3 8.7 C-7 8.3 -7.7 7.8 -8.4 7.3 C-9.2 6.8 -9.9 6.3 -10.7 5.7 C-11.4 5 -12.2 4.3 -12.8 3.4 C-13.4 2.6 -14.1 1.6 -14.5 0.5 C-14.9 -0.6 -15.2 -1.8 -15.3 -3 C-15.4 -4.2 -15.3 -5.5 -15 -6.7 C-14.7 -7.9 -14.1 -9.1 -13.4 -10.1 C-12.7 -11.1 -11.7 -12 -10.7 -12.7 C-9.7 -13.4 -8.5 -14 -7.3 -14.3 C-6.1 -14.7 -4.9 -14.8 -3.7 -14.8 C-2.5 -14.8 -1.3 -14.6 -0.3 -14.3 C0.8 -14.1 1.9 -13.7 2.8 -13.3 C3.8 -12.9 4.9 -12.3 5.6 -11.9 C6.2 -11.6 6.4 -11.5 6.6 -11.4" fill="none" stroke="#FFFDF8" stroke-width="3.4" stroke-linecap="round" opacity="0.7"/><path d="M19.5 9.1 C18.8 9.6 16.6 11.1 15.2 11.9 C13.8 12.7 12.4 13.2 11.2 13.8 C9.9 14.4 8.8 15 7.6 15.7 C6.5 16.3 5.4 17.2 4.1 17.9 C2.9 18.6 1.5 19.5 0 20.1 C-1.5 20.6 -3.2 21.1 -4.9 21.1 C-6.5 21.1 -8.3 20.8 -9.8 20.1 C-11.2 19.3 -12.6 18.1 -13.6 16.8 C-14.6 15.5 -15.2 13.8 -15.6 12.2 C-16 10.6 -16 8.9 -15.9 7.4 C-15.9 5.9 -15.6 4.6 -15.5 3.3 C-15.3 2 -15.2 0.9 -15.2 -0.3 C-15.2 -1.5 -15.3 -2.6 -15.4 -3.8 C-15.4 -5.1 -15.7 -6.5 -15.6 -7.9 C-15.4 -9.3 -15.2 -11 -14.7 -12.3 C-14.1 -13.7 -13.2 -15.1 -12.1 -16 C-11 -17 -9.5 -17.7 -8 -18 C-6.6 -18.3 -4.9 -18.1 -3.5 -17.8 C-2 -17.4 -0.6 -16.6 0.6 -15.9 C1.7 -15.2 2.7 -14.2 3.6 -13.5 C4.5 -12.7 5.2 -12 6.1 -11.5 C7 -10.9 7.8 -10.6 8.8 -10.1 C9.8 -9.6 11.4 -9 12 -8.7 C12.6 -8.5 12.2 -8.6 12.3 -8.6" fill="none" stroke="#FFFDF8" stroke-width="5" stroke-linecap="round" opacity="0.8"/><path d="M11.6 -31.9 C12.8 -31.4 16.6 -30.3 18.8 -29 C21 -27.6 23.1 -25.9 24.8 -23.9 C26.4 -22 27.9 -19.7 28.9 -17.4 C29.9 -15 30.5 -12.5 30.9 -10 C31.2 -7.6 31.2 -5.1 31 -2.7 C30.8 -0.3 30.2 2 29.5 4.2 C28.9 6.3 28 8.4 27 10.4 C26.1 12.4 25 14.2 23.8 16.1 C22.6 17.9 21.3 19.6 19.9 21.3 C18.4 23 16.9 24.6 15.1 26.1 C13.3 27.6 11.4 29.1 9.3 30.3 C7.1 31.5 4.8 32.6 2.3 33.3 C-0.1 34 -2.8 34.4 -5.5 34.5 C-8.1 34.5 -10.9 34.1 -13.5 33.4 C-16.1 32.6 -18.7 31.4 -20.9 29.9 C-23.2 28.4 -25.3 26.4 -26.9 24.3 C-28.6 22.1 -30 19.7 -31 17.2 C-32 14.7 -32.6 12 -32.9 9.4 C-33.2 6.8 -33 4.2 -32.7 1.7 C-32.5 -0.8 -31.8 -3.2 -31.1 -5.5 C-30.4 -7.8 -29.4 -9.9 -28.3 -12 C-27.3 -14.1 -26.1 -16.1 -24.8 -18 C-23.5 -19.9 -22 -21.8 -20.4 -23.5 C-18.8 -25.3 -17.1 -27 -15.2 -28.5 C-13.2 -30.1 -11.1 -31.5 -8.8 -32.7 C-6.4 -33.9 -2.7 -35 -1.2 -35.5 C0.2 -36 -0.2 -35.7 -0 -35.8" fill="none" stroke="#FFFDF8" stroke-width="4.8" stroke-linecap="round" opacity="0.7"/><path d="M18.8 32.6 C17.5 33 13.3 34.1 10.6 34.7 C7.9 35.3 5.3 35.9 2.5 36.3 C-0.2 36.8 -3 37.4 -5.9 37.5 C-8.9 37.7 -12 37.8 -15.1 37.3 C-18.1 36.7 -21.3 35.8 -24.1 34.4 C-26.8 32.9 -29.5 30.8 -31.5 28.4 C-33.5 26 -35.1 22.9 -36.1 20 C-37 17 -37.3 13.7 -37.4 10.7 C-37.4 7.7 -36.8 4.7 -36.3 1.9 C-35.7 -0.9 -34.8 -3.5 -34.1 -6 C-33.3 -8.6 -32.5 -10.9 -31.6 -13.4 C-30.8 -15.9 -30 -18.4 -28.9 -21 C-27.7 -23.5 -26.5 -26.2 -24.8 -28.5 C-23.1 -30.9 -21.1 -33.3 -18.7 -35.1 C-16.3 -36.9 -13.4 -38.4 -10.5 -39.2 C-7.6 -39.9 -4.3 -40.1 -1.4 -39.7 C1.6 -39.4 4.6 -38.2 7.2 -36.9 C9.8 -35.6 12.1 -33.8 14.2 -32 C16.4 -30.2 18.1 -28.2 19.9 -26.4 C21.6 -24.5 23.2 -22.7 24.8 -20.8 C26.5 -19 28.2 -17.2 29.8 -15.2 C31.4 -13.1 33.4 -10.1 34.4 -8.6 C35.4 -7.1 35.4 -6.7 35.6 -6.3" fill="none" stroke="#FFFDF8" stroke-width="5.4" stroke-linecap="round" opacity="0.6"/><path d="M43.3 -15.7 C43.7 -14.1 45.3 -9.1 45.9 -5.6 C46.4 -2.2 46.7 1.4 46.7 4.9 C46.6 8.5 46.3 12.1 45.5 15.7 C44.7 19.2 43.6 22.9 42 26.2 C40.4 29.6 38.4 33 36 36 C33.6 39 30.7 41.8 27.5 44.1 C24.4 46.4 20.8 48.3 17.1 49.7 C13.4 51 9.4 51.9 5.5 52.2 C1.6 52.5 -2.5 52.2 -6.3 51.5 C-10.1 50.8 -13.9 49.4 -17.4 47.8 C-20.8 46.1 -24.1 43.9 -27 41.6 C-29.9 39.2 -32.5 36.5 -34.8 33.6 C-37.1 30.8 -39.1 27.6 -40.7 24.5 C-42.4 21.3 -43.8 18 -44.8 14.6 C-45.9 11.2 -46.7 7.7 -47.2 4.1 C-47.7 0.6 -47.9 -3.1 -47.7 -6.7 C-47.6 -10.4 -47.1 -14.1 -46.2 -17.7 C-45.2 -21.3 -43.9 -25 -42.2 -28.5 C-40.4 -31.9 -38.2 -35.3 -35.6 -38.2 C-33 -41.1 -29.9 -43.9 -26.6 -46.1 C-23.3 -48.3 -19.5 -50.1 -15.7 -51.4 C-11.9 -52.6 -7.7 -53.3 -3.7 -53.4 C0.3 -53.6 4.4 -53.1 8.3 -52.2 C12.1 -51.3 16.5 -49.3 19.4 -48 C22.3 -46.7 24.5 -44.8 25.5 -44.2" fill="none" stroke="#FFFDF8" stroke-width="4.2" stroke-linecap="round" opacity="0.5"/><path d="M-23.8 13.7 C-24.5 12.9 -27.2 10.6 -28.2 8.6 C-29.1 6.7 -29.6 4.2 -29.5 2.1 C-29.3 -0.1 -28.3 -2.4 -27.3 -4.3 C-26.3 -6.3 -24.7 -7.9 -23.4 -9.5 C-22.2 -11.1 -20.9 -12.3 -19.8 -13.9 C-18.7 -15.4 -18 -17.1 -16.9 -18.8 C-15.8 -20.5 -14.9 -22.6 -13.4 -24.2 C-12 -25.8 -10.1 -27.5 -8.1 -28.4 C-6.2 -29.3 -3.7 -29.7 -1.5 -29.4 C0.6 -29.2 2.9 -28.1 4.8 -27.1 C6.7 -26 8.2 -24.4 9.8 -23.1 C11.4 -21.9 12.7 -20.7 14.2 -19.6 C15.8 -18.5 17.5 -17.8 19.2 -16.7 C20.9 -15.6 23 -14.6 24.6 -13.1 C26.2 -11.6 27.8 -9.7 28.6 -7.7 C29.4 -5.7 29.7 -3.2 29.4 -1 C29.1 1.1 27.9 3.3 26.8 5.2 C25.7 7.1 24.1 8.6 22.8 10.2 C21.6 11.7 20 13.7 19.3 14.6 C18.7 15.5 18.8 15.5 18.7 15.7" fill="none" stroke="#FFFDF8" stroke-width="3.2" stroke-linecap="round" opacity="0.4"/><path d="M-39.4 -22.8 C-38.2 -23.9 -34.5 -27.7 -31.8 -29.7 C-29.2 -31.7 -26.4 -33.4 -23.6 -35 C-20.8 -36.6 -18 -38 -15.1 -39.3 C-12.2 -40.6 -9.2 -41.9 -6 -42.9 C-2.9 -43.9 0.5 -44.8 3.9 -45.1 C7.4 -45.4 11.1 -45.4 14.5 -44.8 C18 -44.1 21.6 -42.9 24.7 -41.1 C27.8 -39.4 30.7 -36.9 33 -34.2 C35.3 -31.5 37.2 -28.2 38.6 -25 C39.9 -21.8 40.7 -18.4 41.3 -15 C41.9 -11.7 42 -8.4 42.1 -5.2 C42.2 -1.9 42 1.2 41.8 4.4 C41.5 7.6 41.2 10.8 40.6 14 C40 17.2 39.2 20.6 38 23.7 C36.7 26.9 35.1 30.2 33 33 C30.9 35.8 28.3 38.6 25.4 40.6 C22.5 42.6 19 44.2 15.5 45.2 C12.1 46.1 8.3 46.3 4.9 46.2 C1.4 46 -3.3 44.6 -5.4 44.1 C-7.5 43.6 -7.3 43.4 -7.6 43.3" fill="none" stroke="#FFFDF8" stroke-width="3.6" stroke-linecap="round" opacity="0.4"/><path d="M-14 -5.1 C-13.6 -5.5 -12.4 -6.8 -11.7 -7.6 C-11 -8.4 -10.3 -9.2 -9.7 -10 C-9 -10.9 -8.4 -11.8 -7.6 -12.7 C-6.8 -13.6 -6 -14.6 -5 -15.4 C-4 -16.2 -2.8 -17.1 -1.5 -17.5 C-0.3 -17.9 1.2 -18.1 2.5 -18 C3.9 -17.9 5.3 -17.4 6.4 -16.7 C7.5 -16 8.5 -14.9 9.3 -13.8 C10.1 -12.8 10.6 -11.5 11.1 -10.4 C11.6 -9.2 11.9 -8.1 12.2 -7 C12.6 -6 12.8 -5 13.2 -4 C13.6 -3 14.1 -2.1 14.5 -1 C14.9 0.1 15.4 1.2 15.7 2.5 C15.9 3.7 16.2 5.2 16 6.5 C15.9 7.8 15.5 9.2 14.8 10.4 C14.2 11.5 13.1 12.6 12.1 13.4 C11 14.1 9.1 14.6 8.5 14.8" fill="none" stroke="#FFFDF8" stroke-width="2.8" stroke-linecap="round" opacity="0.4"/>' +
      '<path d="M28.7 14 C28.6 14.5 29.3 14.9 28.8 15.3 C28.3 15.6 26.7 16.2 25.7 16.2 C24.8 16.2 23.5 15.7 23 15.3 C22.4 14.8 22.4 14 22.4 13.4 C22.5 12.8 22.6 12.1 23.3 11.7 C24 11.2 25.7 10.7 26.7 10.7 C27.7 10.7 29 11.4 29.4 11.9 C29.7 12.5 28.8 13.4 28.7 14 Z" fill="#96653A" opacity="0.8"/><ellipse cx="25.3" cy="12.6" rx="1.4" ry="0.9" fill="#E3BD8C" opacity="0.42"/><path d="M20.4 46.9 C20.6 47.5 20.6 48.4 20.1 49.1 C19.6 49.8 18.4 50.9 17.6 51.1 C16.9 51.4 15.9 51.1 15.5 50.6 C15.1 50.1 15.1 48.9 15.1 48.1 C15.1 47.3 15 46.5 15.5 45.7 C16.1 45 17.9 43.8 18.4 43.7 C19 43.7 18.8 45 19.1 45.5 C19.5 46.1 20.2 46.3 20.4 46.9 Z" fill="#B8834C" opacity="0.8"/><ellipse cx="16.9" cy="46.4" rx="1.5" ry="1" fill="#E3BD8C" opacity="0.42"/><path d="M-53.9 -12.1 C-53.8 -11.7 -54.9 -11.4 -55.6 -11.1 C-56.2 -10.9 -57.2 -10.4 -57.9 -10.5 C-58.7 -10.7 -60.1 -11.8 -60 -12.3 C-59.9 -12.8 -58.2 -13.3 -57.5 -13.5 C-56.8 -13.7 -56.4 -13.7 -55.8 -13.4 C-55.2 -13.2 -53.9 -12.5 -53.9 -12.1 Z" fill="#BE8B54" opacity="0.9"/><ellipse cx="-57.5" cy="-12.9" rx="1.2" ry="0.6" fill="#E3BD8C" opacity="0.42"/><path d="M-13.5 53.7 C-13.8 54.9 -16.3 57.4 -17.6 57.7 C-18.9 58 -20.8 56.2 -21.4 55.5 C-21.9 54.7 -21.8 53.9 -20.9 53.1 C-19.9 52.3 -16.9 50.5 -15.7 50.6 C-14.4 50.7 -13.2 52.5 -13.5 53.7 Z" fill="#B8834C" opacity="0.9"/><path d="M26.8 -2.6 C26.9 -2.2 27 -1.6 26.5 -1.1 C26.1 -0.6 24.9 0.3 24.2 0.3 C23.5 0.3 22.7 -0.4 22.3 -0.9 C21.9 -1.4 21.6 -2.2 21.6 -2.6 C21.6 -3.1 21.8 -3.4 22.2 -3.7 C22.5 -4 23 -4.6 23.7 -4.5 C24.4 -4.5 25.9 -3.9 26.5 -3.5 C27 -3.2 26.8 -3 26.8 -2.6 Z" fill="#96653A" opacity="0.9"/><ellipse cx="23.6" cy="-3" rx="1.4" ry="0.7" fill="#E3BD8C" opacity="0.42"/><path d="M2.3 -24.7 C2.3 -24.3 2 -24 1.4 -23.8 C0.7 -23.6 -1.2 -23.4 -1.8 -23.4 C-2.4 -23.4 -2.2 -23.6 -2.5 -24 C-2.7 -24.4 -3.3 -25.3 -3.2 -25.8 C-3 -26.3 -2.5 -27 -1.6 -27.1 C-0.8 -27.2 1.2 -26.9 1.9 -26.5 C2.5 -26.1 2.4 -25.2 2.3 -24.7 Z" fill="#B8834C" opacity="0.9"/><ellipse cx="-1.1" cy="-25.9" rx="1.3" ry="0.6" fill="#E3BD8C" opacity="0.42"/><path d="M-1.4 -44.1 C-1.5 -43.4 -1.5 -42.9 -1.8 -42.4 C-2.1 -42 -2.8 -41.2 -3.4 -41.2 C-4 -41.1 -4.8 -41.9 -5.4 -42.3 C-5.9 -42.7 -6.5 -43 -6.8 -43.6 C-7.1 -44.2 -7.9 -45.5 -7.3 -45.9 C-6.8 -46.4 -4.5 -46.3 -3.5 -46.4 C-2.6 -46.4 -1.9 -46.8 -1.6 -46.4 C-1.2 -46 -1.4 -44.7 -1.4 -44.1 Z" fill="#96653A" opacity="1"/><path d="M-34.9 1.6 C-35.1 2.6 -35.9 3.9 -37 4.5 C-38.1 5 -40.7 5.3 -41.3 5 C-42 4.6 -41.4 3.1 -41.1 2.1 C-40.9 1.2 -40.7 -0.3 -39.9 -0.9 C-39 -1.5 -36.7 -1.7 -35.8 -1.3 C-35 -0.9 -34.7 0.6 -34.9 1.6 Z" fill="#A9713D" opacity="0.9"/><path d="M15.3 -29.3 C15.2 -28.4 13.2 -26.8 12.2 -26.7 C11.2 -26.5 9.8 -27.7 9.4 -28.5 C9.1 -29.4 9.4 -31.1 9.9 -31.7 C10.5 -32.3 11.8 -32.6 12.7 -32.2 C13.6 -31.8 15.3 -30.3 15.3 -29.3 Z" fill="#BE8B54" opacity="0.8"/><ellipse cx="10.9" cy="-30.9" rx="1.6" ry="0.9" fill="#E3BD8C" opacity="0.42"/><path d="M20.2 22.4 C20.3 23 20.3 23.7 19.6 23.9 C18.9 24.1 16.5 24.2 15.9 23.8 C15.3 23.3 15.6 21.6 16 21.1 C16.5 20.5 18.1 20.3 18.8 20.5 C19.4 20.8 20 21.9 20.2 22.4 Z" fill="#A87C46" opacity="0.8"/><ellipse cx="17.3" cy="21.5" rx="1.2" ry="0.6" fill="#E3BD8C" opacity="0.42"/><path d="M-25.1 -3.9 C-25.1 -2.9 -24.9 -1.2 -25.6 -0.4 C-26.3 0.3 -28.2 0.8 -29.4 0.5 C-30.5 0.1 -31.7 -1.5 -32.5 -2.3 C-33.2 -3.1 -34.2 -3.3 -33.7 -4.1 C-33.1 -4.9 -30.4 -6.7 -29.1 -7.1 C-27.8 -7.5 -26.4 -6.9 -25.7 -6.3 C-25.1 -5.8 -25.1 -4.8 -25.1 -3.9 Z" fill="#A87C46" opacity="0.8"/><path d="M15.7 53.1 C15.8 53.5 15.5 54.1 15.1 54.4 C14.8 54.8 14.1 55.1 13.5 55.1 C13 55 12.3 54.6 11.9 54.2 C11.6 53.8 11.3 53 11.5 52.7 C11.8 52.4 12.9 52.4 13.4 52.3 C13.9 52.3 14.2 52.3 14.6 52.4 C14.9 52.5 15.6 52.8 15.7 53.1 Z" fill="#BE8B54" opacity="0.9"/><path d="M-19.5 40.8 C-19.6 41.5 -19.5 41.8 -20.3 42.1 C-21.1 42.4 -23.6 42.7 -24.2 42.5 C-24.8 42.2 -24.3 41.1 -23.9 40.4 C-23.6 39.7 -23.1 38.8 -22.4 38.4 C-21.7 37.9 -20.5 37.4 -20 37.8 C-19.5 38.2 -19.4 40 -19.5 40.8 Z" fill="#8B5B31" opacity="0.9"/><path d="M47.7 19.8 C47.8 20.4 47.8 20.9 46.8 21.4 C45.7 21.9 42.8 22.6 41.4 22.7 C40 22.7 38.5 22.1 38.1 21.6 C37.6 21.1 38.5 20.1 38.7 19.5 C38.8 18.8 38.5 18.2 39.1 17.8 C39.6 17.4 40.8 17.1 42 17.1 C43.2 17 45.6 17.2 46.5 17.7 C47.5 18.1 47.7 19.1 47.7 19.8 Z" fill="#A9713D" opacity="0.9"/><path d="M-1.5 55 C-1.6 55.6 -3.2 56.5 -3.9 56.9 C-4.6 57.2 -5 57.5 -5.7 57.2 C-6.4 57 -7.7 56.1 -7.9 55.4 C-8 54.8 -7.4 53.6 -6.6 53.3 C-5.8 52.9 -4.1 53 -3.2 53.3 C-2.4 53.6 -1.4 54.4 -1.5 55 Z" fill="#8B5B31" opacity="0.8"/><path d="M22.1 -30.2 C22 -29.8 21.1 -29.2 20.7 -28.9 C20.4 -28.6 20.2 -28.3 19.8 -28.2 C19.4 -28.1 18.6 -28.1 18.2 -28.4 C17.8 -28.7 17.3 -29.6 17.4 -30 C17.5 -30.5 18.2 -30.9 18.6 -31.3 C18.9 -31.6 19 -31.9 19.5 -32 C19.9 -32 20.9 -31.7 21.3 -31.4 C21.8 -31.1 22.2 -30.6 22.1 -30.2 Z" fill="#B8834C" opacity="0.8"/><path d="M-19.8 -14.3 C-19.8 -13.4 -20.4 -12.1 -21.3 -12 C-22.1 -11.9 -24.4 -13 -25 -13.7 C-25.6 -14.4 -25.7 -15.5 -25 -16.1 C-24.4 -16.7 -22 -17.7 -21.1 -17.4 C-20.3 -17.1 -19.8 -15.2 -19.8 -14.3 Z" fill="#BE8B54" opacity="0.9"/><path d="M4.5 17.5 C4.6 18.3 4.3 18.7 3.6 19 C3 19.3 1.6 19.5 0.6 19.4 C-0.3 19.4 -1.9 19.4 -2.2 18.7 C-2.5 18 -1.5 16.2 -1 15.4 C-0.4 14.6 0.5 13.8 1.2 13.7 C1.8 13.5 2.5 13.7 3.1 14.3 C3.7 15 4.4 16.8 4.5 17.5 Z" fill="#A87C46" opacity="0.8"/><ellipse cx="0.6" cy="15.7" rx="1.6" ry="1.1" fill="#E3BD8C" opacity="0.42"/><path d="M-23.8 -42.9 C-23.7 -42.6 -24.3 -41.9 -24.8 -41.8 C-25.3 -41.7 -26.3 -42 -26.6 -42.3 C-26.9 -42.6 -26.7 -43.2 -26.5 -43.5 C-26.2 -43.8 -25.3 -44 -24.9 -43.9 C-24.5 -43.8 -23.8 -43.3 -23.8 -42.9 Z" fill="#A9713D" opacity="0.9"/><ellipse cx="-25.5" cy="-43.3" rx="0.6" ry="0.3" fill="#E3BD8C" opacity="0.42"/><path d="M-6.5 -51.5 C-6.5 -50.9 -8.1 -49.8 -8.9 -49.6 C-9.6 -49.4 -10.4 -49.8 -10.9 -50.4 C-11.5 -51 -12.4 -52.5 -12 -53 C-11.6 -53.5 -9.5 -53.8 -8.6 -53.5 C-7.7 -53.3 -6.4 -52.2 -6.5 -51.5 Z" fill="#8B5B31" opacity="0.9"/><path d="M22.7 -52.7 C22.9 -51.8 21 -51.8 19.8 -51.5 C18.6 -51.2 16.4 -50.4 15.6 -50.9 C14.8 -51.5 14.5 -54.1 15 -55 C15.6 -56 17.5 -57.1 18.7 -56.7 C20 -56.3 22.5 -53.5 22.7 -52.7 Z" fill="#BE8B54" opacity="0.9"/><ellipse cx="17.5" cy="-54.4" rx="1.6" ry="0.9" fill="#E3BD8C" opacity="0.42"/><path d="M2.4 -7.8 C2.5 -7.2 1.5 -7.3 0.9 -7.1 C0.2 -6.9 -0.6 -6.1 -1.4 -6.5 C-2.1 -6.8 -3.4 -8.5 -3.5 -9.1 C-3.7 -9.8 -2.9 -9.9 -2.3 -10.1 C-1.7 -10.4 -0.6 -11.2 0.2 -10.8 C0.9 -10.4 2.3 -8.5 2.4 -7.8 Z" fill="#B8834C" opacity="0.9"/><path d="M-13.9 -30.9 C-13.9 -30.4 -14.2 -29.9 -14.6 -29.8 C-15.1 -29.6 -15.9 -29.6 -16.6 -29.8 C-17.2 -30 -18.4 -30.3 -18.4 -30.8 C-18.4 -31.2 -17.2 -32.3 -16.7 -32.6 C-16.1 -32.8 -15.5 -32.7 -15 -32.4 C-14.6 -32.1 -14 -31.3 -13.9 -30.9 Z" fill="#BE8B54" opacity="0.9"/><ellipse cx="-16.6" cy="-31.8" rx="0.9" ry="0.5" fill="#E3BD8C" opacity="0.42"/><path d="M50.7 -31.7 C50.6 -31.2 50.1 -30.6 49.8 -30.3 C49.5 -29.9 49.3 -29.9 48.7 -29.8 C48.1 -29.8 46.6 -29.6 46.3 -29.9 C45.9 -30.2 46.6 -31 46.7 -31.5 C46.7 -32 46.3 -32.5 46.6 -32.9 C47 -33.2 48.4 -33.4 49 -33.5 C49.6 -33.6 49.8 -33.9 50.1 -33.6 C50.4 -33.3 50.7 -32.3 50.7 -31.7 Z" fill="#8B5B31" opacity="0.8"/><path d="M-11.4 -9.2 C-11.3 -8.8 -11.5 -8.2 -11.8 -7.8 C-12.2 -7.5 -12.8 -7.2 -13.3 -7.1 C-13.8 -7.1 -14.7 -7.3 -14.9 -7.6 C-15.1 -8 -14.7 -8.8 -14.7 -9.1 C-14.8 -9.5 -15.2 -9.6 -15 -9.8 C-14.8 -10 -13.9 -10.3 -13.4 -10.4 C-13 -10.5 -12.7 -10.5 -12.4 -10.3 C-12.1 -10.1 -11.5 -9.6 -11.4 -9.2 Z" fill="#8B5B31" opacity="0.8"/><ellipse cx="-13.8" cy="-9.4" rx="0.7" ry="0.5" fill="#E3BD8C" opacity="0.42"/><path d="M-34.9 9.1 C-35 9.4 -35.2 10 -35.7 10.2 C-36.1 10.3 -37.2 10.2 -37.6 10 C-38.1 9.9 -38.4 9.7 -38.4 9.3 C-38.4 8.9 -38 8.1 -37.5 7.9 C-37 7.7 -35.9 8.1 -35.5 8.3 C-35 8.5 -34.9 8.8 -34.9 9.1 Z" fill="#A87C46" opacity="1"/><path d="M53.7 -22.6 C53.9 -22 53 -21.1 52.4 -20.8 C51.8 -20.4 51 -20.3 50.3 -20.5 C49.5 -20.6 48.4 -21.2 47.9 -21.6 C47.3 -22 47 -22.3 46.9 -22.7 C46.9 -23.1 47 -23.7 47.6 -24.1 C48.2 -24.5 49.8 -25 50.5 -25 C51.1 -25.1 51 -24.9 51.5 -24.4 C52 -24 53.6 -23.2 53.7 -22.6 Z" fill="#A9713D" opacity="0.8"/><ellipse cx="49.5" cy="-23.8" rx="1.5" ry="0.8" fill="#E3BD8C" opacity="0.42"/><path d="M-23.5 -49.3 C-23.6 -48.7 -24.3 -47.7 -24.8 -47.3 C-25.3 -46.8 -25.8 -46.6 -26.3 -46.7 C-26.8 -46.7 -27.4 -47 -27.6 -47.4 C-27.9 -47.8 -28.1 -48.6 -27.9 -49.1 C-27.7 -49.6 -26.9 -50.1 -26.3 -50.4 C-25.6 -50.6 -24.5 -50.9 -24 -50.7 C-23.6 -50.5 -23.3 -49.9 -23.5 -49.3 Z" fill="#8B5B31" opacity="0.9"/><ellipse cx="-26.2" cy="-49.5" rx="0.9" ry="0.7" fill="#E3BD8C" opacity="0.42"/><path d="M53.3 4.3 C53.3 4.7 53.3 5.8 52.8 6.1 C52.2 6.5 50.5 6.2 49.7 6.2 C49 6.1 48.5 6.2 48.3 5.9 C48.1 5.5 48.2 4.3 48.5 3.9 C48.9 3.5 49.7 3.4 50.4 3.3 C51 3.2 52 3.1 52.5 3.3 C53 3.4 53.2 3.8 53.3 4.3 Z" fill="#A9713D" opacity="0.9"/><ellipse cx="50.1" cy="4.1" rx="1.2" ry="0.6" fill="#E3BD8C" opacity="0.42"/><path d="M15.5 34.5 C15.5 35.5 15.1 37.1 14.1 38.1 C13.1 39.1 10.7 40.6 9.7 40.4 C8.6 40.3 8.4 38.5 7.8 37.3 C7.2 36.1 5.6 34.6 5.9 33.5 C6.2 32.3 8.3 30.7 9.7 30.5 C11.1 30.3 13.2 31.6 14.2 32.2 C15.1 32.9 15.5 33.5 15.5 34.5 Z" fill="#B8834C" opacity="0.9"/><path d="M55.9 -12.7 C55.8 -12.3 54.7 -11.9 54.2 -11.7 C53.7 -11.5 53.5 -11.3 53 -11.6 C52.6 -11.9 51.4 -12.8 51.3 -13.3 C51.2 -13.7 51.8 -14.1 52.4 -14.3 C52.9 -14.4 54.2 -14.3 54.8 -14 C55.4 -13.7 56 -13.1 55.9 -12.7 Z" fill="#8B5B31" opacity="0.9"/><ellipse cx="53.2" cy="-13.5" rx="0.9" ry="0.5" fill="#E3BD8C" opacity="0.42"/><path d="M42.7 -41.2 C42.6 -40.7 41.9 -40.3 41.3 -40.1 C40.8 -39.8 39.9 -39.7 39.4 -39.8 C38.9 -39.8 38.8 -40.1 38.4 -40.4 C37.9 -40.8 36.7 -41.5 36.8 -42 C37 -42.5 38.5 -43.3 39.4 -43.5 C40.3 -43.7 41.7 -43.4 42.3 -43 C42.8 -42.6 42.9 -41.7 42.7 -41.2 Z" fill="#A87C46" opacity="0.9"/><path d="M46.7 -16.5 C46.6 -16.1 45.7 -15.9 45.1 -15.7 C44.6 -15.4 44.2 -15.2 43.5 -15.1 C42.8 -15 41.3 -14.8 40.9 -15.2 C40.5 -15.7 41 -16.9 41.2 -17.6 C41.3 -18.4 41.2 -19.5 41.7 -19.9 C42.2 -20.2 43.7 -20 44.4 -19.8 C45.1 -19.6 45.4 -19 45.8 -18.5 C46.1 -17.9 46.8 -17 46.7 -16.5 Z" fill="#B8834C" opacity="0.8"/><ellipse cx="42.9" cy="-18.1" rx="1.4" ry="0.8" fill="#E3BD8C" opacity="0.42"/>' +
      '<path d="M-17.3 -23.6 C-16.4 -24.1 -14.6 -24.3 -13.3 -24.1 C-12 -23.9 -10.3 -23.1 -9.5 -22.4 C-8.8 -21.6 -8.3 -20.4 -8.9 -19.6 C-9.4 -18.7 -11.4 -17.6 -12.7 -17.4 C-14 -17.2 -15.8 -17.6 -16.7 -18.2 C-17.7 -18.8 -18.6 -20 -18.7 -20.9 C-18.7 -21.8 -18.2 -23 -17.3 -23.6 Z" fill="#A9713D" opacity="0.95"/><ellipse cx="-15" cy="-22.6" rx="1.9" ry="1.4" fill="#E3BD8C" opacity="0.4"/><path d="M16.3 8.9 C17.4 8.3 19.6 7.4 20.6 7.8 C21.7 8.1 22.5 9.9 22.8 11 C23.1 12.1 23 13.5 22.4 14.3 C21.9 15 20.7 15.6 19.5 15.7 C18.4 15.8 16.6 15.5 15.7 14.8 C14.8 14.1 14 12.4 14.1 11.4 C14.2 10.5 15.2 9.5 16.3 8.9 Z" fill="#B8834C" opacity="0.95"/><ellipse cx="18" cy="10.6" rx="1.7" ry="1.2" fill="#E3BD8C" opacity="0.4"/><path d="M-28.8 6.3 C-28.2 6.8 -28.3 7.5 -28.7 8.4 C-29 9.2 -30 10.9 -30.9 11.2 C-31.9 11.6 -33.6 11.1 -34.3 10.6 C-35.1 10.1 -35.2 9 -35.4 8.1 C-35.7 7.3 -36.3 5.9 -35.8 5.4 C-35.3 4.9 -33.4 5.1 -32.2 5.2 C-31.1 5.4 -29.4 5.7 -28.8 6.3 Z" fill="#96653A" opacity="0.95"/><ellipse cx="-32.9" cy="6.7" rx="1.6" ry="1.1" fill="#E3BD8C" opacity="0.4"/><path d="M8.8 -37.4 C9.3 -36.9 9.6 -36 9.4 -35 C9.2 -34 8.3 -32 7.5 -31.5 C6.6 -31 5.2 -31.7 4.2 -32.2 C3.1 -32.7 1.5 -33.7 1.4 -34.5 C1.3 -35.2 2.7 -36 3.5 -36.6 C4.4 -37.1 5.6 -37.7 6.5 -37.9 C7.3 -38 8.3 -37.9 8.8 -37.4 Z" fill="#C79A63" opacity="0.95"/><ellipse cx="5.2" cy="-36.3" rx="1.5" ry="1.1" fill="#E3BD8C" opacity="0.4"/><path d="M27.3 -16.9 C26.8 -17.7 27.1 -18.2 27.6 -18.9 C28.2 -19.6 29.8 -21.2 30.7 -21.4 C31.7 -21.5 32.7 -20.6 33.3 -20 C34 -19.4 34.8 -18.4 34.7 -17.7 C34.6 -17.1 33.5 -16.5 32.8 -16 C32.2 -15.4 31.7 -14.5 30.7 -14.7 C29.8 -14.8 27.8 -16.2 27.3 -16.9 Z" fill="#8B5B31" opacity="0.95"/><ellipse cx="30.2" cy="-19.2" rx="1.4" ry="1" fill="#E3BD8C" opacity="0.4"/><path d="M-1.8 29.3 C-1.3 30.3 -0.9 31.5 -1.6 32.2 C-2.3 32.8 -4.9 32.9 -6.2 33 C-7.6 33.1 -9.1 33.4 -9.9 32.8 C-10.7 32.1 -11.5 30.1 -11 29.2 C-10.5 28.3 -8 27.7 -6.9 27.2 C-5.9 26.6 -5.6 25.6 -4.7 26 C-3.9 26.3 -2.3 28.2 -1.8 29.3 Z" fill="#B8834C" opacity="0.95"/><ellipse cx="-6.9" cy="28.6" rx="1.7" ry="1.2" fill="#E3BD8C" opacity="0.4"/><path d="M-38.9 -16.8 C-38.1 -16.8 -36.6 -16.1 -35.8 -15.6 C-35.1 -15.2 -34.5 -14.9 -34.7 -14 C-34.8 -13.2 -36 -11.1 -36.7 -10.6 C-37.3 -10.2 -38 -11.2 -38.6 -11.6 C-39.3 -11.9 -40.2 -12.3 -40.5 -12.9 C-40.8 -13.6 -40.9 -15 -40.6 -15.7 C-40.4 -16.3 -39.7 -16.8 -38.9 -16.8 Z" fill="#C79A63" opacity="0.95"/><ellipse cx="-38.8" cy="-15.1" rx="1.4" ry="1" fill="#E3BD8C" opacity="0.4"/><path d="M25.2 34.5 C24.2 34.8 23 35.1 22.1 34.7 C21.2 34.3 20.1 33 19.9 32.1 C19.7 31.3 20.1 30.2 20.9 29.6 C21.7 29 23.8 28.4 24.8 28.5 C25.7 28.7 26.1 29.7 26.6 30.5 C27.1 31.2 28 32.5 27.8 33.2 C27.5 33.9 26.1 34.3 25.2 34.5 Z" fill="#A87C46" opacity="0.95"/><ellipse cx="23.2" cy="30.7" rx="1.5" ry="1.1" fill="#E3BD8C" opacity="0.4"/><path d="M9.6 42.7 C10.1 42.2 10.6 42 11.4 41.9 C12.1 41.8 13.8 41.8 14.3 42.2 C14.9 42.5 14.8 43.2 14.7 44 C14.6 44.8 14.3 46.5 13.6 46.8 C13 47.1 11.6 46.3 10.7 46 C9.9 45.6 8.6 45.1 8.4 44.5 C8.2 44 9.2 43.1 9.6 42.7 Z" fill="#96653A" opacity="0.95"/><ellipse cx="11.3" cy="42.9" rx="1.3" ry="0.9" fill="#E3BD8C" opacity="0.4"/><path d="M-24.6 -4.7 C-24.8 -5.3 -25.2 -6.8 -24.7 -7.5 C-24.3 -8.2 -22.7 -9 -22 -9 C-21.3 -9 -21 -8.1 -20.5 -7.6 C-20 -7 -19.1 -6.2 -18.9 -5.5 C-18.8 -4.9 -19 -4.1 -19.7 -3.9 C-20.5 -3.6 -22.5 -4 -23.3 -4.2 C-24.1 -4.3 -24.4 -4.2 -24.6 -4.7 Z" fill="#BE8B54" opacity="0.95"/><ellipse cx="-22.7" cy="-7" rx="1.2" ry="0.9" fill="#E3BD8C" opacity="0.4"/>' +
      '</g></g></g></g>' +
      '<path d="M218.5 133.8 A99.5 99.5 0 0 1 76.4 209.4" fill="none" stroke="#8B7455" stroke-width="12" opacity="0.13" stroke-linecap="round"/>' +
      '<path d="M22.4 92 A101.5 101.5 0 0 1 144.6 21.5" fill="none" stroke="#9C8863" stroke-width="5" opacity="0.1" stroke-linecap="round"/>' +
      '<circle cx="120" cy="120" r="102" fill="none" stroke="#B99C74" stroke-width="1.6" opacity="0.26"/>' +
      '<circle cx="120" cy="120" r="14.4" fill="#4E5457" opacity="0.2"/>' +
      '<circle cx="120" cy="120" r="12.4" fill="url(#gmHub)" stroke="#7A8084" stroke-width="0.9"/>' +
      '<polygon points="128.7,125 120,130.1 111.3,125 111.3,115 120,109.9 128.7,114.9" fill="#C3C9CD" opacity="0.4"/>' +
      '<polygon points="128.7,125 120,130.1 111.3,125 111.3,115 120,109.9 128.7,114.9" fill="none" stroke="#FFFFFF" stroke-width="0.7" stroke-opacity="0.55"/>' +
      '<circle cx="116" cy="116" r="2.6" fill="#FFFFFF" opacity="0.85"/>' +
      '<path d="M110.7 125.8 A11 11 0 0 1 113.5 111.1" fill="none" stroke="#FFFFFF" stroke-width="1.6" opacity="0.55" stroke-linecap="round"/>' +
      '<path d="M130.9 121.5 A11 11 0 0 1 124.8 129.9" fill="none" stroke="#4A5054" stroke-width="1.5" opacity="0.35" stroke-linecap="round"/>' +
      '</svg>';
  }

  /* 시트 본문 — 다가오는 일정 카드들 (예전 본문 섹션이 여기로 옮겨 왔다) */
  function scheduleBody() {
    if (!view.ready && view.loading) return loadingCard('일정을 불러오는 중…');
    if (view.loadError) return errorCard(view.loadError);
    var rounds = view.rounds.filter(function (r) { return r.status !== 'closed' && r.type !== '11'; });
    var html = '<p class="sheet-lead">입금 확인된 자리만큼 실시간으로 줄어요. 정원이 다 차면 대기 신청을 받아요.</p>';
    if (!rounds.length) {
      html += '<div class="card mt16 center muted">지금은 모집 중인 일정이 없어요. 다음 회차를 기다려 주세요.</div>';
    }
    rounds.forEach(function (r) { html += roundCard(r); });
    return html;
  }
  /* 시트는 늘 그려 두고 닫힌 상태(보이지 않음)로 둔다 — 열 때 CSS 전환이 걸리도록
     opening 은 '이번 렌더에서만' 여는 애니메이션을 붙이는 표시다. */
  function scheduleSheet(opening) {
    var open = !!view.gelatoOpen;
    return '<div class="sheet-back' + (open ? ' is-open' : '') + (open && opening ? ' is-opening' : '') + '"' +
      ' data-act="schedule-close" data-schedule-back="1"' + (open ? '' : ' aria-hidden="true"') + '>' +
      '<div class="sheet" data-stop="1" role="dialog" aria-modal="true" aria-labelledby="schedule-title">' +
      '<div class="sheet-head"><h3 id="schedule-title">현재 일정</h3>' +
      '<button type="button" class="sheet-x" data-act="schedule-close" aria-label="현재 일정 닫기">' +
      '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">' +
      '<path d="M5.5 5.5l9 9M14.5 5.5l-9 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
      '</svg></button></div>' +
      '<div class="sheet-body">' + scheduleBody() + '</div>' +
      '<div class="sheet-foot"><button type="button" class="btn primary block" data-act="schedule-apply">지금 누멜티 신청하기</button></div>' +
      '</div></div>';
  }

  /* 기계 돌리기: 1초 뒤 시트가 열린다 */
  function turnGelato() {
    if (view.gelatoOpen) return;
    if (view.gelatoTurned) { openSchedule(); return; }   /* 이미 돌린 기계는 바로 열기 */
    if (view.gelatoSpinning) return;
    view.gelatoSpinning = true;
    render();                                            /* spinning 클래스로 회전 시작 */
    if (typeof setTimeout !== 'function') { openSchedule(); return; }
    setTimeout(openSchedule, GELATO_SPIN_MS);
  }
  function openSchedule() {
    if (view.gelatoOpen) return;
    view.gelatoSpinning = false;
    view.gelatoTurned = true;
    view.gelatoOpen = true;
    view.gelatoOpening = true;   /* 이번 렌더에서만 열리는 애니메이션 */
    render();
    try {
      var x = document.querySelector ? document.querySelector('.sheet-x') : null;
      if (x && x.focus) x.focus();
    } catch (e) {}
  }
  function closeSchedule() {
    if (!view.gelatoOpen) return;
    view.gelatoOpen = false;
    view.gelatoOpening = false;
    view.gelatoSpinning = false;
    render();
  }
  function roundCard(r) {
    var s = seatsFor(r);
    var is11 = r.type === '11';
    var cap = is11 ? 1 : 4;
    var leftM = Math.max(0, cap - s.M), leftF = Math.max(0, cap - s.F);
    var wait = waitModeFor(r);
    var badge = r.status !== 'open' ? (r.status === 'voting' ? '진행 중' : '결과 공개')
      : (wait ? '정원 마감' : '잔여 일정');
    var title = r.title || (Core.util.dateLabel(r.date) + ' ' + (is11 ? '1:1 촬영' : '4:4 소개팅'));
    var limit = Core.roundAgeLimitLabel(r);
    return '<div class="round-card is-clickable' + (wait ? ' is-full' : '') + '" data-act="round-open" data-id="' + esc(r.id) + '">' +
      '<div class="rc-top"><div><div class="rc-title">' + esc(title) + '</div>' +
      '<div class="tiny muted mt4">🎂 참여 가능 나이 · <b>' + esc(limit || '전 연령(제한 없음)') + '</b></div>' +
      '<div class="rc-when">🕑 ' + esc(Core.util.dateLabel(r.date)) + ' · ' + esc(r.time) + '–' + esc(r.endTime) + ' · ' + esc(r.place) + '</div></div>' +
      '<span class="rc-badge' + (wait ? ' full' : '') + '">' + badge + '</span></div>' +
      (is11 ? '<p class="tiny muted mt12">촬영 40~60분 · 참가비 무료 · 편집본 누멜티 채널 업로드</p>' : '') +
      '<div class="seats">' +
      seatBar('여자', leftF, s.F, cap) + seatBar('남자', leftM, s.M, cap) +
      '</div>' +
      seatSummary(r) +
      ageBlock(r) +
      (wait
        ? '<button class="rc-btn wait" data-act="wait-open" data-id="' + esc(r.id) + '">대기 신청하기</button>' +
          '<p class="tiny muted center mt8">정원이 다 찼어요. 대기 신청을 남겨 두면 자리가 났을 때 운영자가 순서대로 연락드려요.</p>'
        : '<button class="rc-btn" data-act="intro-apply" data-id="' + esc(r.id) + '">이 일정 신청하기</button>') +
      '</div>';
  }
  /* 참가자 나이 보기 — 게이지 아래 구분선 + 접이식(기본 접힘) */
  function ageBlock(r) {
    var open = !!view.ageOpen[r.id];
    return '<div class="age-block">' +
      '<button type="button" class="age-toggle' + (open ? ' on' : '') + '" data-act="round-age" data-id="' + esc(r.id) + '"' +
      ' aria-expanded="' + (open ? 'true' : 'false') + '">' +
      '<span>참가자 나이 보기</span><span class="age-caret" aria-hidden="true">' + (open ? '∧' : '⌄') + '</span></button>' +
      (open ? '<div class="age-panel">' + ageColumn(r.id, 'F') + ageColumn(r.id, 'M') + '</div>' : '') +
      '</div>';
  }
  function ageColumn(roundId, gender) {
    var list = ageStatsOf(roundId, gender);
    var total = Core.ageStatTotal(list);
    var cls = gender === 'F' ? 'f' : 'm';
    var body = list.length
      ? list.map(function (row) {
        return '<div class="age-row">' +
          '<span class="age-yy">' + esc(row.label) + '</span>' +
          '<span class="age-bar"><i class="' + cls + '" style="width:' + row.pct + '%"></i></span>' +
          '<span class="age-cnt">' + row.count + '명</span></div>';
      }).join('')
      : '<div class="age-empty">아직 확정된 참가자가 없어요</div>';
    return '<div class="age-col ' + cls + '">' +
      '<div class="age-head ' + cls + '"><span>' + Core.util.genderLabel(gender) + '</span>' +
      '<span class="age-total">' + (total ? total + '명' : '0명') + '</span></div>' +
      body + '</div>';
  }
  function seatBar(label, left, taken, cap) {
    cap = cap || 4;
    var pct = Math.min(100, taken / cap * 100);
    return '<div class="seat"><div class="sl"><span>' + label + '</span>' +
      '<span><b>' + left + '자리 남음</b> <span class="muted">' + taken + ' / ' + cap + '</span></span></div>' +
      '<div class="bar"><i style="width:' + pct + '%"></i></div></div>';
  }
  function howSection() {
    var items = [
      ['🍨', '1. 자기소개서 작성', '좋아하는 디저트 취향까지. 첫 대화의 소재가 돼요.'],
      ['💬', '2. 4:4 로테이션 대화', '자리를 옮겨 가며 모든 상대와 한 번씩, 25분 동안 대화해요.'],
      ['🗳', '3. 마음 투표', '끝나면 마음이 가는 번호 하나에 조용히 투표해요.'],
      ['💌', '4. 매칭 결과 확인', '서로 선택한 사이만 연락처가 열려요. 결과는 현장 QR로 확인해요.']
    ];
    return '<section class="sec"><h2 class="sec-title">이렇게 진행돼요</h2>' +
      '<p class="sec-sub">2시간 동안 여덟 명이서, 서두르지 않고 이야기해요.</p>' +
      items.map(function (it) {
        return '<div class="how-card mt12"><div class="how-ico">' + it[0] + '</div><div><b>' + it[1] + '</b><p>' + it[2] + '</p></div></div>';
      }).join('') + '</section>';
  }
  function whySection() {
    var items = [
      ['👥', '이름을 다 외울 수 있는 4:4', '수십 명이 모이는 행사와 달리 여덟 명만 모여요. 한 사람 한 사람과 제대로 이야기할 수 있어요.'],
      ['🍦', '누멜티 쉐이크와 디저트', '대화 사이에 그래놀라젤라또 단백질 쉐이크가 나와요. 어색한 침묵도 달콤해집니다.'],
      ['🚫', '술 없이, 가볍게', '저녁이든 주말 낮이든 술 없이 진행해요. 다음 날 일정 걱정 없이 오세요.'],
      ['🛡', '아는 사람 피하기', '신청서에 피하고 싶은 지인 · 회사 · 학교를 적으면 운영자가 같은 일정 배정을 조율해요.'],
      ['💸', '부담 없는 참가비', '남녀 동일 30,000원. 쉐이크와 디저트, 2시간의 대화가 포함돼요.']
    ];
    return '<section class="sec"><h2 class="sec-title">누멜티는 뭐가 다를까요?</h2>' +
      items.map(function (it) {
        return '<div class="why-card mt12"><div class="how-ico">' + it[0] + '</div><div><b>' + it[1] + '</b><p>' + it[2] + '</p></div></div>';
      }).join('') + '</section>';
  }
  function faqSection() {
    var items = [
      ['정확한 장소는 어디인가요?', '서울대입구역 4번 출구 도보 1분 거리의 모임공간이에요. 정확한 장소와 입장 링크는 참가가 확정된 분께 개별로 보내드려요.'],
      ['몇 명이서 진행되나요?', '남자 4명 · 여자 4명, 여덟 명이서 2시간 동안 진행해요. 25분씩 네 번, 모든 상대와 대화해요.'],
      ['인원이 다 차지 않으면 어떻게 되나요?', '성비가 맞춰지지 않으면 전액 환불해 드리고, 다음 회차 우선권을 드려요. 확정 전에 안내드립니다.'],
      ['혼자 가도 괜찮나요?', '대부분 혼자 오세요. 도착하면 운영자가 번호표를 드리고 자리를 안내해 드려요.'],
      ['나이 기준이 있나요?', '20대 후반~30대 초반을 중심으로 모집해요. 신청서 내용을 보고 회차별로 성비와 나이대를 맞춰요.'],
      ['참가비와 환불은 어떻게 되나요?', '신청은 무료예요. 회차별 성비·나이대를 보고 선발되면 문자로 입금 안내(참가비 30,000원)를 드려요. 행사 3일 전까지 100% 환불, 2일 전부터와 당일 취소·노쇼는 환불이 어려워요.'],
      ['투표와 매칭은 어떻게 이뤄지나요?', '현장에서 받은 QR로 입장해 마지막에 번호로 투표해요. 서로 선택하면 연락처가 열려요. 매칭이 안 돼도 나를 선택한 사람이 있으면 알려드려요.'],
      ['술을 마셔야 하나요?', '아니요. 술 없이 진행하고, 누멜티 쉐이크와 디저트를 함께 나눠요.']
    ];
    return '<section class="sec"><h2 class="sec-title">자주 묻는 질문</h2><div class="faq">' +
      items.map(function (it) {
        return '<details><summary>Q. ' + esc(it[0]) + '</summary><div class="a">' + esc(it[1]) + '</div></details>';
      }).join('') + '</div></section>';
  }
  function oneOnOneBand() {
    return '<div class="band"><div><b>1:1 촬영 콘텐츠도 모집 중이에요</b>' +
      '<p>서울대입구 스튜디오에서 인터뷰처럼 편하게 촬영해요. 참가비는 없어요.</p></div>' +
      '<button class="btn ghost sm" data-act="intro-apply" data-id="__11__">촬영 콘텐츠 신청</button></div>';
  }
  function ctaDock() {
    return '<div class="cta-dock"><div class="inner">' +
      '<div class="cap">서울대입구 인근 · 남자 4명 여자 4명 · 참가비 30,000원</div>' +
      '<button data-act="go-apply">지금 누멜티 신청하기</button></div></div>';
  }

  /* ============================================================
     신청 — 5단계 스텝 폼
     ============================================================ */
  function applyView() {
    var html = '<div class="wrap">' +
      '<div class="page-head"><div class="kicker">누멜티 소개팅</div>' +
      '<h1>신청서 작성</h1>' +
      '<p>작성한 내용은 매칭과 현장 진행에만 사용돼요.</p></div>';
    if (view.submitted) html += doneCard(view.submitted);
    else {
      html += '<div class="entry-methods">' +
        '<button class="' + (view.tab === '44' ? 'on' : '') + '" data-act="tab" data-tab="44">4:4 일반 소개팅</button>' +
        '<button class="' + (view.tab === '11' ? 'on' : '') + '" data-act="tab" data-tab="11">1:1 촬영 콘텐츠<br><span style="font-size:11px;font-weight:500;opacity:0.9">(무료)</span></button>' +
        '</div>';
      /* 참가 안내 → [확인했습니다] → 5단계 스텝 폼 */
      html += view.applyNoticeAck ? wizard(view.tab) : noticeCard(view.tab);
    }
    html += foot() + '</div>';
    return html;
  }

  function applyData() {
    var d = {};
    Object.keys(view.apply).forEach(function (k) { d[k] = view.apply[k]; });
    d.photos = photoUrlMap();
    return d;
  }
  function photoUrlMap() {
    var p = view.photo || {};
    var out = {};
    Photo.keys().forEach(function (k) { out[k] = (p[k] && p[k].url) ? p[k].url : ''; });
    return out;
  }
  function roundById(id) { return roundOf(id); }

  /* ---------- 상단 진행 바 · 이전/다음 ---------- */
  function wizard(type) {
    var step = view.applyStep || 1;
    if (step < 1) step = 1;
    if (step > 5) step = 5;
    var pct = Math.round(step / 5 * 100);
    var labels = Core.APPLY_STEPS.map(function (s) {
      return '<span class="step-label' + (s.n === step ? ' on' : '') + (s.n < step ? ' done' : '') + '">' +
        '<i>' + (s.n < step ? '✓' : s.n) + '</i>' + esc(s.title) + '</span>';
    }).join('');
    return '<div class="steps">' +
      '<div class="steps-top">' +
      '<button type="button" class="steps-home" data-act="apply-home">← 홈으로</button>' +
      '<span class="steps-count"><b>' + step + '</b>/5</span>' +
      '</div>' +
      '<div class="steps-bar"><i style="width:' + pct + '%"></i></div>' +
      '<div class="steps-labels">' + labels + '</div>' +
      '</div>' +
      (view.applyError ? '<div class="form-error">' + esc(view.applyError) + '</div>' : '') +
      '<div class="card step-card">' + stepBody(step, type) + '</div>' +
      stepNav(step);
  }
  function stepNav(step) {
    var first = step <= 1;
    var submit = step >= 5;
    return '<div class="step-nav">' +
      '<button type="button" class="btn ghost" data-act="apply-prev"' + (first ? ' disabled' : '') + '>이전</button>' +
      '<button type="button" class="btn primary grow" data-act="apply-next"' + (view.submitting ? ' disabled' : '') + '>' +
      (submit ? (view.submitting ? '접수 중…' : '신청서 제출하기') : '다음') + '</button>' +
      '</div>';
  }
  function stepHead(step, title, sub) {
    return '<div class="step-head"><div class="step-kicker">STEP ' + step + '</div>' +
      '<h2 class="step-title">' + esc(title) + '</h2>' +
      '<p class="step-sub">' + esc(sub) + '</p></div>';
  }
  function stepBody(step, type) {
    if (step === 2) return step2Body();
    if (step === 3) return step3Body(type);
    if (step === 4) return step4Body();
    if (step === 5) return step5Body(type);
    return step1Body();
  }

  /* ---------- STEP 1: 이름 · 전화번호 · SMS 인증 ---------- */
  function step1Body() {
    var a = view.apply;
    var verified = !!a.phoneVerified;
    return stepHead(1, '이름과 전화번호를 알려주세요', '본인 확인을 위해 문자 인증을 한 번 진행해요.') +
      '<div class="form-grid mt16">' +
      field('이름', '<input type="text" data-field="name" value="' + esc(a.name || '') + '" autocomplete="name">', true, true) +
      field('전화번호', '<input type="tel" data-field="phone" value="' + esc(a.phone || '') + '" inputmode="numeric" maxlength="13" autocomplete="tel"' + (verified ? ' readonly' : '') + '>' +
        '<span class="hint">' + (verified ? '인증된 번호예요' : '하이픈 없이 숫자만 입력해 주세요') + '</span>', true, true) +
      '</div>' +
      (verified
        ? '<div class="verify-badge">✓ 전화번호 인증이 완료되었습니다.</div>' +
          '<div class="mt12 center"><button type="button" class="btn quiet sm" data-act="phone-reset">번호 변경</button></div>'
        : '<div class="verify-note">‘다음’을 누르면 입력하신 번호를 한 번 더 확인하고, 문자로 인증번호를 보내드려요.</div>');
  }

  /* ---------- STEP 2: 성별 · 출생연도 · 인스타 팔로우 ---------- */
  function step2Body() {
    var a = view.apply;
    var range = Core.util.birthYearRange();
    var by = Number(a.birthYear);
    var out = by && (by < range.min || by > range.max);
    var hint = !by
      ? range.min + '~' + range.max + '년생만 신청할 수 있어요'
      : (out ? range.min + '~' + range.max + '년생만 신청할 수 있어요'
        : '한국 나이 ' + Core.util.ageFromBirthYear(by) + '살로 접수돼요');
    return stepHead(2, '성별과 출생연도를 알려주세요', '회차별 성비와 나이대를 맞추는 데 사용해요.') +
      '<div class="field mt16"><span class="lbl">성별 <b>*</b></span><div class="seg-2">' +
      '<button type="button" class="' + (a.gender === 'F' ? 'on' : '') + '" data-act="gender" data-val="F">여자</button>' +
      '<button type="button" class="' + (a.gender === 'M' ? 'on' : '') + '" data-act="gender" data-val="M">남자</button>' +
      '</div></div>' +
      '<div class="form-grid mt16">' +
      field('출생연도', '<input type="text" data-field="birthYear" value="' + esc(a.birthYear || '') + '" inputmode="numeric" maxlength="4">' +
        '<span class="hint' + (out ? ' bad' : '') + '" data-birth-hint>' + esc(hint) + '</span>', true, true) +
      '</div>' +
      instaCard(a);
  }
  function instaCard(a) {
    var url = 'https://www.instagram.com/numelty_official/';
    try { if (typeof window !== 'undefined' && window.NUMELTI_INSTA_URL) url = String(window.NUMELTI_INSTA_URL); } catch (e) {}
    return '<div class="insta-card' + (a.instaFollow ? ' done' : '') + '">' +
      '<div class="insta-ico" aria-hidden="true">📸</div>' +
      '<div class="insta-body"><b>누멜티 인스타그램 팔로우는 필수예요</b>' +
      '<p>일정과 매칭 소식은 인스타그램에서 가장 먼저 알려드려요. 팔로우한 뒤 아래 버튼을 눌러 주세요.</p>' +
      '<a class="btn ghost sm" href="' + esc(url) + '" target="_blank" rel="noopener">인스타그램 열기</a></div>' +
      '<button type="button" class="follow-toggle' + (a.instaFollow ? ' on' : '') + '" data-act="insta-follow" aria-pressed="' + (a.instaFollow ? 'true' : 'false') + '">' +
      (a.instaFollow ? '✓ 팔로우 완료했습니다' : '팔로우 완료했습니다') + '</button></div>';
  }

  /* ---------- STEP 3: 참가 가능한 날짜 ---------- */
  function step3Body(type) {
    var a = view.apply;
    var rounds = view.rounds.filter(function (r) { return r.status !== 'closed' && r.type === type; });
    var html = stepHead(3, '참가 가능한 날짜를 선택해주세요',
      type === '11' ? '1:1 촬영은 회차별로 한 분씩 진행해요.' : '한 회차에 남자 4명 · 여자 4명이 모여 2시간 동안 진행해요.');
    if (!rounds.length) {
      return html + '<div class="card mt16 center muted">지금은 모집 중인 일정이 없어요. 다음 회차를 기다려 주세요.</div>';
    }
    if (!Number(a.birthYear)) {
      html += '<div class="form-note mt12">출생연도를 먼저 선택하면 회차별 참가 가능 여부를 확인해 드려요.</div>';
    }
    rounds.forEach(function (r) { html += pickCard(r, a); });
    return html;
  }
  function pickCard(r, a) {
    var fit = Core.roundAcceptsBirthYear(r, a.birthYear);
    var on = a.roundId === r.id;
    var is11 = r.type === '11';
    var s = seatsFor(r);
    var cap = is11 ? 1 : 4;
    var limit = Core.roundAgeLimitLabel(r);
    /* 정원이 찬 다가오는 회차는 고를 수 없고, 대기 신청만 받는다 */
    var wait = fit.ok && !on && waitModeFor(r);
    var selectable = fit.ok && !wait;
    var body = '';
    if (is11) {
      body = '<p class="tiny muted mt12">촬영 40~60분 · 참가비 무료 · 편집본 누멜티 채널 업로드</p>';
    } else {
      body = '<div class="seats">' +
        seatBar('여자', Math.max(0, cap - s.F), s.F, cap) +
        seatBar('남자', Math.max(0, cap - s.M), s.M, cap) +
        '</div>' + seatSummary(r) + ageBlock(r);
    }
    var title = r.title || (Core.util.dateLabel(r.date) + ' ' + (is11 ? '1:1 촬영' : '4:4 소개팅'));
    return '<div class="pick-card' + (on ? ' on' : '') + (fit.ok ? '' : ' off') + (wait ? ' full' : '') + '"' +
      (selectable ? ' data-act="round-pick" data-id="' + esc(r.id) + '"' : '') + '>' +
      '<div class="rc-top"><div><div class="rc-title">' + esc(title) + '</div>' +
      '<div class="rc-when">🕑 ' + esc(Core.util.dateLabel(r.date)) + ' · ' + esc(r.time) + '–' + esc(r.endTime) + ' · ' + esc(r.place) + '</div></div>' +
      (on ? '<span class="pick-badge on">✓ 선택됨</span>'
        : (fit.ok ? (wait ? '<span class="pick-badge full">정원 마감</span>' : '')
          : '<span class="pick-badge off">선택 불가</span>')) + '</div>' +
      (limit ? '<p class="tiny muted mt8">참가 가능 출생연도 · <b>' + esc(limit) + '</b></p>' : '') +
      body +
      (!fit.ok
        ? '<p class="off-note">' + esc(fit.reason) + (limit ? ' (' + esc(limit) + ')' : '') + '</p>'
        : (wait
          ? '<button type="button" class="rc-btn wait" data-act="wait-open" data-id="' + esc(r.id) + '">대기 신청하기</button>'
          : '<button type="button" class="rc-btn' + (on ? ' on' : '') + '" data-act="round-pick" data-id="' + esc(r.id) + '">' +
            (on ? '이 일정으로 선택됨' : '이 일정으로 신청하기') + '</button>')) +
      '</div>';
  }

  /* ---------- STEP 4: 프로필 ---------- */
  function step4Body() {
    var a = view.apply;
    return stepHead(4, '프로필을 알려주세요', '매칭과 대화 소재로만 사용돼요.') +
      '<div class="form-grid mt16">' +
      field('키 (cm)', '<input type="number" data-field="height" value="' + esc(a.height || '') + '" min="' + Core.HEIGHT_MIN + '" max="' + Core.HEIGHT_MAX + '" inputmode="numeric">' +
        '<span class="hint">' + Core.HEIGHT_MIN + ' ~ ' + Core.HEIGHT_MAX + 'cm 사이로 입력해 주세요</span>', true) +
      field('거주 지역', '<input type="text" data-field="region" value="' + esc(a.region || '') + '">') +
      '</div>' +
      '<div class="field mt16"><span class="lbl">MBTI <b>*</b></span><div class="mbti-grid">' +
      Core.MBTI_TYPES.map(function (t) {
        return '<button type="button" class="mbti-opt' + (a.mbti === t ? ' on' : '') + '" data-act="mbti" data-val="' + t + '">' + t + '</button>';
      }).join('') + '</div></div>' +
      '<div class="form-grid mt16">' +
      field('직업 / 하는 일', '<input type="text" data-field="job" value="' + esc(a.job || '') + '">') +
      field('못 먹는 음식 · 알레르기', '<input type="text" data-field="allergies" value="' + esc(a.allergies || '') + '">') +
      field('피하고 싶은 지인 · 회사 · 학교 (선택)', '<input type="text" data-field="avoidNote" value="' + esc(a.avoidNote || '') + '">', false, true) +
      '<label class="field"><span class="lbl">어디서 보고 신청했어요?</span><select data-field="channel">' +
      ['인스타', '스레드', '지인 추천', '유튜브', '기타'].map(function (c) {
        return '<option' + (a.channel === c ? ' selected' : '') + '>' + c + '</option>';
      }).join('') + '</select></label>' +
      '</div>';
  }

  /* ---------- STEP 5: 본인 사진 3장 · 이상형 · 동의 ---------- */
  function step5Body(type) {
    var a = view.apply;
    var is11 = type === '11';
    var photos = view.photo || {};
    var idealLen = Core.idealLength(a.ideal);
    return stepHead(5, '본인 사진과 마지막 소개를 남겨주세요', '사진은 본인 확인과 매칭에만 쓰고, 상대에게는 번호로만 소개돼요.') +
      '<div class="section-title">본인 사진 3장 <b style="color:var(--caramel)">*</b></div>' +
      '<div class="photo-grid">' + Photo.SLOTS.map(function (s) {
        return photoSlot(s, photos[s.key] || {});
      }).join('') + '</div>' +
      '<div data-photo-note>' + photoNote(photos) + '</div>' +
      '<div class="divider"></div>' +
      '<div class="field"><span class="lbl">한 줄 이상형 <b>*</b> <span class="tiny muted" style="font-weight:600">5자 이상 25자 이하</span></span>' +
      '<input type="text" data-field="ideal" value="' + esc(a.ideal || '') + '" maxlength="25">' +
      '<span class="hint"><span data-ideal-count>' + idealLen + '</span>/' + Core.IDEAL_MAX + '</span></div>' +
      '<div class="field mt16"><span class="lbl">누멜티 소개팅을 선택한 이유</span>' +
      '<textarea data-field="whyApply">' + esc(a.whyApply || '') + '</textarea></div>' +
      '<div class="divider"></div>' +
      '<div style="display:grid;gap:11px">' +
      (is11 ? '<label class="check"><input type="checkbox" data-field="media" ' + (a.media ? 'checked' : '') + '>' +
        '<span><b>초상권 · 2차 편집 · 누멜티 제품 노출에 동의합니다</b><br>촬영본은 릴스·유튜브 등에 2차 편집되어 올라갈 수 있어요.</span></label>' : '') +
      (!is11 ? '<label class="check"><input type="checkbox" data-field="refund" ' + (a.refund ? 'checked' : '') + '>' +
        '<span><b>참가비 및 환불 규정에 동의합니다</b><br>3일 전까지 100% 환불 · 2일 전부터 환불 불가 · 당일 취소·노쇼 환불 불가 · 성비 미달 시 전액 환불</span></label>' : '') +
      '<label class="check"><input type="checkbox" data-field="privacy" ' + (a.privacy ? 'checked' : '') + '>' +
      '<span><b>개인정보 수집·이용에 동의합니다</b><br>이름, 성별, 나이, 휴대폰 번호, 지역, 직업, 본인 사진 / 행사 진행·참가자 확인·매칭 중개 / 종료 후 30일 이내 파기.' +
      (!is11 ? ' <b>매칭 실패 시 나를 선택한 상대의 번호를 2차 확인 후 공개할 수 있습니다.</b>' : '') + '</span></label>' +
      '</div>' +
      '<p class="tiny muted center mt12">기재한 내용이 사실과 다르면 참가가 제한될 수 있어요.</p>' +
      '<p class="tiny muted center mt12">' + (is11
        ? '촬영 일정은 확정 후 개별 안내드려요.'
        : '참가비 ' + money(30000) + ' · 선발 확정 후 안내') + '</p>' +
      (!is11
        ? '<p class="tiny muted center mt8">신청은 무료예요. 선발 기준에 부합하지 않으면 선발되지 않을 수 있고,<br>선발되지 않은 분에게는 비용이 청구되지 않아요.</p>'
        : '');
  }
  function photoSlot(slot, st) {
    var inner;
    if (st.uploading) inner = '<div class="ph-loading">올리는 중…</div>';
    else if (st.thumb) inner = '<img src="' + esc(st.thumb) + '" alt="' + esc(slot.label) + '">';
    else inner = '<div class="ph-empty"><span class="ph-plus" aria-hidden="true">＋</span><span>' + esc(slot.short || '사진 선택') + '</span></div>';
    return '<div class="photo-slot' + (st.thumb ? ' done' : '') + (st.error ? ' bad' : '') + '" data-slot-wrap="' + esc(slot.key) + '">' +
      '<label class="ph-pick">' + inner +
      '<input type="file" accept="image/*" data-act="photo-pick" data-slot="' + esc(slot.key) + '"></label>' +
      '<div class="ph-cap">' + esc(slot.label) + '</div>' +
      (st.error ? '<div class="ph-err">' + esc(st.error) + '</div>' : '') +
      (st.thumb && st.fallback ? '<div class="ph-warn">저장소 미설정 · 임시 저장으로 접수돼요</div>' : '') +
      (st.thumb ? '<button type="button" class="ph-del" data-act="photo-clear" data-slot="' + esc(slot.key) + '" title="사진 지우기">×</button>' : '') +
      '</div>';
  }
  function photoNote(photos) {
    var done = Photo.keys().filter(function (k) { return photos[k] && photos[k].url; }).length;
    var fallback = Photo.keys().filter(function (k) { return photos[k] && photos[k].fallback; }).length;
    return '<p class="tiny muted mt8">' + done + '/3장 올림' +
      (fallback ? ' · 저장소가 아직 없어 임시(DataURL)로 접수돼요' : '') + '</p>' +
      '<p class="tiny muted mt8">정면 얼굴이 잘 보이는 사진으로 3장을 골라 주세요. 눈·코·입이 가려진 사진은 반려될 수 있어요.</p>';
  }

  function noticeAgeText(type) {
    var range = Core.util.birthYearRange();
    var fallback = String(range.max).slice(-2) + '년생 ~ ' + String(range.min).slice(-2) + '년생';
    var chosen = view.apply && view.apply.roundId ? roundOf(view.apply.roundId) : null;
    if (chosen && chosen.type === type) {
      var chosenLimit = Core.roundAgeLimitLabel(chosen);
      if (chosenLimit) return chosenLimit;
    }
    var list = (view.rounds || []).filter(function (r) {
      return r.type === type && r.status === 'open' && !Core.hasStarted(r);
    });
    if (!list.length) return fallback;
    var labels = list.map(function (r) { return Core.roundAgeLimitLabel(r); });
    var first = labels[0];
    var allSame = labels.every(function (l) { return l === first; });
    if (allSame && first) return first;
    var anyLimit = labels.some(function (l) { return !!l; });
    return anyLimit ? (fallback + ' (회차별 상이)') : fallback;
  }

  /* ---------- 참가 안내(신청서 전 게이트) ---------- */
  function noticeCard(type) {
    var is11 = type === '11';
    var ages = noticeAgeText(type);
    return '<div class="card notice-card">' +
      '<div class="notice-pin">📌 참가 안내</div>' +
      '<h2 class="notice-title">신청한 모든 분이 자동으로 참가 확정되는 것은 아닙니다.</h2>' +
      '<p class="notice-desc">누멜티 소개팅은 참가자 간의 분위기와 밸런스를 중요하게 생각해 신청 내용을 바탕으로 내부 기준에 따라 참가 여부가 결정될 수 있습니다.</p>' +
      '<details class="faq notice-acc"><summary>참가 신청 및 탈락 안내</summary>' +
      '<div class="a"><p>회차마다 남녀 성비와 연령 밸런스를 기준으로 명단을 구성해요.</p>' +
      '<ul class="rules mt8">' +
      '<li>신청서 내용을 보고 회차별로 성비·나이대를 맞춰요.</li>' +
      '<li>인원이 모자라거나 성비가 맞지 않으면 그 회차는 진행하지 않을 수 있어요.</li>' +
      '<li>참가가 확정되지 않았거나 성비가 맞지 않아 진행이 어려우면 <b>참가비를 100% 환불</b>해 드려요.</li>' +
      '<li>선발되지 않은 분에게는 <b>비용이 청구되지 않아요</b>(신청은 무료).</li>' +
      '<li>확정 여부와 입금 안내는 선발된 분께 개별로 연락드려요.</li>' +
      '</ul></div></details>' +
      '<div class="notice-info">' +
      noticeRow('나이', ages) +
      noticeRow('참가비', is11 ? '무료 (유튜브 촬영 콘텐츠)' : money(30000) + ' · 선발 확정 후 안내') +
      noticeRow('장소', is11 ? '서울대입구역 부근 스튜디오 (확정 후 개별 안내)' : '서울대입구역 부근 (확정 후 개별 안내)') +
      noticeRow('시간', is11 ? '촬영 40~60분 (일정 참고)' : '회차별 약 2시간 진행 (일정 참고)') +
      '</div>' +
      '<p class="notice-warn">*신청서 제출 후 수정은 불가합니다.</p>' +
      '<button type="button" class="btn primary block mt16" data-act="apply-notice-ack">확인했습니다</button>' +
      '</div>';
  }
  function noticeRow(label, value) {
    return '<div class="ni-row"><span>' + esc(label) + '</span><b>' + esc(value) + '</b></div>';
  }

  function field(label, input, required, full) {
    return '<label class="field' + (full ? ' full' : '') + '"><span class="lbl">' + label +
      (required ? ' <b>*</b>' : '') + '</span>' + input + '</label>';
  }
  function refundRules() {
    return '<div class="form-note mt16"><b>환불 규정</b>' +
      '<ul class="rules mt8">' +
      '<li>행사 3일 전까지: 참가비 100% 환불</li>' +
      '<li>2일 전부터: 환불 불가 (대관료·인원 확정)</li>' +
      '<li>당일 취소·노쇼: 환불 불가</li>' +
      '<li>성비가 맞지 않아 진행이 어려우면 전액 환불</li>' +
      '</ul></div>';
  }
  function doneCard(sub) {
    var app = sub.app, round = sub.round;
    var is11 = app.type === '11';
    return '<div class="card">' +
      '<div class="done-hero"><div class="stamp">✓</div>' +
      '<h2>신청이 접수됐어요</h2>' +
      '<p class="muted small mt8">' + esc(app.name) + '님, ' + (round ? esc(round.title) : '') + '</p></div>' +
      '<div class="divider"></div>' +
      '<div class="kv"><span>회차</span><b>' + (round ? esc(Core.util.dateLabel(round.date) + ' ' + round.time) : '-') + '</b></div>' +
      '<div class="kv"><span>장소</span><b>' + (round ? esc(round.place) : '-') + '</b></div>' +
      '<div class="kv"><span>연락처</span><b>' + esc(Core.util.formatPhone(app.phone) || app.phone) + '</b></div>' +
      (app.phoneVerified ? '<div class="kv"><span>전화 인증</span><b>✓ 인증 완료</b></div>' : '') +
      (app.height ? '<div class="kv"><span>키</span><b>' + esc(app.height) + 'cm</b></div>' : '') +
      (app.mbti ? '<div class="kv"><span>MBTI</span><b>' + esc(app.mbti) + '</b></div>' : '') +
      (app.ideal ? '<div class="kv"><span>한 줄 이상형</span><b>' + esc(app.ideal) + '</b></div>' : '') +
      (app.photoUrls && app.photoUrls.length ? '<div class="kv"><span>본인 사진</span><b>' + app.photoUrls.length + '장 접수</b></div>' : '') +
      '<div class="kv"><span>상태</span><b>선발 결과 대기</b></div>' +
      (is11 ? '<div class="kv"><span>촬영 동의</span><b>' + (app.consentMedia ? '완료' : '미완료') + '</b></div>' : '') +
      '<div class="form-note mt16"><b>' + (is11 ? '촬영 일정은 확정 후 개별로 안내드려요' : '참가비는 선발 확정 후에 안내드려요') + '</b><br>' +
      (is11
        ? '촬영 콘텐츠는 참가비가 없어요.'
        : '신청은 무료예요. 회차 성비와 나이대를 보고 선발되면 문자로 안내드립니다.<br>선발되지 않은 분에게는 비용이 청구되지 않아요.') +
      '</div>' +
      refundRules() +
      '<div class="form-note mt16"><b>투표·매칭 입장</b><br>현장에 붙은 QR(또는 공통 링크)로 들어가 <b>이름 + 휴대폰 뒷 4자리</b>를 입력하면 입장돼요. 본 행사 입장은 시작 30분 전부터 열려요.</div>' +
      '<div class="row mt24" style="justify-content:center">' +
      '<button class="btn ghost sm" data-act="mode" data-mode="vote">투표·매칭 입장 화면으로</button>' +
      '<button class="btn quiet" data-act="apply-again">추가 신청</button></div>' +
      '</div>';
  }

  /* ============================================================
     운영자
     ============================================================ */
  function adminView() {
    if (!API.isSignedIn()) return loginView();
    if (view.adminError && !view.adminRounds.length) {
      return '<div class="wrap wide">' + errorCard(view.adminError) + '</div>';
    }
    if (view.adminBusy && !view.adminRounds.length) {
      return '<div class="wrap wide">' + loadingCard('운영자 데이터를 불러오는 중…') + '</div>';
    }
    if (!view.adminRounds.length) {
      return '<div class="wrap wide"><div class="card center">아직 만들어진 회차가 없습니다. 첫 회차를 만들어 주세요.' +
        '<div class="mt16"><button class="btn" data-act="admin-newround">새 회차 만들기</button></div></div>' +
        (view.roundFormOpen ? '<div class="mt16">' + roundFormCard() + '</div>' : '') + '</div>';
    }
    var round = adminRoundOf(view.adminRoundId) || view.adminRounds[0];
    view.adminRoundId = round.id;
    return '<div class="wrap wide">' +
      '<div class="admin-head"><div><h1>운영자 모드</h1>' +
      '<div class="sub">' + esc(round.title) + ' · ' + esc(Core.util.dateLabel(round.date)) + ' ' + esc(round.time) + ' · ' + esc(round.place) + '</div></div>' +
      '<div class="row"><button class="btn ghost sm" data-act="admin-newround">＋ 새 회차</button>' +
      '<button class="btn ghost sm" data-act="admin-csv" data-id="' + esc(round.id) + '">신청자 CSV 복사</button>' +
      '<button class="btn quiet sm" data-act="admin-logout">로그아웃</button></div></div>' +
      (view.adminError ? '<div class="form-error">' + esc(view.adminError) + '</div>' : '') +
      roundChips(view.adminRounds, round.id) +
      lockBar(round) +
      adminTabs(round) +
      (view.adminTab === 'rounds' ? adminRounds(round) : '') +
      (view.adminTab === 'apps' ? adminApps(round) : '') +
      (view.adminTab === 'selected' ? adminSelected(round) : '') +
      (view.adminTab === 'wait' ? adminWaiting(round) : '') +
      (view.adminTab === 'place' ? adminPlace(round) : '') +
      (view.adminTab === 'match' ? adminMatch(round) : '') +
      '</div>';
  }

  function loginView() {
    return '<div class="wrap"><div class="card login-card">' +
      '<div class="lock">🔐</div>' +
      '<h1>운영자 로그인</h1>' +
      '<p class="muted small">신청자 개인정보·번호 배정·QR 발급은 운영자 계정으로 로그인해야 볼 수 있어요.</p>' +
      (view.adminError ? '<div class="form-error mt16">' + esc(view.adminError) + '</div>' : '') +
      '<label class="field mt16"><span class="lbl">이메일</span>' +
      '<input type="email" data-field="adminEmail" value="' + esc(view.adminEmail) + '" placeholder="name@example.com" autocomplete="username"></label>' +
      '<label class="field mt12"><span class="lbl">비밀번호</span>' +
      '<input type="password" data-field="adminPw" value="' + esc(view.adminPw) + '" placeholder="비밀번호" autocomplete="current-password" data-enter="admin-login"></label>' +
      '<button class="btn primary block mt16" data-act="admin-login"' + (view.adminBusy ? ' disabled' : '') + '>' +
      (view.adminBusy ? '로그인 중…' : '로그인') + '</button>' +
      '<div class="hint">운영자 계정은 Supabase 대시보드 → Authentication → Users 에서 만들고 바꿀 수 있어요.<br>' +
      '비밀번호를 잊었다면 아래 버튼으로 재설정 메일을 받아 주세요.</div>' +
      '<button class="btn ghost sm block mt12" data-act="admin-recover">비밀번호 재설정 메일 받기</button>' +
      '<button class="btn quiet sm mt16" data-act="mode" data-mode="intro">← 소개로 돌아가기</button>' +
      '</div></div>';
  }
  function roundChips(rounds, activeId) {
    return '<div class="round-chips">' + rounds.map(function (r) {
      return '<button class="round-chip ' + (r.id === activeId ? 'on' : '') + '" data-act="admin-round" data-id="' + esc(r.id) + '">' +
        '<span class="dot ' + esc(r.status) + '"></span>' + esc(r.title) + '</button>';
    }).join('') + '</div>';
  }
  function lockBar(round) {
    var stats = Core.statsFor(view.adminApps, view.adminVotes, round.id);
    var isClosed = round.status === 'closed';
    var lock = isClosed ? 'closed' : (round.entryLock === 'locked' ? 'locked' : 'open');
    return '<div class="card tight">' +
      '<div class="lockbar">' +
      '<div><div class="tiny muted" style="font-weight:800;letter-spacing:.06em">입장 제어 · ' + esc(lockLabel(round)) + '</div>' +
      '<div class="seg mt8">' +
      '<button class="' + (lock === 'open' ? 'on' : '') + '" data-act="admin-lock" data-lock="open">입장 허용</button>' +
      '<button class="' + (lock === 'locked' ? 'on' : '') + '" data-act="admin-lock" data-lock="locked">일시 잠금</button>' +
      '<button class="' + (lock === 'closed' ? 'on danger' : '') + '" data-act="admin-lock" data-lock="closed">회차 종료</button>' +
      '</div></div>' +
      '<label class="switch"><input type="checkbox" data-act="admin-strict" ' + (round.strictRoster !== false ? 'checked' : '') + '>' +
      '확정 명단 외 차단</label>' +
      '</div>' +
      '<div class="tiny muted mt12">' +
      (isClosed
        ? '⛔ 이 회차의 공통 입장 QR이 만료됐어요. 접속하면 "종료된 회차입니다"로 차단됩니다.'
        : (round.entryLock === 'locked'
          ? '🔒 지금은 모든 입장이 잠겨 있어요. 참가자는 "잠시 입장이 멈춰 있어요" 화면을 봅니다.'
          : '✅ 확정 명단(남1~4 · 여1~4)에 배정된 참가자만 공통 입장 QR로 들어올 수 있어요. 공통 QR 1개.')) +
      (round.strictRoster === false ? ' <b>명단 제한이 꺼져 있어 이 회차 신청자면 번호가 없어도 입장됩니다.</b>' : '') +
      '</div></div>';
  }
  function adminTabs(round) {
    var waitRows = (view.adminWait || []).filter(function (w) { return w.status === 'waiting'; }).length;
    var tabs = [['rounds', '회차'], ['apps', '신청자 ' + view.adminApps.length],
      ['selected', '확정자 ' + selectedList().length],
      ['wait', '대기자' + (waitRows ? ' ' + waitRows : '')],
      ['place', '배치 · 입장 QR'], ['match', '매칭 현황']];
    return '<div class="admin-tabs">' + tabs.map(function (t) {
      return '<button class="' + (view.adminTab === t[0] ? 'on' : '') + '" data-act="admin-tab" data-tab="' + t[0] + '">' + t[1] + '</button>';
    }).join('') + '</div>';
  }
  function phaseSegment(round) {
    var phases = [['open', '모집중'], ['voting', '진행중 (투표 열림)'], ['revealed', '결과공개']];
    var closed = round.status === 'closed';
    return '<div class="seg" style="display:flex">' +
      phases.map(function (p) {
        return '<button class="' + (!closed && round.status === p[0] ? 'on' : '') + '" data-act="admin-status" data-status="' + p[0] + '">' + p[1] + '</button>';
      }).join('') +
      (closed ? '<span class="pill closed" style="margin:3px 6px">회차종료</span>' : '') +
      '</div>';
  }
  function adminRounds(round) {
    var st = Core.statsFor(view.adminApps, view.adminVotes, round.id);
    var is11 = round.type === '11';
    return '<div class="card mt16">' +
      '<div class="row between"><div class="card-title">회차 상태</div>' + statusPill(round) + '</div>' +
      '<p class="card-sub">' + (is11 ? '1:1 촬영 콘텐츠' : '4:4 소개팅') + ' · ' + esc(Core.util.dateLabel(round.date)) + ' ' + esc(round.time) +
      '~' + esc(round.endTime) + '</p>' +
      '<div class="mt16">' + phaseSegment(round) + '</div>' +
      '<p class="tiny muted mt8">' + (round.status === 'voting'
        ? '지금 참가자 화면에서 마무리 선택을 제출할 수 있어요.'
        : round.status === 'revealed'
          ? '참가자 결과 화면이 열렸어요. 매칭 현황 탭에서 결과를 확인하세요.'
          : round.status === 'closed'
            ? '종료된 회차입니다. 입장 링크·QR이 모두 만료됐어요.'
            : '아직 투표가 열리지 않았어요. 현장에서 "진행중"으로 바꿔 주세요.') + '</p>' +
      '<div class="stats">' +
      '<div class="stat"><div class="n">' + st.apps + '</div><div class="l">신청</div></div>' +
      '<div class="stat"><div class="n">' + st.confirmed + '</div><div class="l">확정</div></div>' +
      '<div class="stat"><div class="n">' + st.paid + '</div><div class="l">입금</div></div>' +
      '<div class="stat"><div class="n">' + st.votes + '/' + (st.assigned || 8) + '</div><div class="l">투표 제출</div></div>' +
      '</div>' +
      summaryHtml(Core.capOf(round), st.confirmed,
        (view.adminWait || []).filter(function (w) { return w.status === 'waiting'; }).length) +
      '<div class="divider"></div>' +
      '<div class="kv"><span>날짜</span><b>' + esc(Core.util.dateLabel(round.date)) + ' ' + esc(round.time) + '</b></div>' +
      '<div class="kv"><span>장소</span><b>' + esc(round.place) + '</b></div>' +
      '<div class="kv"><span>참가비</span><b>' + money(round.fee) + ' (전액 선입금)</b></div>' +
      '<div class="kv"><span>참가 가능 출생연도</span><b>' + esc(Core.roundAgeLimitLabel(round) || '제한 없음 (전체)') + '</b></div>' +
      '<div class="kv"><span>공통 입장 코드</span><b>' + esc(round.joinCode) + '</b></div>' +
      (round.note ? '<div class="kv"><span>메모</span><b>' + esc(round.note) + '</b></div>' : '') +
      '<div class="row mt16"><button class="btn ghost sm" data-act="admin-editround" data-id="' + esc(round.id) + '">회차 정보 수정</button>' +
      '<button class="btn danger sm" data-act="admin-delround" data-id="' + esc(round.id) + '">회차 삭제</button></div>' +
      '</div>' +
      (view.roundFormOpen ? roundFormCard() : '');
  }
  /* 회차 만들기 / 수정 — 출생연도 제한(min~max) 입력 포함 */
  function roundFormCard() {
    var f = view.roundForm || {};
    var edit = view.roundFormMode === 'edit';
    return '<div class="card mt16">' +
      '<div class="card-title">' + (edit ? '회차 정보 수정' : '새 회차 만들기') + '</div>' +
      (view.roundError ? '<div class="form-error mt12">' + esc(view.roundError) + '</div>' : '') +
      '<div class="form-grid mt12">' +
      field('회차 이름', '<input type="text" data-field="title" value="' + esc(f.title || '') + '" placeholder="1월 10일 서울대입구 4:4">', true, true) +
      '<label class="field"><span class="lbl">종류</span><select data-field="type">' +
      '<option value="44"' + (f.type !== '11' ? ' selected' : '') + '>4:4 소개팅</option>' +
      '<option value="11"' + (f.type === '11' ? ' selected' : '') + '>1:1 촬영 콘텐츠</option></select></label>' +
      field('날짜', '<input type="date" data-field="date" value="' + esc(f.date || '') + '">', true) +
      field('시작 시간', '<input type="time" data-field="time" value="' + esc(f.time || '19:00') + '">') +
      field('종료 시간', '<input type="time" data-field="endTime" value="' + esc(f.endTime || '21:00') + '">') +
      field('장소', '<input type="text" data-field="place" value="' + esc(f.place || '') + '" placeholder="서울대입구역 4번 출구 도보 1분">', false, true) +
      field('참가비', '<input type="number" data-field="fee" value="' + esc(f.fee == null ? 30000 : f.fee) + '">') +
      '<div class="field"><span class="lbl">최소 출생연도</span>' +
      '<input type="text" data-field="minBirthYear" value="' + esc(f.minBirthYear == null ? '' : f.minBirthYear) + '" inputmode="numeric" maxlength="4" placeholder="비우면 전체 (예: 1986)"></div>' +
      '<div class="field"><span class="lbl">최대 출생연도</span>' +
      '<input type="text" data-field="maxBirthYear" value="' + esc(f.maxBirthYear == null ? '' : f.maxBirthYear) + '" inputmode="numeric" maxlength="4" placeholder="비우면 전체 (예: 2007)"></div>' +
      '</div>' +
      '<p class="tiny muted mt8">출생연도 제한을 비우면 모든 년생이 신청할 수 있어요. 지정하면 범위 밖 신청자는 그 회차를 선택할 수 없어요.</p>' +
      '<div class="row mt16"><button class="btn primary" data-act="' + (edit ? 'admin-saveround' : 'admin-createround') + '">' +
      (edit ? '수정 저장' : '회차 만들기') + '</button>' +
      '<button class="btn quiet" data-act="admin-roundform-close">닫기</button></div>' +
      '</div>';
  }
  function adminApps(round) {
    var apps = view.adminApps;
    if (!apps.length) return '<div class="card mt16 center muted">아직 신청자가 없어요.</div>';
    var conflicts = Core.avoidConflictsFor(apps, round.id);
    var conflictIds = {};
    conflicts.forEach(function (c) { conflictIds[c.requester.id] = true; conflictIds[c.target.id] = true; });
    var html = '<div class="card mt16"><div class="row between"><div class="card-title">신청자 ' + apps.length + '명</div></div>' +
      (conflicts.length ? '<div class="form-error mt12">⚠️ <b>지인 회피 충돌 ' + conflicts.length + '건</b>: ' +
        conflicts.map(function (c) {
          return esc(c.requester.name) + ' ↔ ' + esc(c.target.name) + ' (' + esc(c.reason) + ')';
        }).join(', ') + ' — 다른 회차로 이동을 권장해요.</div>' : '') +
      '<div class="table-wrap mt12"><table class="tbl"><thead><tr>' +
      '<th>입금</th><th>참가자</th><th>연락처</th><th>본인 사진</th><th>직업 · 지역</th><th>프로필</th><th>번호</th><th></th>' +
      '</tr></thead><tbody>';
    apps.forEach(function (a) {
      var numOptions = '<option value="">미배정</option>';
      for (var n = 1; n <= 4; n++) {
        numOptions += '<option value="' + n + '"' + (Number(a.number) === n ? ' selected' : '') + '>' + Core.util.numLabel(a.gender, n) + '</option>';
      }
      var avoidLabel = a.avoidNote ? '지인회피: ' + esc(a.avoidNote) + ' · ' : (a.avoidFriends ? '지인회피 · ' : '');
      html += '<tr>' +
        '<td><label class="check pay-check" title="입금 확인"><input type="checkbox" data-act="admin-paid" data-id="' + esc(a.id) + '" ' + (a.paid ? 'checked' : '') + '></label></td>' +
        '<td class="name">' + esc(a.name) + (conflictIds[a.id] ? ' <span class="badge warn" style="font-size:10px;padding:2px 6px">⚠️ 회피충돌</span>' : '') +
        '<span class="sub">' + Core.util.genderLabel(a.gender) + ' · ' + esc(ageText(a)) +
        (a.mbti ? ' · ' + esc(a.mbti) : '') + ' · ' + esc(a.channel) + '</span></td>' +
        '<td>' + esc(Core.util.formatPhone(a.phone) || a.phone) +
        '<span class="sub">뒷4 ' + esc(Core.util.last4(a.phone)) + ' · ' +
        (a.phoneVerified ? '<b style="color:var(--ok)">✓ 인증</b>' : '<span style="color:var(--danger)">미인증</span>') + '</span></td>' +
        '<td>' + appPhotosCell(a) + '</td>' +
        '<td>' + esc(a.job || '-') + '<span class="sub">' + esc(a.region || '-') + '</span></td>' +
        '<td>' + (a.height ? '<b>' + esc(a.height) + 'cm</b> · ' : '') + (a.mbti ? esc(a.mbti) : 'MBTI -') +
        '<span class="sub">이상형: ' + esc(a.ideal || '-') + '</span>' +
        '<span class="sub">이유: ' + esc(a.whyApply || '-') + '</span>' +
        '<span class="sub">' + avoidLabel + '알레르기: ' + esc(a.allergies) + '</span></td>' +
        '<td><select data-act="admin-assign" data-id="' + esc(a.id) + '">' + numOptions + '</select>' +
        '<button class="btn ' + (a.confirmed ? 'quiet settle-btn' : 'primary settle-btn') + '" data-act="admin-confirm" data-id="' + esc(a.id) + '">' +
        (a.confirmed ? '확정 취소' : '확정') + '</button>' +
        (a.confirmed ? '<span class="sub" style="color:var(--ok)">확정됨</span>' : '') + '</td>' +
        '<td><button class="btn quiet sm" data-act="admin-delapp" data-id="' + esc(a.id) + '" title="삭제">×</button></td>' +
        '</tr>';
    });
    return html + '</tbody></table></div></div>';
  }
  function appPhotosCell(a) {
    var urls = a.photoUrls || [];
    if (!urls.length) return '<span class="tiny muted">사진 없음</span>';
    return '<div class="thumb-row">' + urls.map(function (u, i) {
      return '<button type="button" class="thumb" data-act="admin-photo" data-id="' + esc(a.id) + '" data-i="' + i + '" title="사진 ' + (i + 1) + '">' +
        '<img src="' + esc(u) + '" alt="본인 사진 ' + (i + 1) + '"></button>';
    }).join('') + '</div>';
  }

  /* ---------- 운영자: 확정자 목록 (선발 확정 · 문자 보내기용) ----------
     이름·전화번호는 로그인한 운영자만 본다. 문자는 운영자가 자기 휴대폰으로 직접 보낸다(자동 발송 없음). */
  function selectedList() {
    return (view.adminApps || []).filter(function (a) { return a.confirmed; });
  }
  function contactsText(list) {
    return (list || []).map(function (a) {
      return a.name + ' ' + (Core.util.formatPhone(a.phone) || a.phone);
    }).join('\n');
  }
  function adminSelected(round) {
    var list = selectedList();
    var contacts = contactsText(list);
    var html = '<div class="card mt16">' +
      '<div class="row between"><div class="card-title">확정자 ' + list.length + '명</div>' + statusPill(round) + '</div>' +
      '<p class="card-sub">확정된 분들입니다. 연락처를 복사해 문자 앱에 붙여넣고, 문안을 보내 입금을 안내하세요. <b>문자는 직접 보내요(자동 발송 없음)</b>.</p>' +
      '<div class="mt12">' + summaryHtml(Core.capOf(round), Core.confirmedCount(Core.seatsOf(view.adminApps, round.id)), list.length) + '</div>' +
      '<div class="row mt12">' +
      '<button class="btn ghost sm" data-act="admin-selected-copy">연락처 전체 복사</button>' +
      '<button class="btn primary sm" data-act="admin-message" data-id="' + esc(round.id) + '">확정 문자 문안</button>' +
      '</div></div>';
    if (!list.length) {
      return html + '<div class="card mt16 center muted">아직 확정된 신청자가 없어요. 신청자 탭에서 [확정]을 누르면 여기에 쌓입니다.</div>';
    }
    html += '<div class="card mt16"><div class="table-wrap"><table class="tbl"><thead><tr>' +
      '<th>성별</th><th>이름</th><th>전화번호</th><th>신청 시각</th><th>입금 · 번호</th><th></th></tr></thead><tbody>';
    list.forEach(function (a) {
      var stamp = String(a.createdAt || '').replace('T', ' ').slice(5, 16);
      html += '<tr>' +
        '<td>' + esc(Core.util.genderLabel(a.gender)) +
        (a.number != null ? '<span class="sub">' + esc(Core.util.numLabel(a.gender, a.number)) + '</span>' : '<span class="sub">번호 미배정</span>') + '</td>' +
        '<td class="name">' + esc(a.name) + '<span class="sub">' + esc(ageText(a)) + (a.mbti ? ' · ' + esc(a.mbti) : '') + '</span></td>' +
        '<td>' + esc(Core.util.formatPhone(a.phone) || a.phone) + '</td>' +
        '<td class="tiny muted">' + esc(stamp || '-') + '</td>' +
        '<td>' + (a.paid ? '<span class="badge ok">입금 확인</span>' : '<span class="badge warn">입금 전</span>') +
        (a.number != null ? '<span class="sub">' + esc(Core.util.numLabel(a.gender, a.number)) + '</span>' : '') + '</td>' +
        '<td><div class="row" style="gap:6px">' +
        '<button class="btn quiet sm" data-act="admin-copy-phone" data-id="' + esc(a.id) + '">번호 복사</button>' +
        '<button class="btn ghost sm" data-act="admin-message-one" data-id="' + esc(a.id) + '">문안</button>' +
        '</div></td></tr>';
    });
    return html + '</tbody></table></div></div>' +
      '<div class="card mt16"><div class="card-title">확정 문자 문안 (미리보기)</div>' +
      '<p class="card-sub">이름을 비우면 공통 문안으로 보낼 수 있어요. 복사해서 문자 앱에 붙여넣고 필요하면 고쳐 보내세요.</p>' +
      '<pre class="msg-text">' + esc(Core.selectMessage(round, '', round.fee)) + '</pre>' +
      '<div class="row mt12"><button class="btn primary sm" data-act="admin-message-copy" data-id="' + esc(round.id) + '" data-name="">문안 복사</button></div>' +
      '</div>';
  }

  /* ---------- 운영자: 대기자 (정원 마감 회차) ----------
     이름·연락처·신청 시각은 여기(로그인한 운영자)에서만 보인다. */
  function adminWaiting(round) {
    var list = view.adminWait || [];
    var waiting = list.filter(function (w) { return w.status === 'waiting'; });
    var promoted = list.filter(function (w) { return w.status === 'promoted'; });
    var st = Core.seatsOf(view.adminApps, round.id);
    var confirmed = Core.confirmedCount(st);
    var full = Core.roundIsFull(round, st);
    var html = '<div class="card mt16">' +
      '<div class="row between"><div class="card-title">대기자</div>' + statusPill(round) + '</div>' +
      '<p class="card-sub">정원이 다 찬 회차예요. 자리가 나면 대기 순서대로 <b>확정으로 올리기</b>를 누르고, 아래 <b>본 신청 링크</b>를 문자로 보내 주세요. (자동 발송은 하지 않아요)</p>' +
      summaryHtml(Core.capOf(round), confirmed, waiting.length) +
      (full ? '' : '<p class="tiny muted mt8">지금은 자리가 남아 있어요 (' + Core.seatsLeftOf(round, st) + '자리). 정원이 차면 자동으로 대기 신청을 받아요.</p>') +
      '</div>';
    html += '<div class="card mt16">' +
      '<div class="row between"><div class="card-title">대기 ' + waiting.length + '명</div>' +
      (promoted.length ? '<span class="badge ok">확정 안내함 ' + promoted.length + '명</span>' : '') + '</div>';
    if (!list.length) {
      return html + '<p class="muted small mt12">아직 대기 신청이 없어요. 정원이 다 차면 신청 화면의 버튼이 「대기 신청하기」로 바뀌고, 여기에 쌓입니다.</p></div>';
    }
    html += '<div class="table-wrap mt12"><table class="tbl"><thead><tr>' +
      '<th>신청 시각</th><th>이름</th><th>연락처</th><th>상태</th><th></th></tr></thead><tbody>';
    list.forEach(function (w) {
      var isP = w.status === 'promoted';
      var state = isP ? '<span class="badge ok">확정 안내함</span>'
        : (w.status === 'canceled' ? '<span class="badge dim">취소</span>' : '<span class="badge warn">대기 중</span>');
      var stamp = String(w.createdAt || '').replace('T', ' ').slice(5, 16);
      html += '<tr>' +
        '<td class="tiny muted">' + esc(stamp || '-') + '</td>' +
        '<td class="name">' + esc(w.name) + (isP && w.promotedAt ? '<span class="sub">확정 ' + esc(String(w.promotedAt).replace('T', ' ').slice(5, 16)) + '</span>' : '') + '</td>' +
        '<td>' + esc(Core.util.formatPhone(w.phone) || w.phone) + '<span class="sub">뒷4 ' + esc(Core.util.last4(w.phone)) + '</span></td>' +
        '<td>' + state + '</td>' +
        '<td><div class="row" style="gap:6px">' +
        (isP
          ? '<button class="btn ghost sm" data-act="admin-wait-copy" data-id="' + esc(w.id) + '">본 신청 링크 복사</button>' +
            '<button class="btn quiet sm" data-act="admin-wait-restore" data-id="' + esc(w.id) + '">대기로 되돌리기</button>'
          : '<button class="btn primary sm" data-act="admin-wait-promote" data-id="' + esc(w.id) + '">확정으로 올리기</button>') +
        '<button class="btn quiet sm" data-act="admin-wait-del" data-id="' + esc(w.id) + '" title="대기자 삭제">×</button>' +
        '</div></td></tr>';
    });
    return html + '</tbody></table></div></div>';
  }
  function adminPlace(round) {
    var is11 = round.type === '11';
    var html = '<div class="card mt16">' +
      '<div class="row between"><div class="card-title">공통 입장 — 현장 QR 1개로 모두 입장</div>' + statusPill(round) + '</div>' +
      '<p class="card-sub">이 QR 하나만 테이블에 붙여두면 참가자가 <b>이름 + 휴대폰 뒷 4자리</b>로 바로 들어옵니다.</p>' +
      '<div class="row mt16" style="align-items:center;gap:14px">' +
      '<div class="qr-mini">' + (round.status === 'closed' ? expiredQr() : QR.svg(joinLink(round.joinCode), { px: 104, quiet: 1 })) + '</div>' +
      '<div class="grow">' +
      '<div class="tiny muted">공통 입장 코드</div>' +
      '<div style="font-size:24px;font-weight:800;letter-spacing:.16em">' + esc(round.joinCode) + '</div>' +
      '<div class="mini-link mt8">' + esc(joinLink(round.joinCode)) + '</div>' +
      '</div></div>' +
      '<div class="row mt16">' +
      '<button class="btn primary sm" data-act="admin-copy" data-kind="common" data-id="' + esc(round.id) + '">공통 링크 복사</button>' +
      '<button class="btn ghost sm" data-act="admin-qr" data-kind="common" data-id="' + esc(round.id) + '">QR 크게보기</button>' +
      '<button class="btn ghost sm" data-act="admin-print" data-id="' + esc(round.id) + '">QR 인쇄</button>' +
      '<button class="btn ghost sm" data-act="admin-reissue" data-id="' + esc(round.id) + '">코드 재발급</button>' +
      '</div>' +
      '<p class="tiny muted mt12">확정 명단에 없는 번호는 거부됩니다. 회차를 종료하면 이 QR도 함께 만료돼요.</p>' +
      '</div>';

    if (is11) {
      var list = view.adminApps;
      html += '<div class="card mt16"><div class="card-title">1:1 촬영 참가자</div>' +
        '<p class="card-sub">확정하면 공통 입장으로 들어올 수 있어요. (번호 대신 확정 여부로 명단을 확인합니다)</p>' +
        (list.length ? '<div class="slot-grid mt16">' + list.map(function (a) {
          return '<div class="slot ' + (a.confirmed ? 'filled' : '') + '">' +
            '<div class="no">' + Core.util.genderLabel(a.gender) + ' · ' + esc(ageText(a)) + '</div>' +
            '<div class="nm">' + esc(a.name) + '</div>' +
            '<div class="jb">' + esc(a.job || '') + (a.mbti ? ' · ' + esc(a.mbti) : '') + '</div>' +
            '<div class="acts">' +
            '<button class="btn ghost sm" data-act="admin-confirm" data-id="' + esc(a.id) + '">' + (a.confirmed ? '확정 취소' : '확정') + '</button>' +
            '</div></div>';
        }).join('') + '</div>' : '<p class="muted small mt12">신청자가 없어요.</p>') +
        '</div>';
      return html;
    }

    html += '<div class="card mt16">' +
      '<div class="row between"><div class="card-title">좌석 배치 (남1~4 · 여1~4)</div>' +
      '<span class="tiny muted">번호를 배정하면 확정 + 입장 명단에 들어가요</span></div>' +
      '<div class="row mt12">' +
      '<button class="btn ghost sm" data-act="admin-auto" data-id="' + esc(round.id) + '">자동 배치</button>' +
      '</div>';
    ['M', 'F'].forEach(function (g) {
      html += '<div class="section-title">' + Core.util.genderLabel(g) + '</div><div class="slot-grid">';
      for (var n = 1; n <= 4; n++) {
        var a = Core.slotApp(view.adminApps, round.id, g, n);
        if (a) {
          html += '<div class="slot filled">' +
            '<div class="no">' + Core.util.numLabel(g, n) + '</div>' +
            '<div class="nm">' + esc(a.name) + '</div>' +
            '<div class="jb">' + esc(a.job || '') + (a.mbti ? ' · ' + esc(a.mbti) : '') + '</div>' +
            '<div class="acts">' +
            '<button class="btn quiet sm" data-act="admin-unassign" data-id="' + esc(a.id) + '">해제</button>' +
            '</div></div>';
        } else {
          html += '<div class="slot"><div class="no">' + Core.util.numLabel(g, n) + '</div>' +
            '<div class="empty">비어 있음</div>' + assignSelect(round, g, n) + '</div>';
        }
      }
      html += '</div>';
    });
    return html + '</div>';
  }
  function assignSelect(round, gender, num) {
    var candidates = view.adminApps.filter(function (a) { return a.gender === gender && a.number == null; });
    if (!candidates.length) return '<div class="tiny muted" style="margin-top:auto">배정할 신청자가 없어요</div>';
    return '<select data-act="admin-assign-slot" data-gender="' + gender + '" data-num="' + num + '" style="margin-top:auto">' +
      '<option value="">＋ 신청자 선택</option>' +
      candidates.map(function (a) {
        return '<option value="' + esc(a.id) + '">' + esc(a.name) + (a.paid ? '' : ' (입금 전)') + '</option>';
      }).join('') + '</select>';
  }
  function expiredQr() {
    return '<div style="width:104px;height:104px;display:grid;place-items:center;background:#F1EAE0;border-radius:10px;color:var(--muted);font-size:11px;font-weight:800;text-align:center">만료됨</div>';
  }
  function adminMatch(round) {
    var apps = Core.assignedFor(view.adminApps, round.id);
    if (!apps.length) return '<div class="card mt16 center muted">배치된 참가자가 없어요. 배치 · 입장 QR 탭에서 번호를 배정해 주세요.</div>';
    var mutual = 0, almost = 0, none = 0, novote = 0;
    var rows = apps.map(function (a) {
      var r = Core.matchResult(a, view.adminApps, view.adminVotes);
      if (r.kind === 'success') mutual++;
      else if (r.kind === 'almost') almost++;
      else if (r.kind === 'none') none++;
      else novote++;
      var choice = r.myChoice ? Core.util.numLabel(Core.util.partnerGender(a.gender), r.myChoice) : '<span class="muted">미제출</span>';
      var chosen = r.chosen.length
        ? r.chosen.map(function (c) { return Core.util.numLabel(c.gender, c.number) + ' <span class="sub" style="display:inline">' + esc(c.name) + '</span>'; }).join(', ')
        : '<span class="muted">-</span>';
      var badge = r.kind === 'success' ? '<span class="badge ok">쌍방 매칭 ❤️</span>'
        : r.kind === 'almost' ? '<span class="badge warn">한쪽만 선택</span>'
          : r.kind === 'novote' ? '<span class="badge dim">미제출</span>'
            : '<span class="badge dim">선택 없음</span>';
      var cls = r.kind === 'success' ? 'mutual' : r.kind === 'almost' ? 'almost' : r.kind === 'none' ? 'none' : '';
      return '<tr class="' + cls + '"><td class="name">' + Core.util.numLabel(a.gender, a.number) +
        '<span class="sub">' + esc(a.name) + '</span></td><td>' + choice + '</td><td>' + chosen + '</td><td>' + badge + '</td></tr>';
    }).join('');

    var interests = view.adminInterests;
    var waiting = interests.filter(function (i) { return i.status === 'requested'; }).length;
    var linked = interests.filter(function (i) { return i.status === 'accepted'; }).length;
    var declined = interests.filter(function (i) { return i.status === 'declined'; }).length;

    var interestRows = interests.map(function (i) {
      var from = appOf(i.fromId), to = appOf(i.toId);
      var who = function (a) {
        if (!a) return '-';
        var label = a.number != null ? Core.util.numLabel(a.gender, a.number) : a.name;
        return '<span class="name" style="font-weight:800">' + esc(label) + '</span><span class="sub">' + esc(a.name) + '</span>';
      };
      var st = i.status === 'accepted'
        ? '<span class="badge ok">수락 완료 · 연락처 공개</span>'
        : i.status === 'declined'
          ? '<span class="badge dim">거절</span>'
          : '<span class="badge warn">요청 대기</span>';
      return '<tr><td>' + who(from) + '</td><td>' + who(to) + '</td><td>' + st + '</td>' +
        '<td class="tiny muted">' + esc(String(i.createdAt || '').replace('T', ' ').slice(5, 16)) + '</td></tr>';
    }).join('');

    return '<div class="card mt16">' +
      '<div class="row between"><div class="card-title">매칭 집계</div>' + statusPill(round) + '</div>' +
      '<div class="match-summary">' +
      '<span class="pill revealed">쌍방 매칭 ' + mutual + '쌍</span>' +
      '<span class="pill voting">한쪽만 ' + almost + '명</span>' +
      '<span class="pill">선택 없음 ' + none + '명</span>' +
      '<span class="pill">미제출 ' + novote + '명</span>' +
      '</div>' +
      '<div class="table-wrap"><table class="tbl match-table"><thead><tr>' +
      '<th>참가자</th><th>선택한 상대</th><th>나를 선택한 사람</th><th>결과</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="tiny muted mt12">※ 투표는 회차 상태가 "진행중"일 때만 받을 수 있어요. 결과는 참가자 화면과 같은 규칙으로 계산됩니다.</p>' +
      '</div>' +
      '<div class="card mt16"><div class="card-title">2차 연결 (대화 요청) ' + (interests.length ? '(' + interests.length + ')' : '') + '</div>' +
      '<div class="match-summary">' +
      '<span class="pill voting">요청 대기 ' + waiting + '</span>' +
      '<span class="pill revealed">수락 완료 ' + linked + '</span>' +
      '<span class="pill">거절 ' + declined + '</span>' +
      '</div>' +
      (interests.length
        ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>요청한 사람</th><th>받은 사람</th><th>상태</th><th>요청 시각</th></tr></thead><tbody>' +
        interestRows + '</tbody></table></div>'
        : '<p class="muted small mt8">아직 없어요. 한쪽만 선택한 참가자가 결과 화면에서 [〇〇님과 대화해 보기]를 누르면 여기에 쌓입니다.</p>') +
      '</div>' +
      adminMemoCard(apps);
  }
  function adminMemoCard(apps) {
    var memoRows = apps.map(function (a) {
      var parsed = Core.parseMemo(a.memo);
      var partnerG = Core.util.partnerGender(a.gender);
      var items = [];
      for (var n = 1; n <= 4; n++) {
        var txt = String(parsed[String(n)] || '').trim();
        if (txt) {
          items.push('<div style="margin-bottom:4px"><b>' + Core.util.numLabel(partnerG, n) + '</b> ' + esc(txt) + '</div>');
        }
      }
      if (!items.length) return '';
      return '<tr><td class="name">' + Core.util.numLabel(a.gender, a.number) +
        '<span class="sub">' + esc(a.name) + '</span></td><td>' + items.join('') + '</td></tr>';
    }).filter(Boolean).join('');
    return '<div class="card mt16"><div class="card-title">참가자 상대방 메모</div>' +
      (memoRows
        ? '<div class="table-wrap mt12"><table class="tbl"><thead><tr><th>작성자</th><th>상대방별 메모</th></tr></thead><tbody>' + memoRows + '</tbody></table></div>'
        : '<p class="muted small mt8">아직 참가자가 작성한 메모가 없어요.</p>') +
      '</div>';
  }

  /* ============================================================
     투표 · 매칭 (참가자)
     ============================================================ */
  function voteView() {
    var html = '<div class="wrap">';

    if (view.entryLoading) return html + loadingCard('입장 정보를 확인하고 있어요…') + foot() + '</div>';

    if (view.entry) {
      var e = view.entry;
      if (!e.ok) return html + blockCard(e) + foot() + '</div>';
      if (e.phase === 'preview') return html + previewCard(e) + foot() + '</div>';
      return html + participantView(e) + '</div>';
    }

    if (view.joinCode) {
      var round = null;
      for (var i = 0; i < view.rounds.length; i++) {
        if (String(view.rounds[i].joinCode || '').toUpperCase() === view.joinCode) round = view.rounds[i];
      }
      if (!round) {
        if (!view.ready && view.loading) return html + loadingCard() + foot() + '</div>';
        return html + '<div class="card block-card"><div class="icon">🔗</div><h2>링크를 확인해 주세요</h2>' +
          '<p class="muted small">공통 입장 코드가 맞지 않아요. 현장에 붙은 QR을 다시 찍거나 진행자에게 문의해 주세요.</p>' +
          '<button class="btn ghost sm mt16" data-act="entry-landing">직접 입장하기</button></div>' + foot() + '</div>';
      }
      return html + commonEntryCard(round) + foot() + '</div>';
    }

    if (!view.ready) {
      return html + (view.loadError ? errorCard(view.loadError) : loadingCard('회차를 불러오는 중…')) + foot() + '</div>';
    }
    return html + entryLanding() + foot() + '</div>';
  }

  /* ---------- 신청 확인 내역 (본 행사 입장 전) ---------- */
  function previewCard(e) {
    var app = e.app, round = e.round;
    var paid = !!app.paid;
    var html = '<div class="card preview-card">' +
      '<div class="p-hero"><div class="p-badge">신청 확인 · ' + esc(Core.util.dateLabel(round.date)) + ' ' + esc(round.time) + '</div>' +
      '<h2>신청 확인 내역</h2>' +
      '<p>' + esc(app.name) + '님, 신청 내역을 확인해 주세요.</p>' +
      '<div class="row mt12" style="justify-content:center">' + statusPill(round) + '</div></div>' +
      '<div class="divider"></div>' +
      '<div class="kv"><span>신청자</span><b>' + esc(app.name) + ' · ' + esc(Core.util.genderLabel(app.gender)) + '</b></div>' +
      '<div class="kv"><span>신청 회차</span><b>' + esc(Core.util.dateLabel(round.date)) + ' ' + esc(round.time) + '</b></div>' +
      '<div class="kv"><span>장소</span><b>' + esc(round.place) + '</b></div>' +
      (app.number != null ? '<div class="kv"><span>배정 번호</span><b>' + esc(Core.util.numLabel(app.gender, app.number)) + '</b></div>' : '') +
      '<div class="kv"><span>선발 · 입금</span><b style="color:' + (paid ? 'var(--ok)' : 'var(--warn)') + '">' +
      esc(Core.applyStateLabel(app, round)) + '</b></div>';

    html += refundRules();
    html += '<div class="form-note mt16"><b>본 행사 입장은 시작 30분 전부터 열립니다.</b>' +
      (e.opensAt ? '<br>' + esc(Core.util.dateLabel(round.date)) + ' ' + esc(e.opensAt) + '부터 이 화면에서 입장할 수 있어요.' : '') +
      '<br>입장이 열리면 이 화면이 본 행사 화면으로 바뀝니다.</div>';
    html += '<div class="row mt24" style="justify-content:center">' +
      '<button class="btn primary sm" data-act="entry-check">입장 가능한지 다시 확인</button>' +
      '<button class="btn quiet sm" data-act="entry-logout">처음으로</button></div>';
    return html + '</div>';
  }

  function blockCard(e) {
    var map = {
      invalid: ['🔗', '링크를 확인해 주세요', '주소가 만료됐거나 잘못 입력됐어요. 받은 링크를 다시 열어 주세요.'],
      closed: ['⏰', '종료된 회차입니다', '이 회차의 입장 QR은 만료됐어요. 다음 회차 안내를 기다려 주세요.'],
      locked: ['🔒', '잠시 입장이 멈춰 있어요', '지금은 입장이 잠시 멈춰 있어요. 진행자에게 말씀해 주세요.'],
      roster: ['🙅', '확정 명단에 없어요', '이 회차에 확정된 참가자만 입장할 수 있어요. 이름과 번호를 확인하거나 진행자에게 문의해 주세요.']
    };
    var code = e.error || 'invalid';
    var m = map[code] || map.invalid;
    var reason = e.reason || '';
    /* 서버가 돌려준 안내 문구를 그대로 살린다 */
    if (reason && !/명단에 없어요|찾을 수 없어요/.test(reason)) m = [m[0], reason.indexOf('종료') >= 0 ? '종료된 회차입니다' : (reason.indexOf('잠금') >= 0 ? '잠시 입장이 멈춰 있어요' : m[1]), reason];
    return '<div class="card block-card"><div class="icon">' + m[0] + '</div><h2>' + esc(m[1]) + '</h2>' +
      '<p class="muted small">' + esc(m[2]) + '</p>' +
      '<div class="row mt24" style="justify-content:center"><button class="btn ghost sm" data-act="entry-logout">처음으로</button>' +
      '<button class="btn quiet sm" data-act="mode" data-mode="apply">신청 페이지</button></div></div>';
  }

  function entryLanding() {
    var rounds = view.rounds.filter(function (r) { return r.status !== 'closed'; });
    var selected = view.entryRoundId || (rounds[0] ? rounds[0].id : '');
    view.entryRoundId = selected;
    return '<div class="page-head"><div class="kicker">현장 입장 · 투표 · 결과</div><h1>투표·매칭</h1>' +
      '<p>현장에 붙은 QR을 찍거나 아래에서 회차를 고르고<br>이름과 휴대폰 번호로 입장해 주세요.</p></div>' +
      '<div class="card">' + commonForm(selected, rounds) + '</div>' +
      '<p class="tiny muted center mt16">입장은 공통 QR · 공통 링크 하나로만 진행돼요. 본 행사 입장은 시작 30분 전부터 열립니다.</p>';
  }
  function commonForm(selected, rounds) {
    rounds = rounds || view.rounds.filter(function (r) { return r.status !== 'closed'; });
    return '<div>' +
      '<label class="field"><span class="lbl">회차 <b>*</b></span><select data-field="entryRoundId">' +
      (rounds.length ? rounds.map(function (r) {
        return '<option value="' + esc(r.id) + '"' + (r.id === selected ? ' selected' : '') + '>' +
          esc(r.title) + ' · ' + esc(Core.STATUS_LABEL[r.status] || r.status) + '</option>';
      }).join('') : '<option value="">진행 중인 회차가 없어요</option>') +
      '</select></label>' +
      '<div class="form-grid mt12">' +
      field('이름', '<input type="text" data-field="entryName" value="' + esc(view.entryName) + '" placeholder="신청할 때 적은 이름" autocomplete="name">', true) +
      field('휴대폰 뒷 4자리', '<input type="tel" data-field="entryPhone" value="' + esc(view.entryPhone) + '" placeholder="0000" inputmode="numeric" maxlength="13" autocomplete="tel">', true) +
      '</div>' +
      (view.entryError ? '<div class="form-error mt12">' + esc(view.entryError) + '</div>' : '') +
      '<button class="btn primary block mt16" data-act="entry-common">입장하기</button>' +
      '<p class="tiny muted center mt12">전체 번호(010-1234-5678)를 넣어도 돼요. 본 행사 입장은 시작 30분 전부터, 확정 명단(번호 배정)에 있는 분만 가능해요.</p>' +
      '</div>';
  }
  function commonEntryCard(round) {
    view.entryRoundId = round.id;
    return '<div class="page-head"><div class="kicker">공통 입장</div><h1>' + esc(round.title) + '</h1>' +
      '<p>' + esc(Core.util.dateLabel(round.date)) + ' ' + esc(round.time) + ' · ' + esc(round.place) + '</p></div>' +
      '<div class="card"><div class="row" style="justify-content:center">' + statusPill(round) + '</div>' +
      commonForm(round.id, [round]) + '</div>';
  }

  function participantView(e) {
    var app = e.app, round = e.round;
    var is11 = round.type === '11';
    var label = app.number ? Core.util.numLabel(app.gender, app.number) : app.name + '님';
    var html = '<div class="p-hero">' +
      '<div class="p-badge">' + (is11 ? '1:1 촬영 콘텐츠' : '4:4 소개팅') + ' · ' + esc(Core.util.dateLabel(round.date)) + ' ' + esc(round.time) + '</div>' +
      '<h2>안녕하세요, ' + esc(label) + '!</h2>' +
      '<p>' + esc(app.name) + '님 · ' + esc(round.place) + '</p>' +
      '<div class="row mt12" style="justify-content:center">' + statusPill(round) + '</div>' +
      (app.number == null ? '<p class="tiny mt12" style="color:var(--warn)">아직 번호가 배정되지 않았어요. 진행자에게 문의해 주세요.</p>' : '') +
      '</div>';

    html += incomingCard(e);
    html += '<div class="card mt16"><div class="card-title">오늘의 진행</div>' + timelineHtml(round, app) + '</div>';

    if (!is11) {
      html += memoCard(app);
      html += voteCard(e);
      html += resultCard(e);
    } else {
      html += '<div class="card mt16"><div class="card-title">촬영 안내</div>' +
        '<p class="small mt8">' + esc(round.note || '인터뷰 형식으로 편하게 촬영해요.') + '</p>' +
        '<ul class="rules mt12"><li>도착 15분 전 여유 있게 와 주세요.</li>' +
        '<li>촬영본은 릴스·유튜브 2차 편집에 사용될 수 있어요(신청 시 동의).</li>' +
        '<li>누멜티 제품이 화면에 함께 노출됩니다.</li></ul></div>';
    }

    html += '<div class="foot-note">문의: 070-8979-4818 (카카오톡 @누멜티)<br>' +
      '개인정보는 행사 종료 후 30일 이내 파기됩니다.</div>' +
      '<div class="row mt16" style="justify-content:center"><button class="btn quiet sm" data-act="entry-logout">처음으로</button></div>';
    return html;
  }

  /* 나를 선택해 준 사람이 보낸 '대화 요청' — 결과 화면 위에 뜬다. */
  function incomingCard(e) {
    if (e.round.type === '11') return '';
    var list = e.incomingInterests || [];
    if (!list.length) return '';
    var out = '';
    list.forEach(function (it) {
      var who = it.fromNumber ? Core.util.numLabel(it.fromGender, it.fromNumber) : (it.fromName || '') + '님';
      if (it.status === 'requested') {
        out += '<div class="card mt16 req-card">' +
          '<div class="req-emoji">💌</div>' +
          '<div class="req-title">' + esc(who) + '님이 대화를 요청했습니다</div>' +
          '<p class="small muted mt8">' + esc(it.fromName) + (it.fromMbti ? ' · ' + esc(it.fromMbti) : '') +
          '<br>연락처를 공개할까요? 수락하면 서로 번호가 열려요.</p>' +
          '<div class="req-actions mt16">' +
          '<button class="btn primary sm" data-act="entry-accept" data-id="' + esc(it.id) + '">수락하고 연락처 보기</button>' +
          '<button class="btn ghost sm" data-act="entry-decline" data-id="' + esc(it.id) + '">정중히 거절</button>' +
          '</div></div>';
      } else if (it.status === 'accepted') {
        out += '<div class="card mt16 req-card ok">' +
          '<div class="req-emoji">✅</div>' +
          '<div class="req-title">' + esc(who) + '님과 대화가 연결됐어요</div>' +
          '<div class="contact mt12">' + esc(it.fromPhone || '') + '</div>' +
          '<div class="row mt12" style="justify-content:center">' +
          '<button class="btn ghost sm" data-act="entry-copy" data-text="' + esc(it.fromPhone || '') + '">연락처 복사</button></div>' +
          '<p class="tiny muted mt8">서로 수락해서 연락처가 공개됐어요.</p></div>';
      } else if (it.status === 'declined') {
        out += '<div class="card mt16 req-card dim">' +
          '<div class="req-title">' + esc(who) + '님의 대화 요청을 정중히 거절했어요</div>' +
          '<p class="tiny muted mt8">연락처는 공개되지 않아요.</p></div>';
      }
    });
    return out;
  }

  function timelineHtml(round, app) {
    var items = [];
    if (round.type === '11') {
      items = [
        { t: timeAdd(round.time, -15), d: '스튜디오 도착', s: '의상·소품 확인' },
        { t: round.time, d: '촬영 시작', s: '인터뷰 20분 + 자유 대화 20분' },
        { t: timeAdd(round.time, 40), d: '제품 컷 촬영', s: '누멜티 쉐이크와 함께' },
        { t: timeAdd(round.time, 60), d: '마무리', s: '편집본 공유 일정 안내' }
      ];
    } else {
      var base = app.number || 1;
      var partner = function (k) { return ((base - 1 + k) % 4) + 1; };
      items.push({ t: timeAdd(round.time, -10), d: '체크인 · 번호 확인', s: 'QR 입장 후 자리 안내' });
      for (var k = 0; k < 4; k++) {
        items.push({
          t: timeAdd(round.time, k * 25),
          d: (k + 1) + '라운드',
          s: app.number ? Core.util.numLabel(Core.util.partnerGender(app.gender), partner(k)) + '와 25분' : '25분 대화'
        });
      }
      items.push({ t: timeAdd(round.time, 100), d: '마무리 선택', s: '마음이 가는 번호 1명에게' });
      items.push({ t: timeAdd(round.time, 120), d: '결과 공개', s: '쌍방 매칭 확인' });
    }
    var nowMin = nowMinutes();
    return '<ul class="timeline">' + items.map(function (it) {
      var m = toMinutes(it.t);
      var isNow = nowMin >= m && nowMin < m + 25 && round.status !== 'closed';
      return '<li class="' + (isNow ? 'now' : '') + '"><span class="t">' + it.t + '</span>' +
        '<span class="d">' + it.d + '<small>' + it.s + '</small></span></li>';
    }).join('') + '</ul>';
  }
  function toMinutes(t) { var p = String(t).split(':'); return Number(p[0]) * 60 + Number(p[1] || 0); }
  function nowMinutes() { var d = new Date(); return d.getHours() * 60 + d.getMinutes(); }

  function memoCard(app) {
    if (app.number == null) return '';
    var memos = view.memo || {};
    var html = '<div class="card mt16"><div class="card-title">상대방 메모장</div>' +
      '<p class="card-sub">라운드가 끝날 때마다 한 줄씩 적어두면 선택할 때 도움이 돼요.</p>' +
      '<div class="memo-list">';
    for (var n = 1; n <= 4; n++) {
      var val = memos[String(n)] || '';
      html += '<div class="memo"><div class="h"><span>' + Core.util.numLabel(Core.util.partnerGender(app.gender), n) + '</span>' +
        '<span class="saved" data-memo-saved="' + n + '">' + (val ? '저장됨' : '') + '</span></div>' +
        '<textarea data-act="entry-memo" data-num="' + n + '" placeholder="첫인상, 대화 주제, 다시 만나고 싶은지…">' + esc(val) + '</textarea></div>';
    }
    return html + '</div></div>';
  }

  function voteCard(e) {
    var app = e.app, round = e.round;
    if (app.number == null) {
      return '<div class="card mt16"><div class="card-title">마무리 선택</div>' +
        '<p class="muted small mt8">번호가 배정되면 선택할 수 있어요.</p></div>';
    }
    var target = Core.util.partnerGender(app.gender);
    var html = '<div class="card mt16"><div class="card-title">마무리 선택</div>';
    if (round.status === 'open') {
      return html + '<p class="muted small mt8">투표는 현장에서 열려요. 진행자가 "투표 열림"으로 바꾸면 여기서 선택할 수 있어요.</p></div>';
    }
    if (round.status === 'revealed' || round.status === 'closed') {
      return html + '<p class="muted small mt8">' + (e.myVote
        ? '제출한 선택: <b>' + Core.util.numLabel(target, e.myVote) + '</b>'
        : '이번 회차에는 선택을 제출하지 않았어요.') + '</p></div>';
    }
    html += '<p class="card-sub">' + (e.myVote ? '선택을 제출했어요. 결과 공개 전까지 바꿀 수 있어요.' : '마음이 가는 번호 하나를 골라 주세요. 결과 공개 전엔 바꿀 수 있어요.') + '</p>';
    html += '<div class="vote-grid">';
    for (var n = 1; n <= 4; n++) {
      var memo = String((view.memo || {})[String(n)] || '').trim();
      var on = (view.votePick === n || (!view.votePick && Number(e.myVote) === n));
      html += '<button class="vote-opt ' + (on ? 'on' : '') + '" data-act="entry-vote" data-num="' + n + '">' +
        Core.util.numLabel(target, n) +
        (memo ? '<small>' + esc(memo.slice(0, 18)) + (memo.length > 18 ? '…' : '') + '</small>' : '<small>메모 없음</small>') +
        '</button>';
    }
    html += '</div>' +
      '<button class="btn primary block mt16" data-act="entry-vote-submit"' + (view.busy === 'vote' ? ' disabled' : '') + '>' +
      (view.busy === 'vote' ? '제출 중…' : (e.myVote ? '선택 바꾸기' : '선택 제출하기')) + '</button>' +
      '<p class="tiny muted center mt8">결과는 회차가 "결과공개"로 바뀌면 열려요.</p></div>';
    return html;
  }

  function resultModel(e) {
    var chosen = e.chosenBy || [];
    var kind;
    if (e.partner) kind = 'success';
    else if (e.myVote == null) kind = 'novote';
    else if (chosen.length) kind = 'almost';
    else kind = 'none';
    return { kind: kind, chosen: chosen, sent: e.sentInterests || [], partner: e.partner || null, myVote: e.myVote };
  }

  function resultCard(e) {
    var app = e.app, round = e.round;
    if (app.number == null) return '';
    var revealed = round.status === 'revealed' || round.status === 'closed';
    if (!revealed) return '';
    var r = resultModel(e);
    return resultHtml(e, r);
  }

  function resultHtml(e, r) {
    var app = e.app;
    var html = '<div class="card mt16 result-card ' + (r.kind === 'success' ? 'success' : r.kind === 'almost' ? 'almost' : 'none') + '">';

    if (r.kind === 'success') {
      var m = r.partner;
      html += '<div class="result-emoji">🎉</div>' +
        '<div class="big">축하합니다!<br>' + Core.util.numLabel(m.gender, m.number) + '님과 <em>매칭</em>되었습니다</div>' +
        '<div class="person-line mt12"><b>' + esc(m.name) + '</b>' +
        (m.mbti ? '<span>·</span><span>' + esc(m.mbti) + '</span>' : '') + '</div>' +
        (m.intro ? '<p class="small muted mt8">"' + esc(m.intro) + '"</p>' : '') +
        '<div class="contact">' + esc(m.phone) + '</div>' +
        '<p class="tiny muted mt12">서로 선택했으니 연락처가 열렸어요. 오늘 안에 가볍게 인사해 보세요.</p>' +
        '<div class="row mt16" style="justify-content:center"><button class="btn ghost sm" data-act="entry-copy" data-text="' + esc(m.phone) + '">연락처 복사</button></div>';
    } else if (r.kind === 'almost') {
      var pick = r.chosen[0];
      var names = r.chosen.map(function (c) { return Core.util.numLabel(c.gender, c.number); }).join(', ');
      var it = null;
      for (var i = 0; i < r.sent.length; i++) if (r.sent[i].toId === pick.id) it = r.sent[i];
      html += '<div class="result-emoji">💌</div>' +
        '<div class="big">아쉽게도 매칭에 실패했습니다.<br>하지만 <em>' + esc(names) + '</em>님이<br>당신을 선택했습니다</div>' +
        '<div class="person-line mt12"><b>' + esc(pick.name) + '</b>' +
        (pick.mbti ? '<span>·</span><span>' + esc(pick.mbti) + '</span>' : '') + '</div>' +
        (pick.intro ? '<p class="small muted mt8">"' + esc(pick.intro) + '"</p>' : '');
      if (it && it.status === 'accepted') {
        html += '<div class="contact">' + esc(it.targetPhone || '') + '</div>' +
          '<p class="tiny muted mt8">수락이 확인돼 서로 연락처가 열렸어요.</p>' +
          (it.targetPhone ? '<div class="row mt12" style="justify-content:center"><button class="btn ghost sm" data-act="entry-copy" data-text="' + esc(it.targetPhone) + '">연락처 복사</button></div>' : '');
      } else if (it && it.status === 'requested') {
        html += '<div class="req-state mt16">💌 대화 요청을 보냈어요<br><b>상대 수락을 기다리는 중</b></div>' +
          '<p class="tiny muted mt8">' + esc(names) + '님이 수락하면 서로 연락처가 열려요.</p>';
      } else if (it && it.status === 'declined') {
        html += '<p class="small mt16">' + esc(names) + '님이 이번엔 대화를 정중히 사양했어요.</p>' +
          '<p class="tiny muted mt8">연락처는 공개되지 않았어요.</p>';
      } else {
        html += '<button class="btn primary mt16" data-act="entry-interest" data-id="' + esc(pick.id) + '">' + esc(names) + '님과 대화해 보기</button>' +
          '<p class="tiny muted mt8">' + esc(names) + '님이 수락하면 서로 연락처가 열려요.</p>';
      }
      html += '<p class="tiny muted mt16">' + esc(pick.name) + '님은 ' + Core.util.numLabel(app.gender, app.number) + '님을 선택했어요.</p>';
    } else if (r.kind === 'none') {
      html += '<div class="result-emoji">🌿</div>' +
        '<div class="big">이번엔 인연이 닿지 않았어요.</div>' +
        '<p class="small mt12">좋은 대화였어도 선택은 타이밍이니까요. 다음 회차에서 더 잘 맞는 사람을 만날 수 있어요.</p>' +
        couponBox();
    } else {
      html += '<div class="result-emoji">📝</div>' +
        '<div class="big">선택을 제출하지 않았어요</div>' +
        (r.chosen.length
          ? '<p class="small mt12">' + r.chosen.map(function (c) { return Core.util.numLabel(c.gender, c.number); }).join(', ') + '님이 당신을 선택했어요.</p>'
          : '<p class="small mt12">이번 회차는 선택 없이 마무리됐어요.</p>') +
        couponBox();
    }
    html += '<div class="row mt24" style="justify-content:center"><button class="btn quiet sm" data-act="entry-logout">처음으로</button></div></div>';
    return html;
  }

  function couponBox() {
    return '<div class="coupon"><div class="tiny muted" style="font-weight:800">누멜티 웰컴기프트</div>' +
      '<div class="code mt8">NUMELTI-WELCOME10</div>' +
      '<p class="tiny muted mt8">출시되는 그래놀라젤라또 단백질 쉐이크 10% 할인 쿠폰이에요.<br>스마트스토어 오픈 후 사용할 수 있어요.</p></div>';
  }

  /* ---------- QR 모달 / 인쇄 ---------- */
  function qrModal() {
    if (!view.qr) return '';
    var r = adminRoundOf(view.qr.id);
    if (!r) return '';
    var link = joinLink(r.joinCode);
    return '<div class="modal-back" data-act="admin-qr-close"><div class="modal" data-stop="1">' +
      '<h3>공통 입장 QR · ' + esc(r.joinCode) + '</h3>' +
      '<p class="tiny muted">' + esc(r.title) + ' — 이 QR 하나로 모두 입장</p>' +
      (r.status === 'closed'
        ? '<div class="qr-big">' + expiredQr() + '</div><p class="tiny" style="color:var(--danger);font-weight:700">종료된 회차라 이 QR은 만료됐어요.</p>'
        : '<div class="qr-big">' + QR.svg(link, { px: 240, quiet: 2 }) + '</div>') +
      '<div class="link-box">' + esc(link) + '</div>' +
      '<div class="row mt16" style="justify-content:center">' +
      '<button class="btn primary sm" data-act="admin-copy-link" data-link="' + esc(link) + '">링크 복사</button>' +
      '<button class="btn ghost sm" data-act="admin-print" data-id="' + esc(r.id) + '">인쇄</button>' +
      '<button class="btn quiet sm" data-act="admin-qr-close">닫기</button>' +
      '</div></div></div>';
  }
  /* 일정 카드 → 신청서 이동 확인 모달 */
  function applyConfirmModal() {
    if (!view.applyConfirm) return '';
    var r = roundOf(view.applyConfirm);
    var label = r ? Core.util.dateLabel(r.date) + ' ' + r.time + ' · ' + (r.type === '11' ? '1:1 촬영' : '4:4 소개팅') : '';
    return '<div class="modal-back" data-act="apply-confirm-cancel">' +
      '<div class="modal confirm" data-stop="1">' +
      '<div class="confirm-ico" aria-hidden="true">💌</div>' +
      '<h3>신청서로 이동할까요?</h3>' +
      (label ? '<p class="tiny muted mt8">' + esc(label) + '</p>' : '') +
      '<div class="row mt24" style="gap:8px">' +
      '<button type="button" class="btn ghost grow" data-act="apply-confirm-cancel">취소</button>' +
      '<button type="button" class="btn primary grow" data-act="apply-confirm-go" data-id="' + esc(view.applyConfirm) + '">이동하기</button>' +
      '</div></div></div>';
  }
  function printSheetHtml(roundId) {
    var round = adminRoundOf(roundId);
    if (!round) return '';
    return '<div class="print-head"><h1>' + esc(round.title) + '</h1><p>' + esc(Core.util.dateLabel(round.date)) + ' ' + esc(round.time) + ' · ' + esc(round.place) + '</p></div>' +
      '<div class="print-grid" style="grid-template-columns:1fr">' +
      '<div class="print-item"><div class="pn">공통 입장 QR</div>' + QR.svg(joinLink(round.joinCode), { px: 320, quiet: 2 }) +
      '<div class="pc">이름 + 휴대폰 뒷 4자리로 입장 · 코드 ' + esc(round.joinCode) + '</div></div>' +
      '</div>';
  }

  /* ---------- 대기 신청 모달 (정원이 찬 회차) ----------
     이름 · 연락처 · 희망 회차만 받는다. 문자 인증·사진·결제는 없다. */
  function waitModal() {
    var w = view.wait;
    if (!w) return '';
    var r = roundOf(w.roundId);
    if (!r) return '';
    if (w.done) {
      return '<div class="modal-back" data-act="wait-close"><div class="modal confirm wait-modal" data-stop="1">' +
        '<div class="confirm-ico" aria-hidden="true">⏳</div>' +
        '<h3>대기 신청 완료</h3>' +
        '<p class="small mt8">' + esc(w.name) + '님, 대기 명단에 올렸어요.</p>' +
        '<div class="warn-box mt12">' + esc(Core.util.dateLabel(r.date)) + ' ' + esc(r.time) + ' · ' + esc(r.place) +
        '<br>정원이 다 차 있어요. 자리가 나면 운영자가 대기 순서대로 연락드려요.</div>' +
        '<p class="tiny muted mt12">대기 신청은 무료예요. 지금 하실 결제는 없어요.<br>' +
        '자리가 확정되면 신청서 작성과 참가비 안내를 따로 보내드려요.</p>' +
        '<button class="btn primary block mt16" data-act="wait-close">확인</button>' +
        '</div></div>';
    }
    return '<div class="modal-back" data-act="wait-close">' +
      '<div class="modal wait-modal" data-stop="1">' +
      '<h3>대기 신청</h3>' +
      '<p class="small mt8"><b>' + esc(Core.util.dateLabel(r.date)) + ' ' + esc(r.time) + '</b> · ' + esc(r.place) + '</p>' +
      '<div class="warn-box mt12">이 회차는 정원이 다 찼어요. 대기 신청을 남겨 두면 자리가 났을 때 운영자가 순서대로 연락드려요.' +
      (waitCountOf(r.id) > 0 ? '<br>지금 대기 ' + waitCountOf(r.id) + '명' : '') + '</div>' +
      '<div class="form-grid mt16 wait-form">' +
      field('이름', '<input type="text" data-field="waitName" value="' + esc(w.name) + '" autocomplete="name">', true) +
      field('전화번호', '<input type="tel" data-field="waitPhone" value="' + esc(w.phone) + '" inputmode="numeric" maxlength="13" autocomplete="tel">' +
        '<span class="hint">연락받으실 번호예요 (하이픈 없이 숫자만)</span>', true) +
      '</div>' +
      (w.error ? '<div class="form-error mt12">' + esc(w.error) + '</div>' : '') +
      '<button class="btn primary block mt16" data-act="wait-submit"' + (w.busy ? ' disabled' : '') + '>' +
      (w.busy ? '보내는 중…' : '대기 신청하기') + '</button>' +
      '<p class="tiny muted mt12">이름 · 연락처만 받아요. 문자 인증과 사진은 자리가 확정된 뒤 신청서에서 해요.<br>' +
      '지금은 결제할 것이 없어요.</p>' +
      '<button class="btn quiet sm block mt8" data-act="wait-close">닫기</button>' +
      '</div></div>';
  }

  /* ---------- 운영자: 확정 문자 문안 모달 ---------- */
  function openMessage(roundId, name) {
    var r = adminRoundOf(roundId);
    if (!r) { toast('회차를 먼저 선택해 주세요'); return; }
    view.msg = { roundId: r.id, name: name || '' };
    render();
  }
  function messageModal() {
    var m = view.msg;
    if (!m) return '';
    var r = adminRoundOf(m.roundId);
    if (!r) return '';
    return '<div class="modal-back" data-act="msg-close">' +
      '<div class="modal msg-modal" data-stop="1">' +
      '<h3>확정 문자 문안</h3>' +
      '<p class="tiny muted mt8">복사해서 문자 앱에 붙여넣고, 필요하면 이름·금액·기한을 고쳐 보내세요.</p>' +
      '<pre class="msg-text">' + esc(Core.selectMessage(r, m.name, r.fee)) + '</pre>' +
      '<div class="row mt16" style="justify-content:center">' +
      '<button class="btn primary sm" data-act="admin-message-copy" data-id="' + esc(m.roundId) + '" data-name="' + esc(m.name) + '">문안 복사</button>' +
      '<button class="btn quiet sm" data-act="msg-close">닫기</button>' +
      '</div></div></div>';
  }

  /* ---------- 신청 단계 모달 (휴대폰 번호 확인 · SMS 인증 · 일정 시간 확인) ---------- */
  function applyModals() {
    if (!view.modal) return '';
    var kind = view.modal.kind;
    if (kind === 'phone-confirm') return phoneConfirmModal();
    if (kind === 'sms') return smsModal();
    if (kind === 'time') return timeModal();
    return '';
  }
  /* [핸드폰 번호 확인] */
  function phoneConfirmModal() {
    var phone = Core.util.formatPhone(view.apply.phone) || view.apply.phone;
    return '<div class="modal-back" data-act="phone-confirm-close">' +
      '<div class="modal confirm phone-confirm" data-stop="1">' +
      '<div class="confirm-ico" aria-hidden="true">📱</div>' +
      '<h3>핸드폰 번호 확인</h3>' +
      '<p class="small mt8">입력하신 번호가 본인 번호가 맞는지 확인해주세요</p>' +
      '<div class="phone-big">' + esc(phone) + '</div>' +
      '<p class="tiny muted">맞다면 문자로 인증번호를 보내드려요.</p>' +
      '<div class="row mt24" style="gap:8px">' +
      '<button type="button" class="btn ghost grow" data-act="phone-confirm-close">다시 확인</button>' +
      '<button type="button" class="btn primary grow" data-act="phone-confirm-ok">맞습니다</button>' +
      '</div></div></div>';
  }
  /* [전화번호 인증] — reCAPTCHA + 6자리 문자 인증 */
  function smsModal() {
    var s = view.sms || {};
    var phone = Core.util.formatPhone(view.apply.phone) || view.apply.phone;
    var left = Number(s.left || 0);
    var sent = !!s.sent;
    return '<div class="modal-back" data-act="sms-close">' +
      '<div class="modal sms-modal" data-stop="1">' +
      '<h3>전화번호 인증</h3>' +
      '<p class="small mt8"><b>' + esc(phone) + '</b> 로 인증번호를 보내드려요.</p>' +
      '<div class="recaptcha-box" id="recaptcha-container"></div>' +
      (sent
        ? '<div class="code-field"><input type="tel" data-field="smsCode" value="' + esc(s.code || '') + '" inputmode="numeric" maxlength="6" placeholder="6자리 인증번호" autocomplete="one-time-code"></div>' +
          '<button type="button" class="btn primary block mt12" data-act="sms-confirm"' + (s.confirming ? ' disabled' : '') + '>' +
          (s.confirming ? '확인 중…' : '인증 확인') + '</button>' +
          '<button type="button" class="btn quiet sm block mt8" data-act="sms-send" data-sms-left="' + left + '"' + (left > 0 ? ' disabled' : '') + '>' +
          (left > 0 ? '재전송 ' + left + '초' : '인증번호 다시 받기') + '</button>'
        : '<button type="button" class="btn primary block mt12" data-act="sms-send"' + (s.sending ? ' disabled' : '') + '>' +
          (s.sending ? '보내는 중…' : '인증번호 받기') + '</button>') +
      (s.error ? '<div class="form-error mt12">' + esc(s.error) + '</div>' : '') +
      '<button type="button" class="btn quiet sm block mt8" data-act="sms-close">닫기</button>' +
      '<p class="tiny muted mt8">문자가 오지 않으면 스팸함을 확인하거나 잠시 후 다시 받아 주세요.</p>' +
      '</div></div>';
  }
  /* [일정 시간 확인] */
  function timeModal() {
    var id = view.modal ? view.modal.id : null;
    var r = roundOf(id);
    if (!r) return '';
    return '<div class="modal-back" data-act="time-confirm-cancel">' +
      '<div class="modal confirm" data-stop="1">' +
      '<div class="confirm-ico" aria-hidden="true">🕑</div>' +
      '<h3>일정 시간 확인</h3>' +
      '<p class="small mt12">' + esc(Core.util.dateLabel(r.date)) + ' · ' + esc(r.place) + '</p>' +
      '<div class="warn-box mt12">⚠️ 주의! 선택하신 시간은 <b>' + esc(r.time) + ' ~ ' + esc(r.endTime) + '</b> 입니다.<br>' +
      '참가 시간 착오로 인한 날짜변경 및 환불은 불가합니다.</div>' +
      '<div class="row mt24" style="gap:8px">' +
      '<button type="button" class="btn ghost grow" data-act="time-confirm-cancel">다른 일정 보기</button>' +
      '<button type="button" class="btn primary grow" data-act="time-confirm-ok" data-id="' + esc(r.id) + '">확인했습니다</button>' +
      '</div></div></div>';
  }
  /* ---------- 운영자: 신청자 사진 크게 보기 ---------- */
  function photoViewer() {
    if (!view.photoView) return '';
    var urls = view.photoView.urls || [];
    if (!urls.length) return '';
    var i = Number(view.photoView.i || 0);
    if (!(i >= 0 && i < urls.length)) i = 0;
    var slot = Photo.SLOTS[i];
    return '<div class="modal-back" data-act="photo-view-close">' +
      '<div class="modal photo-viewer" data-stop="1">' +
      '<h3>' + esc(slot ? slot.label : '본인 사진') + '</h3>' +
      (view.photoView.name ? '<p class="tiny muted mt8">' + esc(view.photoView.name) + '</p>' : '') +
      '<div class="pv-img"><img src="' + esc(urls[i]) + '" alt=""></div>' +
      '<div class="row mt16" style="justify-content:center">' +
      urls.map(function (u, k) {
        return '<button type="button" class="pv-dot' + (k === i ? ' on' : '') + '" data-act="photo-view-at" data-i="' + k + '">' + (k + 1) + '</button>';
      }).join('') + '</div>' +
      '<div class="row mt12" style="justify-content:center">' +
      '<a class="btn ghost sm" href="' + esc(urls[i]) + '" target="_blank" rel="noopener">원서 열기</a>' +
      '<button type="button" class="btn quiet sm" data-act="photo-view-close">닫기</button></div>' +
      '</div></div>';
  }

  /* ============================================================
     렌더
     ============================================================ */
  function render() {
    var head = document.getElementById('site-head');
    if (head) head.innerHTML = headerInner();
    var appEl = document.getElementById('app');
    if (!appEl) return;
    var body = '';
    if (view.mode === 'admin') body = adminView();
    else if (view.mode === 'vote') body = voteView();
    else if (view.mode === 'apply') body = applyView();
    else body = introView();
    var sheet = '';
    if (view.mode === 'intro') {
      sheet = scheduleSheet(view.gelatoOpening);
      view.gelatoOpening = false;      /* 여는 애니메이션은 한 번만 — 다음 렌더부터는 조용히 열린 상태 */
    }
    appEl.innerHTML = body + sheet + qrModal() + applyConfirmModal() + applyModals() + waitModal() + messageModal() + photoViewer() + toastHtml();
    try {
      var cls = [];
      if (view.mode === 'admin') cls.push('has-bar');
      if (view.mode === 'intro' && !view.submitted) cls.push('has-dock');
      if (view.mode === 'intro' && view.gelatoOpen) cls.push('sheet-open');
      document.body.className = cls.join(' ');
    } catch (e) {}
    var sheet = document.getElementById('print-sheet');
    if (sheet && view.printSheet && view.adminRoundId) sheet.innerHTML = printSheetHtml(view.adminRoundId);
  }

  /* ============================================================
     액션
     ============================================================ */
  var actions = {
    'mode': function (el) {
      var mode = el.getAttribute('data-mode');
      if (mode === 'vote') { view.entryError = ''; view.joinCode = ''; }
      if (mode === 'admin') {
        go('admin');
        if (API.isSignedIn() && !view.adminRounds.length) loadAdmin();
        return;
      }
      go(mode);
      if (mode !== 'admin' && view.mode !== 'vote' && !view.ready && !view.loading) loadPublic();
    },
    'reload': function () { loadPublic(); },
    'go-apply': function () { go('apply'); },
    /* 젤라또 기계 → 1초 뒤 '현재 일정' 시트 */
    'gelato-turn': function () { turnGelato(); },
    'schedule-open': function () { openSchedule(); },      /* 타이머가 부르는 내부 액션(테스트도 쓴다) */
    'schedule-close': function () { closeSchedule(); },
    'schedule-apply': function () { go('apply'); },         /* 시트 닫고 신청 화면으로 */
    /* 일정 카드 클릭 → 확인 모달 → 신청서(참가 안내부터) */
    'round-open': function (el) {
      var id = el.getAttribute('data-id');
      if (!id || !roundOf(id)) return;
      view.applyConfirm = id;
      render();
    },
    'round-age': function (el, e) {
      if (e && e.stopPropagation) e.stopPropagation();
      var id = el.getAttribute('data-id');
      if (!id) return;
      view.ageOpen[id] = !view.ageOpen[id];
      render();
    },
    'apply-confirm-cancel': function () {
      view.applyConfirm = null;
      render();
    },
    'apply-confirm-go': function (el) {
      var id = el.getAttribute('data-id') || view.applyConfirm;
      var round = roundOf(id);
      view.applyConfirm = null;
      if (!round) { go('apply'); return; }
      view.tab = round.type;
      view.apply.roundId = round.id;
      view.applyError = '';
      go('apply');
    },
    'apply-notice-ack': function () {
      view.applyNoticeAck = true;
      saveNoticeAck();
      render();
      try { window.scrollTo(0, 0); } catch (e) {}
    },
    'intro-apply': function (el) {
      var id = el.getAttribute('data-id');
      if (id === '__11__') { view.tab = '11'; view.apply.roundId = ''; go('apply'); return; }
      var round = roundOf(id);
      view.tab = round ? round.type : '44';
      view.apply.roundId = id;
      go('apply');
    },
    'entry-landing': function () { view.joinCode = ''; view.entry = null; go('vote'); },
    /* ----- 대기 신청 (정원 마감 회차) ----- */
    'wait-open': function (el) {
      var r = roundOf(el.getAttribute('data-id'));
      if (!r) return;
      if (!waitModeFor(r)) { toast('이 회차는 지금 대기 신청을 받지 않아요'); return; }
      view.wait = { roundId: r.id, name: '', phone: '', error: '', busy: false, done: false };
      render();
    },
    'wait-close': function () { view.wait = null; render(); },
    'wait-submit': async function () {
      var w = view.wait;
      if (!w || w.busy) return;
      var r = roundOf(w.roundId);
      if (!r) { view.wait = null; render(); return; }
      if (!waitModeFor(r)) { w.error = '이 회차는 지금 대기 신청을 받지 않아요.'; render(); return; }
      var name = String(w.name || '').trim();
      if (name.length < 2) { w.error = '이름을 두 글자 이상 입력해 주세요'; render(); return; }
      var phone = Core.util.normalizePhone(w.phone);
      if (!phone) { w.error = '휴대폰 번호를 정확히 입력해 주세요 (하이픈 없이 숫자만)'; render(); return; }
      w.busy = true; w.error = '';
      render();
      try {
        var dup = false;
        try { dup = await API.isWaitlistDuplicate(r.id, phone); } catch (e) { dup = false; }
        if (dup) {
          w.error = '이미 이 회차에 대기 신청된 번호예요.';
        } else {
          await API.createWaitEntry({ id: Core.util.uid('w'), roundId: r.id, name: name, phone: phone });
          w.name = name;
          w.done = true;
          view.waiting[r.id] = waitCountOf(r.id) + 1;
        }
      } catch (e) {
        w.error = e.message || '대기 신청을 접수하지 못했어요. 잠시 후 다시 시도해 주세요.';
      }
      w.busy = false;
      render();
    },
    'toast-close': function () { view.toast = ''; render(); },
    'tab': function (el) {
      view.tab = el.getAttribute('data-tab');
      view.apply.roundId = '';
      view.applyError = '';
      view.applyStep = 1;
      render();
    },

    /* ----- 5단계 신청서 ----- */
    'apply-home': function () { go('intro'); },
    'apply-prev': function () {
      if (view.applyStep > 1) {
        view.applyStep--;
        view.applyError = '';
        render();
        scrollTop();
      }
    },
    'apply-next': async function () {
      var step = view.applyStep || 1;
      var round = roundOf(view.apply.roundId);
      var check = Core.stepCheck(step, applyData(), round, view.rounds);
      if (!check.ok) {
        /* STEP 1 은 [핸드폰 번호 확인] → [전화번호 인증] 모달로 이어진다 */
        if (check.field === 'phoneVerified') { openPhoneConfirm(); return; }
        view.applyError = check.reason;
        render();
        return;
      }
      if (step >= 5) { await submitApply(); return; }
      view.applyError = '';
      view.applyStep = step + 1;
      render();
      scrollTop();
    },
    'gender': function (el) { view.apply.gender = el.getAttribute('data-val'); render(); },
    'insta-follow': function () {
      view.apply.instaFollow = !view.apply.instaFollow;
      render();
      toast(view.apply.instaFollow ? '인스타 팔로우 확인 완료' : '팔로우 후 다시 눌러 주세요');
    },
    'mbti': function (el) { view.apply.mbti = el.getAttribute('data-val'); render(); },
    /* 휴대폰 번호 확인 모달 */
    'phone-confirm-close': function () { view.modal = null; render(); },
    'phone-confirm-ok': function () {
      view.modal = { kind: 'sms' };
      view.sms = { sent: false, left: 0, code: '', error: '', sending: false, confirming: false };
      SMS.reset();
      render();
    },
    'phone-reset': function () {
      view.apply.phoneVerified = false;
      stopSmsTimer();
      SMS.reset();
      view.sms = { sent: false, left: 0, code: '', error: '', sending: false, confirming: false };
      render();
      toast('번호를 다시 입력해 주세요');
    },
    /* 문자 인증 */
    'sms-send': async function () {
      if (view.sms.sending) return;
      if (view.sms.sent && view.sms.left > 0) {
        view.sms.error = '잠시 후 다시 보낼 수 있어요 (재전송 ' + view.sms.left + '초)';
        render();
        return;
      }
      view.sms.sending = true; view.sms.error = '';
      render();
      try {
        await SMS.send(view.apply.phone, 'recaptcha-container');
        view.sms.sent = true;
        view.sms.left = 59;
        view.sms.code = '';
        startSmsTimer();
        toast('인증번호를 보냈어요 · 문자를 확인해 주세요');
      } catch (e) {
        view.sms.error = SMS.message(e);
      }
      view.sms.sending = false;
      render();
    },
    'sms-confirm': async function () {
      if (view.sms.confirming) return;
      var code = String(view.sms.code || '').replace(/[^0-9]/g, '');
      if (code.length !== 6) { view.sms.error = '6자리 인증번호를 입력해 주세요'; render(); return; }
      view.sms.confirming = true; view.sms.error = '';
      render();
      try {
        await SMS.confirm(code);
        view.apply.phoneVerified = true;
        view.modal = null;
        stopSmsTimer();
        toast('전화번호 인증이 완료되었습니다');
      } catch (e) {
        view.sms.error = SMS.message(e);
      }
      view.sms.confirming = false;
      render();
    },
    'sms-close': function () {
      view.modal = null;
      stopSmsTimer();
      SMS.reset();
      render();
    },
    /* 일정 선택 → [일정 시간 확인] */
    'round-pick': function (el) {
      var id = el.getAttribute('data-id');
      var r = roundOf(id);
      if (!r) return;
      var fit = Core.roundAcceptsBirthYear(r, view.apply.birthYear);
      if (!fit.ok) { toast(fit.reason); return; }
      view.modal = { kind: 'time', id: id };
      render();
    },
    'time-confirm-cancel': function () { view.modal = null; render(); },
    'time-confirm-ok': function (el) {
      var id = el.getAttribute('data-id') || (view.modal && view.modal.id);
      view.modal = null;
      view.apply.roundId = id;
      view.apply.timeAck = true;
      view.applyError = '';
      render();
      toast('일정을 선택했어요');
    },
    /* 본인 사진 3장 — 해당 슬롯만 부분 교체해 다른 슬롯의 파일 선택창이 끊기지 않게 한다 */
    'photo-pick': async function (el) {
      var slot = el.getAttribute('data-slot');
      var file = el.files && el.files[0];
      if (!slot) return;
      if (!file) return;
      view.photo[slot] = { url: '', thumb: '', uploading: true, error: '', fallback: false };
      updatePhotoSlot(slot);
      try {
        var res = await Photo.pick(slot, file);
        view.photo[slot] = { url: res.url, thumb: res.thumb, uploading: false, error: '', fallback: !!res.fallback };
      } catch (e) {
        view.photo[slot] = { url: '', thumb: '', uploading: false, error: (e && e.message) || '사진을 올리지 못했어요', fallback: false };
      }
      updatePhotoSlot(slot);
    },
    'photo-clear': function (el) {
      var slot = el.getAttribute('data-slot');
      if (!slot) return;
      view.photo[slot] = emptyPhoto();
      updatePhotoSlot(slot);
    },
    'apply-submit': async function () { await submitApply(); },
    'apply-again': function () {
      view.submitted = null;
      view.apply = newApply();
      view.photo = newPhotos();
      view.applyStep = 1;
      view.applyError = '';
      render();
    },

    /* ----- 운영자 ----- */
    'admin-login': async function () {
      if (view.adminBusy) return;
      var email = String(view.adminEmail || '').trim();
      var pw = String(view.adminPw || '');
      if (!email || !pw) { view.adminError = '이메일과 비밀번호를 입력해 주세요.'; render(); return; }
      view.adminBusy = true; view.adminError = '';
      render();
      try {
        await API.signIn(email, pw);
        view.adminPw = '';
        view.adminBusy = false;
        toast('운영자 모드로 들어왔어요');
        await loadAdmin();
        go('admin');
      } catch (e) {
        view.adminBusy = false;
        view.adminError = e.message || '로그인하지 못했어요.';
        render();
      }
    },
    'admin-recover': async function () {
      var email = String(view.adminEmail || '').trim();
      if (!email) { view.adminError = '재설정 메일을 받을 이메일을 먼저 입력해 주세요.'; render(); return; }
      try {
        await API.sendRecovery(email);
        toast('재설정 메일을 보냈어요. 메일함을 확인해 주세요.');
      } catch (e) {
        toast(e.message || '재설정 메일을 보내지 못했어요.');
      }
    },
    'admin-logout': async function () {
      await API.signOut();
      view.adminRounds = []; view.adminApps = []; view.adminVotes = []; view.adminInterests = []; view.adminWait = [];
      view.adminRoundId = null; view.adminTab = 'rounds'; view.adminError = '';
      toast('로그아웃했어요');
      go('intro');
      loadPublic();
    },
    'admin-refresh': function () { loadAdmin(); },
    'admin-tab': function (el) { view.adminTab = el.getAttribute('data-tab'); render(); },
    'admin-round': async function (el) {
      view.adminRoundId = el.getAttribute('data-id');
      view.adminBusy = true; render();
      try { await loadAdminRound(view.adminRoundId, true); } catch (e) { view.adminError = e.message; }
      view.adminBusy = false; render();
    },
    'admin-status': async function (el) {
      var r = adminRoundOf(view.adminRoundId);
      if (!r) return;
      var status = el.getAttribute('data-status');
      if (status === 'revealed' && !confirmOk('결과를 공개할까요?\n참가자 화면에 매칭 결과가 열립니다.')) return;
      try {
        await API.updateRound(r.id, { status: status });
        toast('회차 상태를 "' + Core.STATUS_LABEL[status] + '"(으)로 바꿨어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-lock': async function (el) {
      var r = adminRoundOf(view.adminRoundId);
      if (!r) return;
      var lock = el.getAttribute('data-lock');
      if (lock === 'closed' && !confirmOk('회차를 종료할까요?\n지금부터 이 회차의 입장 링크와 QR은 모두 만료되어 "종료된 회차입니다"로 차단됩니다.')) return;
      try {
        if (lock === 'closed') await API.updateRound(r.id, { status: 'closed' });
        else await API.updateRound(r.id, { entry_lock: lock });
        toast(lock === 'open' ? '입장을 열었어요' : lock === 'locked' ? '입장을 잠시 잠갔어요' : '회차를 종료했어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-strict': async function (el) {
      var r = adminRoundOf(view.adminRoundId);
      if (!r) return;
      try {
        await API.updateRound(r.id, { strict_roster: !!el.checked });
        toast(el.checked ? '확정 명단 외 입장을 차단해요' : '이 회차 신청자면 번호 없이도 입장할 수 있어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-newround': function () {
      if (view.roundFormOpen && view.roundFormMode === 'create') {
        view.roundFormOpen = false;
      } else {
        view.roundFormOpen = true;
        view.roundFormMode = 'create';
        view.roundForm = {};
        view.roundError = '';
        view.adminTab = 'rounds';
      }
      render();
    },
    'admin-roundform-close': function () {
      view.roundFormOpen = false;
      view.roundError = '';
      render();
    },
    'admin-editround': function (el) {
      var r = adminRoundOf(el.getAttribute('data-id')) || adminRoundOf(view.adminRoundId);
      if (!r) return;
      view.roundFormOpen = true;
      view.roundFormMode = 'edit';
      view.roundError = '';
      view.roundForm = {
        title: r.title, type: r.type, date: r.date, time: r.time,
        endTime: r.endTime, place: r.place, fee: r.fee,
        minBirthYear: r.minBirthYear == null ? '' : r.minBirthYear,
        maxBirthYear: r.maxBirthYear == null ? '' : r.maxBirthYear
      };
      render();
    },
    'admin-saveround': async function () {
      var r = adminRoundOf(view.adminRoundId);
      if (!r) return;
      var f = view.roundForm || {};
      if (!String(f.title || '').trim()) { view.roundError = '회차 이름을 입력해 주세요'; render(); return; }
      if (!f.date) { view.roundError = '날짜를 입력해 주세요'; render(); return; }
      var patch = {
        title: String(f.title).trim(), type: f.type === '11' ? '11' : '44',
        date: f.date, time: f.time || '19:00', end_time: f.endTime || '21:00',
        place: String(f.place || '').trim() || '서울대입구역 인근 (확정 후 안내)',
        fee: Number(f.fee || 0),
        min_birth_year: f.minBirthYear ? Number(f.minBirthYear) : null,
        max_birth_year: f.maxBirthYear ? Number(f.maxBirthYear) : null
      };
      try {
        await API.updateRound(r.id, patch);
        view.roundFormOpen = false;
        view.roundError = '';
        toast('회차 정보를 수정했어요');
        await loadAdmin();
      } catch (e) { view.roundError = e.message; render(); }
    },
    'admin-createround': async function () {
      var f = view.roundForm || {};
      if (!String(f.title || '').trim()) { view.roundError = '회차 이름을 입력해 주세요'; render(); return; }
      if (!f.date) { view.roundError = '날짜를 입력해 주세요'; render(); return; }
      try {
        var created = await API.createRound({
          id: Core.util.uid('r'), type: f.type === '11' ? '11' : '44',
          title: String(f.title).trim(), date: f.date, time: f.time || '19:00',
          endTime: f.endTime || '21:00',
          place: String(f.place || '서울대입구역 인근 (확정 후 안내)').trim(),
          fee: Number(f.fee || 0), note: '', status: 'open',
          entryLock: 'open', strictRoster: true, joinCode: Core.util.newToken().slice(0, 6),
          minBirthYear: f.minBirthYear ? Number(f.minBirthYear) : null,
          maxBirthYear: f.maxBirthYear ? Number(f.maxBirthYear) : null
        });
        view.roundFormOpen = false;
        view.roundForm = {};
        view.roundError = '';
        if (created && created.id) view.adminRoundId = created.id;
        toast('새 회차를 만들었어요');
        await loadAdmin();
      } catch (e) { view.roundError = e.message; render(); }
    },
    /* 운영자: 신청자 사진 크게 보기 */
    'admin-photo': function (el) {
      var a = appOf(el.getAttribute('data-id'));
      if (!a || !(a.photoUrls || []).length) return;
      view.photoView = {
        urls: a.photoUrls,
        i: Number(el.getAttribute('data-i') || 0),
        name: a.name + (a.number ? ' · ' + Core.util.numLabel(a.gender, a.number) : '')
      };
      render();
    },
    'photo-view-at': function (el) {
      if (!view.photoView) return;
      view.photoView.i = Number(el.getAttribute('data-i') || 0);
      render();
    },
    'photo-view-close': function () {
      view.photoView = null;
      render();
    },
    'admin-delround': async function (el) {
      if (!confirmOk('이 회차와 신청·투표 기록을 모두 삭제할까요?\n되돌릴 수 없습니다.')) return;
      var id = el.getAttribute('data-id');
      try {
        await API.deleteRound(id);
        view.adminRoundId = null;
        toast('회차를 삭제했어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-paid': async function (el) {
      var a = appOf(el.getAttribute('data-id'));
      if (!a) return;
      try {
        await API.updateApplication(a.id, { paid: !!el.checked });
        a.paid = !!el.checked;
        toast(a.name + '님 입금 ' + (a.paid ? '완료' : '대기') + '로 바꿨어요');
        render();
      } catch (e) { toast(e.message); render(); }
    },
    'admin-assign': async function (el) {
      var a = appOf(el.getAttribute('data-id'));
      if (!a) return;
      await assignSlot(a, el.value ? Number(el.value) : null);
    },
    'admin-assign-slot': async function (el) {
      var id = el.value;
      if (!id) return;
      var a = appOf(id);
      if (!a) return;
      await assignSlot(a, Number(el.getAttribute('data-num')));
    },
    'admin-unassign': async function (el) {
      var a = appOf(el.getAttribute('data-id'));
      if (!a) return;
      try {
        await API.updateApplication(a.id, { number: null });
        toast('배정을 해제했어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-confirm': async function (el) {
      var a = appOf(el.getAttribute('data-id'));
      if (!a) return;
      try {
        var patch = { confirmed: !a.confirmed };
        if (a.confirmed && a.number != null) patch.number = null;
        await API.updateApplication(a.id, patch);
        toast(!a.confirmed ? a.name + '님을 확정했어요 · 확정자 탭에서 문자 문안을 보내세요' : a.name + '님 확정을 취소했어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-copy-phone': function (el) {
      var a = appOf(el.getAttribute('data-id'));
      if (!a) return;
      copy(Core.util.formatPhone(a.phone) || a.phone, a.name + '님 연락처를 복사했어요');
    },
    'admin-selected-copy': function () {
      var list = selectedList();
      if (!list.length) { toast('확정된 신청자가 없어요'); return; }
      copy(contactsText(list), '확정자 ' + list.length + '명 연락처를 복사했어요');
    },
    'admin-message': function (el) { openMessage(el.getAttribute('data-id'), ''); },
    'admin-message-one': function (el) {
      var a = appOf(el.getAttribute('data-id'));
      if (!a) return;
      openMessage(view.adminRoundId, a.name);
    },
    'admin-message-copy': function (el) {
      var r = adminRoundOf(el.getAttribute('data-id') || view.adminRoundId);
      if (!r) return;
      copy(Core.selectMessage(r, el.getAttribute('data-name') || '', r.fee), '확정 문자 문안을 복사했어요');
    },
    'msg-close': function () { view.msg = null; render(); },
    'admin-auto': async function (el) {
      var roundId = el.getAttribute('data-id');
      var count = 0;
      try {
        var targets = view.adminApps.filter(function (a) { return a.confirmed && a.number == null; });
        for (var i = 0; i < targets.length; i++) {
          var slot = Core.nextFreeSlot(view.adminApps, roundId, targets[i].gender);
          if (!slot) break;
          await API.updateApplication(targets[i].id, { number: slot, confirmed: true });
          targets[i].number = slot;
          count++;
        }
        toast(count ? count + '명을 자동 배치했어요' : '배치할 확정자가 없어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-copy': function (el) {
      var r = adminRoundOf(el.getAttribute('data-id'));
      if (r) copy(joinLink(r.joinCode), '공통 입장 링크를 복사했어요');
    },
    'admin-copy-link': function (el) { copy(el.getAttribute('data-link'), '링크를 복사했어요'); },
    'admin-qr': function (el) { view.qr = { kind: 'common', id: el.getAttribute('data-id') }; render(); },
    'admin-qr-close': function (el) {
      if (el && el.getAttribute && el.getAttribute('data-stop')) return;
      view.qr = null;
      render();
    },
    'admin-print': function (el) {
      var id = el.getAttribute('data-id') || view.adminRoundId;
      var round = adminRoundOf(id);
      if (!round) return;
      view.printSheet = true;
      view.adminRoundId = round.id;
      var sheet = document.getElementById('print-sheet');
      if (sheet) sheet.innerHTML = printSheetHtml(round.id);
      try { window.print(); } catch (e) {}
    },
    'admin-reissue': async function (el) {
      var id = el.getAttribute('data-id');
      var code = Core.util.newToken().slice(0, 6);
      try {
        await API.updateRound(id, { join_code: code });
        toast('공통 코드를 ' + code + ' 로 새로 만들었어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-csv': function (el) {
      var round = adminRoundOf(el.getAttribute('data-id'));
      if (!round) return;
      copy(Core.csvFor(round, view.adminApps), '신청자 CSV를 복사했어요 — 엑셀에 붙여넣으세요');
    },
    'admin-delapp': async function (el) {
      var a = appOf(el.getAttribute('data-id'));
      if (!a) return;
      if (!confirmOk(a.name + '님 신청을 삭제할까요?')) return;
      try {
        await API.deleteApplication(a.id);
        toast('삭제했어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },

    /* ----- 운영자: 대기자 ----- */
    'admin-wait-promote': async function (el) {
      var w = waitOf(el.getAttribute('data-id'));
      if (!w) return;
      if (!confirmOk(w.name + '님을 확정으로 올릴까요?\n대기 명단에서 「확정 안내 대상」으로 옮겨집니다. 자동 문자 발송은 하지 않습니다.')) return;
      try {
        await API.updateWaitEntry(w.id, { status: 'promoted', promoted_at: new Date().toISOString() });
        toast(w.name + '님을 확정으로 올렸어요 · 본 신청 링크를 보내 주세요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-wait-restore': async function (el) {
      var w = waitOf(el.getAttribute('data-id'));
      if (!w) return;
      try {
        await API.updateWaitEntry(w.id, { status: 'waiting', promoted_at: null });
        toast(w.name + '님을 대기로 되돌렸어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },
    'admin-wait-copy': function (el) {
      var w = waitOf(el.getAttribute('data-id'));
      var r = adminRoundOf(view.adminRoundId);
      if (!w || !r) return;
      copy(Core.waitInviteText(r, w, applyLink()), '확정 안내 문구를 복사했어요 — 문자로 보내 주세요');
    },
    'admin-wait-del': async function (el) {
      var w = waitOf(el.getAttribute('data-id'));
      if (!w) return;
      if (!confirmOk(w.name + '님을 대기 명단에서 삭제할까요?')) return;
      try {
        await API.deleteWaitEntry(w.id);
        toast('대기 명단에서 삭제했어요');
        await loadAdmin();
      } catch (e) { toast(e.message); }
    },

    /* ----- 참가자 ----- */
    'entry-common': async function () {
      if (view.busy === 'entry') return;
      var rid = view.entryRoundId || (view.rounds[0] && view.rounds[0].id);
      if (!rid) { view.entryError = '회차를 선택해 주세요'; render(); return; }
      if (!String(view.entryName || '').trim()) { view.entryError = '이름을 입력해 주세요.'; render(); return; }
      if (Core.util.digits(view.entryPhone).length < 4) { view.entryError = '휴대폰 뒷 4자리를 입력해 주세요.'; render(); return; }
      view.resultOpen = false;
      await doLookup(rid, view.entryName, view.entryPhone);
    },
    'entry-check': async function () {
      await reloadEntry();
      var e = view.entry;
      if (e && e.ok && e.phase === 'preview') toast('아직 입장 시간이 아니에요' + (e.opensAt ? ' — ' + e.opensAt + '부터 입장할 수 있어요' : ''));
    },
    'entry-vote': function (el) { view.votePick = Number(el.getAttribute('data-num')); render(); },
    'entry-vote-submit': async function () {
      var e = view.entry;
      if (!e || !e.ok || view.busy === 'vote') return;
      var pick = view.votePick || (e.myVote ? Number(e.myVote) : null);
      if (!pick) { toast('상대 번호를 먼저 선택해 주세요'); return; }
      view.busy = 'vote'; render();
      try {
        var res = await API.castVote(e.round.id, e.app.id, pick);
        view.votePick = null;
        if (res && res.ok === false) toast(res.reason || '지금은 투표할 수 없어요');
        else toast(Core.util.numLabel(Core.util.partnerGender(e.app.gender), pick) + '으로 제출했어요');
        await reloadEntry();
      } catch (err) { toast(err.message); }
      view.busy = '';
      render();
    },
    'entry-result': function () { view.resultOpen = true; render(); },
    'entry-interest': async function (el) {
      var e = view.entry;
      if (!e || !e.ok) return;
      try {
        var res = await API.sendInterest(e.round.id, e.app.id, el.getAttribute('data-id'));
        toast(res && res.ok === false ? (res.reason || '요청을 보내지 못했어요') : '대화 요청을 보냈어요 · 상대 수락을 기다리는 중이에요');
        view.resultOpen = true;
        await reloadEntry();
      } catch (err) { toast(err.message); }
    },
    'entry-accept': async function (el) {
      var e = view.entry;
      if (!e || !e.ok) return;
      try {
        var res = await API.respondInterest(el.getAttribute('data-id'), e.app.id, 'accepted');
        toast(res && res.ok === false ? '수락하지 못했어요' : '수락했어요 — 서로 연락처가 공개됐어요');
        await reloadEntry();
      } catch (err) { toast(err.message); }
    },
    'entry-decline': async function (el) {
      var e = view.entry;
      if (!e || !e.ok) return;
      if (!confirmOk('대화 요청을 정중히 거절할까요?\n연락처는 공개되지 않습니다.')) return;
      try {
        await API.respondInterest(el.getAttribute('data-id'), e.app.id, 'declined');
        toast('정중히 거절했어요');
        await reloadEntry();
      } catch (err) { toast(err.message); }
    },
    'entry-copy': function (el) { copy(el.getAttribute('data-text'), '연락처를 복사했어요'); },
    'entry-memo': function (el) {
      var e = view.entry;
      if (!e || !e.ok) return;
      var num = el.getAttribute('data-num');
      view.memo = view.memo || {};
      view.memo[num] = el.value;
      var saved = document.querySelector('[data-memo-saved="' + num + '"]');
      if (saved) saved.textContent = el.value ? '저장 중…' : '';
      queueMemoSave(e.app.id);
    },
    'entry-logout': function () {
      clearCreds();
      view.entry = null; view.joinCode = ''; view.entryRoundId = '';
      view.entryName = ''; view.entryPhone = ''; view.entryError = '';
      view.memo = {}; view.votePick = null; view.resultOpen = false;
      go('vote');
    }
  };

  /* ---------- 신청서 도우미 ---------- */
  var smsTimer = null;
  function scrollTop() {
    try { window.scrollTo(0, 0); } catch (e) {}
  }
  function openPhoneConfirm() {
    view.applyError = '';
    view.modal = { kind: 'phone-confirm' };
    render();
  }
  function startSmsTimer() {
    stopSmsTimer();
    if (typeof setInterval !== 'function') return;
    smsTimer = setInterval(function () {
      if (!view.sms) return;
      if (view.sms.left > 0) view.sms.left--;
      updateSmsTimerDom();
      if (view.sms.left <= 0) stopSmsTimer();
    }, 1000);
  }
  function stopSmsTimer() {
    if (smsTimer && typeof clearInterval === 'function') clearInterval(smsTimer);
    smsTimer = null;
  }
  function updateSmsTimerDom() {
    var el = document.querySelector('[data-sms-left]');
    if (!el) return;
    var left = Number(view.sms.left || 0);
    el.textContent = left > 0 ? '재전송 ' + left + '초' : '인증번호 다시 받기';
    el.disabled = left > 0;
    el.setAttribute('data-sms-left', String(left));
  }
  function updateBirthHint() {
    var el = document.querySelector('[data-birth-hint]');
    if (!el) return;
    var range = Core.util.birthYearRange();
    var by = Number(view.apply.birthYear);
    var out = by && (by < range.min || by > range.max);
    el.textContent = (!by || out)
      ? range.min + '~' + range.max + '년생만 신청할 수 있어요'
      : '한국 나이 ' + Core.util.ageFromBirthYear(by) + '살로 접수돼요';
    el.className = 'hint' + (out ? ' bad' : '');
  }
  function updateIdealCount() {
    var el = document.querySelector('[data-ideal-count]');
    if (!el) return;
    el.textContent = String(Core.idealLength(view.apply.ideal));
  }

  async function submitApply() {
    if (view.submitting) return;
    var a = view.apply;
    var round = roundOf(a.roundId);
    var birthYear = Number(a.birthYear) || 0;
    var age = birthYear ? Core.util.ageFromBirthYear(birthYear) : 0;
    var data = {
      name: a.name, gender: a.gender, age: age, phone: a.phone, birthYear: birthYear,
      height: a.height, ideal: a.ideal,
      consentPrivacy: a.privacy, consentRefund: a.refund, consentMedia: a.media,
      phoneVerified: a.phoneVerified, photos: photoUrlMap()
    };
    var check = Core.validateApplication(data, round);
    if (!check.ok) {
      view.applyStep = Core.stepForField(check.field);
      view.applyError = check.reason;
      render();
      scrollTop();
      return;
    }
    view.submitting = true; view.applyError = '';
    render();
    try {
      var dup = false;
      try { dup = await API.isDuplicate(round.id, Core.util.normalizePhone(a.phone)); } catch (e) { dup = false; }
      if (dup) {
        view.applyError = '이미 같은 회차에 신청된 번호예요. 진행자에게 문의해 주세요.';
      } else {
        var trim = function (v) { return String(v == null ? '' : v).trim(); };
        var app = {
          id: Core.util.uid('a'), roundId: round.id, type: round.type,
          name: trim(a.name), gender: a.gender, age: Number(age),
          phone: Core.util.normalizePhone(a.phone) || trim(a.phone),
          region: trim(a.region), job: trim(a.job), intro: '', hobbies: '',
          ideal: trim(a.ideal), mbti: Core.util.normalizeMbti(a.mbti),
          avoidFriends: !!trim(a.avoidNote), avoidNote: trim(a.avoidNote),
          allergies: trim(a.allergies) || '없음', channel: a.channel || '인스타',
          consentMedia: !!a.media, consentPrivacy: !!a.privacy, consentRefund: !!a.refund,
          height: Number(a.height) || null,
          whyApply: trim(a.whyApply),
          photoUrls: Photo.keys().map(function (k) { return photoUrlMap()[k]; }).filter(function (u) { return !!u; }),
          phoneVerified: !!a.phoneVerified,
          paid: false, confirmed: false, number: null, memo: ''
        };
        var saved = await API.createApplication(app);
        view.submitted = { app: saved || app, round: round };
        view.apply = newApply();
        view.photo = newPhotos();
        view.applyStep = 1;
        view.sms = { sent: false, left: 0, code: '', error: '', sending: false, confirming: false };
        stopSmsTimer();
        SMS.reset();
        loadPublic();
      }
    } catch (e) {
      view.applyError = e.message || '신청을 접수하지 못했어요. 잠시 후 다시 시도해 주세요.';
    }
    view.submitting = false;
    render();
    scrollTop();
  }

  /* ---------- 번호 배정 ----------
     select 클릭 소음(click 시점에는 아직 이전 값)과 중복 호출을 막는다. */
  var assignBusy = {};
  async function assignSlot(app, number) {
    if (number != null) {
      if (!(number >= 1 && number <= 4)) { toast('번호는 1~4만 가능합니다'); return; }
      var taken = Core.slotApp(view.adminApps, app.roundId, app.gender, number);
      if (taken && taken.id !== app.id) { toast('이미 ' + Core.util.numLabel(app.gender, number) + ' 자리에 ' + taken.name + '님이 있어요'); return; }
      if (Number(app.number) === Number(number) && app.confirmed) return;   /* 이미 그 자리 */
    } else if (app.number == null) {
      return;   /* 이미 미배정 — 아무것도 보내지 않는다 */
    }
    var key = String(app.id) + '|' + (number == null ? '' : number);
    if (assignBusy[key]) return;
    assignBusy[key] = true;
    try {
      await API.updateApplication(app.id, number == null ? { number: null } : { number: number, confirmed: true });
      toast(number == null ? '배정을 해제했어요' : '번호를 배정했어요');
      await loadAdmin();
    } catch (e) { toast(e.message); } finally { assignBusy[key] = false; }
  }

  /* ---------- 메모 저장(디바운스) ---------- */
  var memoTimer = null, memoAppId = null;
  function queueMemoSave(appId) {
    memoAppId = appId;
    if (typeof setTimeout !== 'function') return;
    if (memoTimer) clearTimeout(memoTimer);
    memoTimer = setTimeout(async function () {
      memoTimer = null;
      var id = memoAppId;
      if (!id) return;
      try {
        await API.saveMemo(id, Core.stringifyMemo(view.memo));
        var nodes = document.querySelectorAll('[data-memo-saved]');
        for (var i = 0; i < nodes.length; i++) {
          var k = nodes[i].getAttribute('data-memo-saved');
          nodes[i].textContent = (view.memo && view.memo[k]) ? '저장됨' : '';
        }
      } catch (e) {
        var n2 = document.querySelectorAll('[data-memo-saved]');
        for (var j = 0; j < n2.length; j++) n2[j].textContent = '저장 실패';
      }
    }, 700);
  }

  /* ---------- 입력 동기화 ---------- */
  var APPLY_TEXT_FIELDS = ['name', 'phone', 'birthYear', 'height', 'region', 'job', 'avoidNote', 'allergies', 'channel', 'ideal', 'whyApply', 'mbti'];
  var APPLY_CONSENTS = ['privacy', 'refund', 'media'];
  var ROUND_FIELDS = ['title', 'type', 'date', 'time', 'endTime', 'place', 'fee', 'minBirthYear', 'maxBirthYear'];
  function plusHours(hhmm, hours) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
    if (!m) return '';
    var h = (Number(m[1]) + (hours || 0) + 24) % 24;
    return (h < 10 ? '0' : '') + h + ':' + m[2];
  }
  function syncField(el) {
    var key = el.getAttribute('data-field');
    if (!key) return false;
    var isCheck = el.type === 'checkbox';
    var val = isCheck ? !!el.checked : el.value;
    if (key === 'entryRoundId') { view.entryRoundId = val; return true; }
    if (key === 'waitName') { if (view.wait) { view.wait.name = val; view.wait.error = ''; } return true; }
    if (key === 'waitPhone') {
      if (view.wait) { view.wait.phone = String(val || '').replace(/[^0-9]/g, ''); view.wait.error = ''; }
      return true;
    }
    if (key === 'entryName') { view.entryName = val; return true; }
    if (key === 'entryPhone') { view.entryPhone = val; view.entryError = ''; return true; }
    if (key === 'adminEmail') { view.adminEmail = val; return true; }
    if (key === 'adminPw') { view.adminPw = val; return true; }
    if (key === 'smsCode') {
      view.sms.code = String(val || '').replace(/[^0-9]/g, '').slice(0, 6);
      view.sms.error = '';
      return true;
    }
    if (view.roundFormOpen && ROUND_FIELDS.indexOf(key) >= 0) {
      view.roundForm[key] = val;
      if (key === 'time') {
        var nextEnd = plusHours(val, 2);
        if (nextEnd) {
          view.roundForm.endTime = nextEnd;
          if (typeof document !== 'undefined' && document.querySelector) {
            var endEl = document.querySelector('[data-field="endTime"]');
            if (endEl) endEl.value = nextEnd;
          }
        }
      }
      return true;
    }
    if (APPLY_CONSENTS.indexOf(key) >= 0) { view.apply[key] = val; return true; }
    if (APPLY_TEXT_FIELDS.indexOf(key) >= 0) {
      view.apply[key] = key === 'phone' ? String(val || '').replace(/[^0-9]/g, '') : val;
      if (key === 'ideal') updateIdealCount();
      /* 출생연도는 입력하는 즉시 '한국 나이 ○살' 힌트만 갱신한다
         (전체 render() 를 하면 입력 중인 칸이 사라져 한 글자만 들어간다) */
      if (key === 'birthYear') updateBirthHint();
      return true;
    }
    return false;
  }

  function run(name, el, e) {
    var fn = actions[name];
    if (!fn) {
      if (typeof console !== 'undefined' && console.warn) console.warn('알 수 없는 액션:', name);
      return;
    }
    var out;
    try { out = fn(el || {}, e || {}); } catch (err) {
      if (typeof console !== 'undefined' && console.error) console.error(err);
      return;
    }
    if (out && typeof out.then === 'function') {
      out.catch(function (err) {
        if (typeof console !== 'undefined' && console.error) console.error(err);
      });
    }
  }

  /* 입력 이벤트는 하나씩 나눠 둔다 — 테스트에서 직접 부를 수 있게 UI._internal 로도 내보낸다. */
  function updatePhotoSlot(slotKey) {
    if (typeof document === 'undefined' || !document.querySelector) { render(); return; }
    var wrap = document.querySelector('[data-slot-wrap="' + slotKey + '"]');
    var def = null;
    for (var i = 0; i < Photo.SLOTS.length; i++) {
      if (Photo.SLOTS[i].key === slotKey) { def = Photo.SLOTS[i]; break; }
    }
    if (!wrap || !def || typeof wrap.replaceWith !== 'function') { render(); return; }
    wrap.outerHTML = photoSlot(def, (view.photo && view.photo[slotKey]) || {});
    var note = document.querySelector('[data-photo-note]');
    if (note) note.innerHTML = photoNote(view.photo || {});
  }
  function isSelectEl(el) {
    return String((el && (el.tagName || el.nodeName)) || '').toUpperCase() === 'SELECT';
  }
  function isFileInputEl(el) {
    return String((el && (el.tagName || el.nodeName)) || '').toUpperCase() === 'INPUT' &&
      String(el.type || '').toLowerCase() === 'file';
  }
  /* click 위임: select 와 file input 은 반드시 change 로만 처리한다 */
  function onClick(e) {
    var el = e && e.target;
    while (el && el.getAttribute) {
      if (el.getAttribute('data-stop')) return;   /* 모달 안쪽 클릭은 배경까지 올라가지 않는다 */
      if (isSelectEl(el)) return;
      if (isFileInputEl(el)) return;
      var act = el.getAttribute('data-act');
      if (act) { run(act, el, e); return; }
      el = el.parentNode;
    }
  }
  function onChange(e) {
    var el = e && e.target;
    while (el && el.getAttribute) {
      var act = el.getAttribute('data-act');
      if (act) { run(act, el, e); return; }
      if (el.getAttribute('data-field')) { syncField(el); return; }
      el = el.parentNode;
    }
  }
  function onInput(e) {
    var el = e && e.target;
    if (!el || !el.getAttribute) return;
    if (el.getAttribute('data-act') === 'entry-memo') { run('entry-memo', el, e); return; }
    if (el.getAttribute('data-field')) syncField(el);
  }
  function onKeydown(e) {
    /* '현재 일정' 시트는 ESC 로도 닫힌다 */
    if (e && (e.key === 'Escape' || e.key === 'Esc') && view.gelatoOpen) { closeSchedule(); return; }
    if (e && e.key === 'Enter') {
      var el = e.target;
      if (el && el.getAttribute && el.getAttribute('data-enter')) {
        var act = el.getAttribute('data-enter');
        if (e.preventDefault) e.preventDefault();
        run(act, el, e);
      }
    }
  }

  /* ---------- 젤라또 기계 제스처 — 오른쪽으로 밀기 · 톡 누르기 ----------
     포인터 이벤트로 터치와 마우스를 함께 받는다(아이폰 사파리 포함).
     세로로 끌면 페이지 스크롤에 양보하고, 가로로 24px 넘게 밀면 기계가 돈다. */
  var gdrag = { on: false, id: null, x: 0, y: 0, dx: 0, moved: false, anymove: false, el: null };

  function gelatoNodeOf(node) {
    while (node && node.getAttribute) {
      if (node.getAttribute('data-gelato') != null) return node;
      if (node.getAttribute('data-stop')) return null;
      node = node.parentNode;
    }
    return null;
  }
  function onGelatoDown(e) {
    if (!e || view.gelatoOpen || view.gelatoSpinning) return;
    if (e.button != null && e.button !== 0) return;
    var el = gelatoNodeOf(e.target);
    if (!el) return;
    gdrag.on = true; gdrag.el = el;
    gdrag.id = (e.pointerId == null ? null : e.pointerId);
    gdrag.x = Number(e.clientX || 0); gdrag.y = Number(e.clientY || 0);
    gdrag.dx = 0; gdrag.moved = false; gdrag.anymove = false;
  }
  function onGelatoMove(e) {
    if (!gdrag.on || !e) return;
    if (gdrag.id != null && e.pointerId != null && e.pointerId !== gdrag.id) return;
    var dx = Number(e.clientX || 0) - gdrag.x;
    var dy = Number(e.clientY || 0) - gdrag.y;
    if (Math.abs(dy) > 8 || Math.abs(dx) > 8) gdrag.anymove = true;
    if (!gdrag.moved && Math.abs(dy) > Math.abs(dx) + 8) return;   /* 세로 스크롤에 양보 */
    gdrag.dx = dx;
    if (Math.abs(dx) > 6) gdrag.moved = true;
    if (gdrag.el && gdrag.el.style) {
      /* 손으로 미는 느낌 — 오른쪽으로 밀면 살짝 기운다 */
      gdrag.el.style.transform = 'translateX(' + Math.max(-3, Math.min(18, dx * 0.24)) + 'px) rotate(' +
        Math.max(-2, Math.min(8, dx * 0.1)) + 'deg)';
    }
  }
  function onGelatoUp() {
    if (!gdrag.on) return;
    var dx = gdrag.dx, anymove = gdrag.anymove, el = gdrag.el;
    gdrag.on = false; gdrag.el = null; gdrag.dx = 0; gdrag.moved = false; gdrag.anymove = false;
    if (el && el.style) el.style.transform = '';
    /* 오른쪽으로 24px 넘게 밀었거나, 끌지 않고 톡 누른 경우에만 돈다 */
    if (Math.abs(dx) >= GELATO_SWIPE || !anymove) turnGelato();
  }
  function onGelatoCancel() {
    var el = gdrag.el;
    gdrag.on = false; gdrag.el = null; gdrag.dx = 0; gdrag.moved = false; gdrag.anymove = false;
    if (el && el.style) el.style.transform = '';
  }

  function bind() {
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('pointerdown', onGelatoDown);
    document.addEventListener('pointermove', onGelatoMove);
    document.addEventListener('pointerup', onGelatoUp);
    document.addEventListener('pointercancel', onGelatoCancel);
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('hashchange', function () { parseRoute(); render(); });
    }
  }

  async function init() {
    if (booted) return;
    booted = true;
    view.applyNoticeAck = readNoticeAck();
    parseRoute();
    bind();
    render();
    await loadPublic();
    if (view.mode === 'admin' && API.isSignedIn()) await loadAdmin();
    var creds = readCreds();
    if (creds && creds.roundId && view.mode === 'vote') {
      view.entryRoundId = creds.roundId;
      view.entryName = creds.name;
      view.entryPhone = creds.phone;
      await doLookup(creds.roundId, creds.name, creds.phone);
    }
  }

  return {
    init: init, render: render, go: go, view: view, actions: actions, run: run, headerInner: headerInner,
    _internal: {
      parseRoute: parseRoute, voteView: voteView, introView: introView, applyView: applyView,
      adminView: adminView, participantView: participantView, resultModel: resultModel,
      timelineHtml: timelineHtml, printSheetHtml: printSheetHtml, seatsFor: seatsFor, loadPublic: loadPublic,
      loadAdmin: loadAdmin, doLookup: doLookup, syncField: syncField, stepBody: stepBody,
      applyData: applyData, submitApply: submitApply,
      onClick: onClick, onChange: onChange, onInput: onInput, waitModal: waitModal,
      onGelatoDown: onGelatoDown, onGelatoMove: onGelatoMove, onGelatoUp: onGelatoUp, onGelatoCancel: onGelatoCancel,
      gelatoSection: gelatoSection, scheduleSheet: scheduleSheet, scheduleBody: scheduleBody,
      turnGelato: turnGelato, openSchedule: openSchedule, closeSchedule: closeSchedule,
      adminSelected: adminSelected, selectedList: selectedList, contactsText: contactsText,
    }
  };
})();
