/* ============================================================
   SMS — Firebase 휴대폰 인증(Phone Auth) 문자 인증
   · 실제 배포: gstatic CDN 의 firebase compat SDK 를 필요할 때 불러온다.
   · 테스트/미리보기: window.__NUMELTI_MOCK_SMS__ 가 있으면 네트워크 없이 동작.
   ============================================================ */
var SMS = (function () {
  'use strict';

  var CONFIG = {
    apiKey: 'AIzaSyB9V0f8xEXz60zhRLVmYxhoUfRe7VHTkeE',
    authDomain: 'numelti-dating.firebaseapp.com',
    projectId: 'numelti-dating',
    storageBucket: 'numelti-dating.firebasestorage.app',
    messagingSenderId: '1022036216915',
    appId: '1:1022036216915:web:6cdc351d479a73b75bcaa6'
  };
  var SDK_VERSION = '10.14.1';
  var CDN = 'https://www.gstatic.com/firebasejs/' + SDK_VERSION + '/';

  var state = { loading: null, verifier: null, confirmer: null, mockCache: null };

  /* ---------- 도우미 ---------- */
  function digits(s) { return String(s == null ? '' : s).replace(/[^0-9]/g, ''); }
  function toE164(raw) {
    var d = digits(raw);
    if (!d) return '';
    if (d.indexOf('82') === 0 && d.charAt(0) !== '0') return '+' + d;
    if (d.charAt(0) === '0') return '+82' + d.slice(1);
    return '+82' + d;
  }
  function formatPhone(raw) {
    var d = digits(raw);
    if (d.indexOf('82') === 0 && d.charAt(0) !== '0') d = '0' + d.slice(2);
    if (d.length === 11) return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
    if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    return d;
  }
  function isKoreanMobile(raw) {
    var d = digits(raw);
    if (d.indexOf('82') === 0 && d.charAt(0) !== '0') d = '0' + d.slice(2);
    return /^01[016789][0-9]{7,8}$/.test(d);
  }
  function fbError(code) {
    var e = new Error(code);
    e.code = code;
    return e;
  }

  /* ---------- 테스트 대역 ---------- */
  function mock() {
    var m = (typeof window !== 'undefined' && window.__NUMELTI_MOCK_SMS__) || null;
    if (m !== state.mockCache) state.mockCache = m;
    return m;
  }
  function isMock() { return !!mock(); }
  function mode() { return isMock() ? 'mock' : 'firebase'; }

  function mockSend(phone) {
    var m = mock();
    return new Promise(function (resolve, reject) {
      var run = function () {
        if (m.failSend) { reject(fbError(String(m.failSend))); return; }
        m.sent = m.sent || [];
        m.sent.push({ phone: toE164(phone), raw: phone, at: Date.now() });
        m.lastPhone = toE164(phone);
        resolve({ ok: true, mock: true, phone: toE164(phone) });
      };
      if (typeof setTimeout === 'function' && m.sendDelayMs) setTimeout(run, Number(m.sendDelayMs));
      else run();
    });
  }
  function mockConfirm(code) {
    var m = mock();
    return new Promise(function (resolve, reject) {
      if (m.failConfirm) { reject(fbError(String(m.failConfirm))); return; }
      var expect = String(m.code || '123456');
      if (String(code) !== expect) { reject(fbError('auth/invalid-verification-code')); return; }
      m.verified = true;
      m.verifiedPhone = m.lastPhone || '';
      resolve({ ok: true, mock: true });
    });
  }

  /* ---------- 오류 → 한국어 안내 ---------- */
  var MESSAGES = {
    'auth/invalid-phone-number': '휴대폰 번호 형식이 맞지 않아요. 숫자만으로 다시 입력해 주세요.',
    'auth/missing-phone-number': '휴대폰 번호를 입력해 주세요.',
    'auth/too-many-requests': '인증 요청이 너무 많아요. 1~2분 뒤에 다시 시도해 주세요.',
    'auth/quota-exceeded': '지금은 인증 문자를 보낼 수 없어요(일일 한도). 잠시 후 다시 시도해 주세요.',
    'auth/code-expired': '인증번호가 만료됐어요. 인증번호를 다시 받아 주세요.',
    'auth/invalid-verification-code': '인증번호가 맞지 않아요. 문자로 받은 6자리를 다시 확인해 주세요.',
    'auth/invalid-verification-id': '인증 세션이 만료됐어요. 인증번호를 다시 받아 주세요.',
    'auth/unauthorized-domain': '지금 접속한 주소가 Firebase 승인 도메인에 없어요. 운영자에게 알려 주세요.',
    'auth/invalid-app-credential': '지금 접속한 주소가 Firebase 승인 도메인에 없어요. 운영자에게 알려 주세요.',
    'auth/captcha-check-failed': '로봇 확인(로봇이 아닙니다)에 실패했어요. 다시 시도해 주세요.',
    'auth/billing-not-enabled': 'Firebase 프로젝트에서 SMS 발송 설정(Blaze 요금제)이 꺼져 있어요.',
    'auth/operation-not-allowed': 'Firebase 콘솔에서 전화번호(Phone) 로그인을 사용 설정해 주세요.',
    'auth/argument-error': '인증 화면을 준비하지 못했어요. 페이지를 새로 고친 뒤 다시 시도해 주세요.',
    'auth/network-request-failed': '네트워크 오류로 인증 문자를 보내지 못했어요. 연결을 확인해 주세요.',
    'sms/load-failed': '인증 모듈을 불러오지 못했어요. 광고 차단 프로그램을 끄고 새로 고침해 주세요.'
  };
  function message(err) {
    var code = (err && (err.code || err.name)) || '';
    if (MESSAGES[code]) return MESSAGES[code];
    if (err && err.code) return MESSAGES[err.code] || ('인증에 문제가 생겼어요. (' + err.code + ') 잠시 후 다시 시도해 주세요.');
    return (err && err.message) || '인증에 문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
  }

  /* ---------- Firebase SDK 불러오기 ---------- */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      if (typeof document === 'undefined' || !document.createElement) { reject(fbError('sms/load-failed')); return; }
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(fbError('sms/load-failed')); };
      var head = document.head ||
        (document.getElementsByTagName && document.getElementsByTagName('head') && document.getElementsByTagName('head')[0]) ||
        document.body;
      if (!head || !head.appendChild) { reject(fbError('sms/load-failed')); return; }
      head.appendChild(s);
    });
  }
  function load() {
    if (state.loading) return state.loading;
    state.loading = (async function () {
      if (typeof firebase === 'undefined') {
        await loadScript(CDN + 'firebase-app-compat.js');
        await loadScript(CDN + 'firebase-auth-compat.js');
      }
      if (typeof firebase === 'undefined') throw fbError('sms/load-failed');
      if (!firebase.apps || !firebase.apps.length) firebase.initializeApp(CONFIG);
      return firebase;
    })();
    state.loading.catch(function () { state.loading = null; });
    return state.loading;
  }

  /* ---------- 인증 ---------- */
  function resetVerifier() {
    if (state.verifier && state.verifier.clear) {
      try { state.verifier.clear(); } catch (e) { /* 위젯이 이미 사라졌으면 무시 */ }
    }
    state.verifier = null;
  }
  function reset() {
    state.confirmer = null;
    resetVerifier();
  }

  async function send(phoneRaw, containerId) {
    if (!isKoreanMobile(phoneRaw)) throw fbError('auth/invalid-phone-number');
    if (isMock()) return mockSend(phoneRaw);
    var fb = await load();
    var el = (typeof document !== 'undefined' && document.getElementById)
      ? document.getElementById(containerId || 'recaptcha-container') : null;
    if (!el) throw fbError('auth/argument-error');
    resetVerifier();
    state.verifier = new fb.auth.RecaptchaVerifier(el, { size: 'normal' });
    state.confirmer = await fb.auth().signInWithPhoneNumber(toE164(phoneRaw), state.verifier);
    return { ok: true, phone: toE164(phoneRaw) };
  }

  async function confirm(code) {
    var c = digits(code);
    if (c.length !== 6) throw fbError('auth/invalid-verification-code');
    if (isMock()) return mockConfirm(c);
    if (!state.confirmer) throw fbError('auth/code-expired');
    var res = await state.confirmer.confirm(c);
    return {
      ok: true,
      user: res && res.user ? { uid: res.user.uid, phoneNumber: res.user.phoneNumber } : null
    };
  }

  return {
    config: CONFIG,
    mode: mode, isMock: isMock,
    digits: digits, toE164: toE164, formatPhone: formatPhone, isKoreanMobile: isKoreanMobile,
    send: send, confirm: confirm, reset: reset, message: message,
    _state: state
  };
})();
