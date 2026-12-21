"""UI 종단 검증: 빌드된 index.html 을 DOM 심(shim) + Supabase 대역(mock) 위에서 실제로 돌린다.
   - 소개/신청/투표·매칭 화면이 mock DB 를 읽어 그리는지
   - 5단계 신청서(휴대폰 번호 확인 → Firebase SMS 인증(대역) → 일정 선택 → 프로필 → 사진 3장) 흐름
   - 사진이 Supabase Storage 로 올라가고, 버킷이 없으면 DataURL 로 폴백하는지
   - 신청·투표·결과·2차 연결(요청→수락) 이 DB 를 거쳐 동작하는지
   - 운영자 이메일 로그인 · 입장 제어 · 배정 · 매칭 집계 · CSV · 회차 생성/수정(출생연도 제한)
   """
import json
import os
import re
import sys

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HTML = os.path.join(ROOT, "index.html")
MOCK = os.path.join(ROOT, "tests", "mock_supabase.js")

SHIM = r"""
var __els = {};
function __stub(id) {
  var attrs = {};
  var el = {
    id: id, innerHTML: '', textContent: '', value: '', checked: false,
    type: 'text', className: '', style: {}, files: null,
    classList: { add: function(){}, remove: function(){}, toggle: function(){}, contains: function(){ return false; } },
    addEventListener: function(){}, removeEventListener: function(){},
    appendChild: function(){}, removeChild: function(){}, remove: function(){},
    setAttribute: function(k, v){ attrs[k] = String(v); },
    getAttribute: function(k){ return k in attrs ? attrs[k] : null; },
    querySelector: function(){ return __stub('q'); }, querySelectorAll: function(){ return []; },
    focus: function(){}, select: function(){}, click: function(){}
  };
  var html = '';
  Object.defineProperty(el, 'outerHTML', {
    get: function(){ return html || ('<header id="' + id + '">' + el.innerHTML + '</header>'); },
    set: function(v){ html = String(v); attrs.__html = html; }
  });
  return el;
}
function resetDom() {
  __els = {};
  ['site-head','app','print-sheet'].forEach(function (id) { __els[id] = __stub(id); });
}
resetDom();
var document = {
  getElementById: function (id) { if (!__els[id]) __els[id] = __stub(id); return __els[id]; },
  createElement: function () { return __stub('new'); },
  querySelector: function () { return __stub('q'); },
  querySelectorAll: function () { return []; },
  addEventListener: function () {},
  execCommand: function () { return true; },
  body: { className: '', appendChild: function(){}, removeChild: function(){} }
};
var localStorage = (function(){ var m={}; return { getItem:function(k){return k in m?m[k]:null;}, setItem:function(k,v){m[k]=String(v);}, removeItem:function(k){delete m[k];}, clear:function(){m={};} }; })();
var sessionStorage = (function(){ var m={}; return { getItem:function(k){return k in m?m[k]:null;}, setItem:function(k,v){m[k]=String(v);}, removeItem:function(k){delete m[k];}, clear:function(){m={};} }; })();
var location = { href: 'https://numelti-dating.vercel.app/', search: '', hash: '', protocol: 'https:' };
var navigator = { clipboard: null };
/* 테스트용 Firebase SMS 대역 — window.__NUMELTI_MOCK_SMS__ 가 있으면 네트워크를 타지 않는다 */
var window = {
  confirm: function(){ return true; }, print: function(){}, scrollTo: function(){},
  addEventListener: function(){}, location: location, document: document,
  __NUMELTI_MOCK_SMS__: { code: '123456', sent: [], verified: false }
};
var console = { warn: function(){}, log: function(){}, error: function(){} };
function setTimeout(fn){ return 0; }
function clearTimeout(){}
/* 파일 선택 대역: { dataUrl: 'data:image/jpeg;base64,...' } */
function FileReader(){ this.result = ''; this.onload = null; this.onerror = null; }
FileReader.prototype.readAsDataURL = function (file) {
  this.result = (file && file.dataUrl) || 'data:image/jpeg;base64,AAAA';
  if (this.onload) this.onload();
};
"""


def drain(c, limit=600):
    """async/await 체인을 끝까지 실행"""
    for _ in range(limit):
        if not c.execute_pending_job():
            return


def build_ctx():
    c = quickjs.Context()
    c.eval(SHIM)
    with open(MOCK, encoding="utf-8") as f:
        c.eval(f.read())
    # ---- 기준 데이터 (round 1 = 4:4, round 2 = 1:1) ----
    c.eval("""
    (function(){
      var r1 = __mock.addRound({ id:'r-1', title:'1월 10일 서울대입구 4:4', date:'2027-01-10',
        time:'19:00', end_time:'21:00', join_code:'NM0110', status:'open' });
      __mock.addRound({ id:'r-2', type:'11', title:'1월 12일 1:1 촬영 콘텐츠', date:'2027-01-12',
        time:'14:00', end_time:'16:00', join_code:'CN0112', status:'open', fee:0,
        place:'서울대입구 촬영 스튜디오' });
      var men = ['김도윤','이준호','박서준','최민재'];
      var women = ['정하윤','한지민','오세린','윤가은'];
      var mbtiM = ['ESTJ','ENFJ','ISFJ','ISTJ'], mbtiF = ['ENFP','ISFJ','ESFP','INFJ'];
      for (var i=0;i<4;i++){
        __mock.addApp({ id:'a-m'+(i+1), round_id:'r-1', name:men[i], gender:'M', age:30+i,
          phone:'010-1000-000'+(i+1), number:i+1, mbti:mbtiM[i], confirmed:true, paid:true,
          job:['개발자','물류 운영','초등교사','세무사'][i], region:'관악구', intro:'안녕하세요' });
        __mock.addApp({ id:'a-f'+(i+1), round_id:'r-1', name:women[i], gender:'F', age:28+i,
          phone:'010-1000-001'+(i+1), number:i+1, mbti:mbtiF[i], confirmed:true, paid:true,
          job:['마케터','간호사','카페 매니저','에디터'][i], region:'동작구', intro:'반가워요' });
      }
      __mock.addApp({ id:'a-wait', round_id:'r-1', name:'대기자', gender:'M', age:31,
        phone:'010-1000-0099', number:null, confirmed:false, paid:false, mbti:'INTP' });
      __mock.addVote('r-1','a-m2',1);
      __mock.addVote('r-1','a-m1',2);
      __mock.addVote('r-1','a-f2',1);
      __mock.addVote('r-1','a-f3',2);
    })();
    """)
    html = open(HTML, encoding="utf-8").read()
    for s in re.findall(r"<script>(.*?)</script>", html, re.S):
        c.eval(s)
    drain(c)
    return c


passed = 0
failed = 0


def check(name, cond, extra=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"  ok   {name}")
    else:
        failed += 1
        print(f"  FAIL {name} {str(extra)[:260]}")


def html_of(c):
    return c.eval("document.getElementById('app').innerHTML")


def head_of(c):
    return c.eval("document.getElementById('site-head').innerHTML")


def nav_items(c):
    head = head_of(c)
    if '<nav class="tabs">' not in head:
        return []
    nav = head.split('<nav class="tabs">')[1].split('</nav>')[0]
    return [('on' in cls.split(), body) for cls, body in
            re.findall(r'<button type="button" class="([^"]*)"[^>]*>([^<]*)</button>', nav)]


def run(c, act, **attrs):
    sets = "".join(f"el.setAttribute({json.dumps(k)}, {json.dumps(str(v))});" for k, v in attrs.items())
    props = ""
    if "value" in attrs:
        props += f"el.value = {json.dumps(str(attrs['value']))};"
    if "checked" in attrs:
        props += f"el.checked = {'true' if str(attrs['checked']).lower() == 'true' else 'false'};"
    c.eval("(function(){ var el = __stub('t'); " + sets + props + " UI.run(" + json.dumps(act) + ", el); })()")
    drain(c)


def js(c, expr):
    return json.loads(c.eval("JSON.stringify(" + expr + ")"))


def field(c, key, value, kind="text", checked=False):
    """폼 입력 한 칸을 타이핑한 것과 같게 만든다(syncField)."""
    c.eval(
        "(function(){ var el = __stub('t'); el.setAttribute('data-field', %s); el.type = %s; el.value = %s; el.checked = %s;"
        " UI._internal.syncField(el); })()"
        % (json.dumps(key), json.dumps(kind), json.dumps(str(value)), "true" if checked else "false")
    )


def pick_photo(c, slot, b64="AAAA"):
    c.eval(
        "(function(){ var el = __stub('t'); el.setAttribute('data-slot', %s);"
        " el.files = [{ dataUrl: 'data:image/jpeg;base64,%s', name: 'p.jpg' }];"
        " UI.run('photo-pick', el); })()" % (json.dumps(slot), b64)
    )
    drain(c)


def age_rows(c):
    """일정 카드 나이 보기 패널의 (출생연도, 성별, 막대%, 인원) 목록"""
    return re.findall(
        r'<span class="age-yy">([^<]+)</span><span class="age-bar"><i class="([fm])" style="width:(\d+)%"></i></span>'
        r'<span class="age-cnt">(\d+)명</span>', html_of(c))


def apply_state(c, **kw):
    c.eval("Object.assign(UI.view.apply, %s);" % json.dumps(kw))


def set_sms_code(c, code):
    field(c, "smsCode", code)


def card_html(c, rid):
    """소개 탭의 회차 카드 하나만 떼어낸 HTML"""
    h = html_of(c)
    marker = 'data-act="round-open" data-id="%s"' % rid
    i = h.find(marker)
    if i < 0:
        return ""
    j = h.find('data-act="round-open"', i + len(marker))
    return h[i:j if j > 0 else len(h)]


def modal_html(c):
    """마지막에 열린 모달 조각"""
    h = html_of(c)
    i = h.rfind('<div class="modal-back"')
    return h[i:] if i >= 0 else ""


def click(c, tag_name="BUTTON", **attrs):
    """document click 위임 핸들러를 실제 브라우저처럼 호출한다"""
    sets = "".join(f"el.setAttribute({json.dumps(k)}, {json.dumps(str(v))});" for k, v in attrs.items())
    c.eval("(function(){ var el = __stub('t'); el.parentNode = null; el.tagName = %s;"
           " el.value = %s; %s UI._internal.onClick({ target: el }); })()"
           % (json.dumps(tag_name), json.dumps(str(attrs.get("value", ""))), sets))
    drain(c)


def change(c, tag_name="SELECT", **attrs):
    """change 위임 핸들러 (셀렉트 값 변경)"""
    sets = "".join(f"el.setAttribute({json.dumps(k)}, {json.dumps(str(v))});" for k, v in attrs.items())
    c.eval("(function(){ var el = __stub('t'); el.parentNode = null; el.tagName = %s;"
           " el.value = %s; %s UI._internal.onChange({ target: el }); })()"
           % (json.dumps(tag_name), json.dumps(str(attrs.get("value", ""))), sets))
    drain(c)


def patch_calls(c, app_id):
    """mock 요청 로그에서 그 신청서로 나간 PATCH 목록"""
    return [x for x in js(c, "__mock.calls")
            if x["method"] == "PATCH" and ("applications?id=eq." + app_id) in x["url"] and x["body"]]


def main():
    c = build_ctx()

    print("\n[소개 탭 — 실제 DB 회차]")
    h = html_of(c)
    check("회차 카드", "1월 10일 서울대입구 4:4" in h, h[:300])
    check("회차 카드 참여 가능 나이 표시", "참여 가능 나이" in h and "전 연령(제한 없음)" in h, h[:400])
    check("남은 자리 0/4", "0자리 남음" in h)
    check("여자 자리 게이지 4", h.count("0자리 남음") == 2, h.count("0자리 남음"))
    check("FAQ", "자주 묻는 질문" in h)
    check("하단 CTA", "지금 누멜티 신청하기" in h)
    check("1:1 회차는 일정 목록에서 제외", "1:1 촬영 콘텐츠도 모집 중이에요" in h and "1월 12일 1:1 촬영 콘텐츠" not in h,
          h[:200])
    check("문의처 실제 번호", "070-8979-4818" in h)
    tabs = nav_items(c)
    check("일반 화면 3탭", [t[1] for t in tabs] == ["소개", "신청", "투표·매칭"], tabs)
    check("소개 탭 활성", tabs[0][0] and sum(1 for on, _ in tabs if on) == 1)
    check("일반 화면에 운영자 진입점 없음",
          "운영자 로그인" not in h and "운영자 모드" not in h and "ADMIN" not in head_of(c),
          head_of(c)[:200])

    print("\n[소프트아이스크림 머신 — 본문에는 기계만, 일정은 시트에만]")
    h = html_of(c)
    hero_i = h.find('<section class="hero">')
    gel_i = h.find('data-gelato="1"')
    how_i = h.find("이렇게 진행돼요")
    check("본문에 소프트아이스크림 머신", hero_i >= 0 and gel_i > 0, (hero_i, gel_i))
    check("머신은 히어로 아래 · 진행 안내 위", hero_i < gel_i < how_i, (hero_i, gel_i, how_i))
    check("히어로의 1:1 신청 버튼은 없어짐", "유튜브 촬영 1:1 소개팅 무료 신청하기" not in h[:gel_i],
          h[hero_i:gel_i][:300])
    check("본문에 일정 목록 섹션이 없다", "다가오는 일정" not in h and 'class="sec-title">현재 일정' not in h)
    check("시트는 기본으로 닫힘", "sheet-back" in h and "sheet-back is-open" not in h,
          h[h.find("sheet-back") - 60:][:220])
    check("시트 닫힌 상태는 aria-hidden", 'data-schedule-back="1" aria-hidden="true"' in h, h[-1200:])
    check("시트 제목 '현재 일정'", 'id="schedule-title">현재 일정' in h)
    check("우측 상단 X 닫기 버튼", 'class="sheet-x" data-act="schedule-close"' in h, h[-900:])
    check("시트 안에 회차 카드", 'data-act="round-open" data-id="r-1"' in h)
    check("레버 안내 문구", "레버를 아래로 당기면" in h and "현재 일정</b> 보기" in h)
    check("시트 하단 지금 신청 버튼", 'data-act="schedule-apply"' in h and "지금 누멜티 신청하기" in h)
    check("머신은 클레이 영상 한 편으로 그린다",
          '<video class="gm-video" src="gelato-clay.mp4"' in h and 'playsinline' in h,
          h[h.find("gm-scene"):][:260])
    check("빈 콘 그림은 HTML 에 인라인(즉시 표시)", 'gm-video gm-still gm-cover' in h
          and 'data:image/webp;base64,' in h, h[h.find("gm-scene"):][:300])
    check("콘 그림을 파일로 따로 받지 않는다", 'src="gelato-poster.webp"' not in h and 'poster="gelato-poster.webp"' not in h)
    check("영상은 muted·playsinline 속성으로 시작", ' preload="auto" muted' in h and 'playsinline' in h)
    check("소리를 켜는 코드(muted = false)가 없다", "muted = false" not in h and "muted=false" not in h)
    check("video 에 poster 속성을 두지 않는다 — 아이폰은 비재생 video 의 poster·첫 프레임을 그리지 않고\n"
          "덮개 그림을 video 레이어로 가려 버린다", 'poster=' not in h[h.find("gm-scene"):][:400]
          if "gm-scene" in h else False, h[h.find("gm-scene"):][:300])
    raw_html = open(HTML, encoding="utf-8").read()
    check("재생 전 video 는 CSS 로 숨기고, 재생이 시작(is-live)하면 드러낸다",
          "video.gm-video { visibility: hidden; }" in raw_html
          and "video.gm-video.is-live { visibility: visible; }" in raw_html)
    dock_css = raw_html[raw_html.find(".cta-dock {"):][:520]
    check("하단 신청 바는 안내 문구 자리부터 불투명한 흰 바탕(본문 문구와 겹쳐 보이지 않게)",
          "background: var(--bg);" in dock_css and ".cta-dock::before" in dock_css
          and "rgba(250, 247, 242, 0)" not in dock_css, dock_css[:300])
    check("레버 잡는 자리", 'gm-lever-hit' in h)
    check("손끝을 따라 내려가는 잡기 표시", 'gm-grab' in h and 'gm-grab-tip' in h)
    check("예전 조각 레이어는 사라졌다", not any(k in h for k in
          ('gm-b1', 'gm-stream-body', 'gm-cone-group')), h[h.find("gm-scene"):][:200])

    print("\n[소프트아이스크림 머신 — 레버를 일정 거리 이상 당겨야 영상이 시작된다]")
    c.eval("""
    globalThis.__classes = {};
    globalThis.__lever = __stub('gb');
    globalThis.__hint = { innerHTML: '' };
    globalThis.__vidClass = {};
    globalThis.__vidEvents = {};
    globalThis.__vid = {
      muted: true, currentTime: 0, plays: 0, paused: true, readyState: 0,
      classList: {
        add: function (k) { __vidClass[k] = 1; },
        remove: function (k) { delete __vidClass[k]; },
        contains: function (k) { return !!__vidClass[k]; }
      },
      play: function () {
        this.plays++; this.paused = false;
        return { then: function (ok, fail) {
          globalThis.__thenOk = ok; globalThis.__thenFail = fail;
          if (ok) ok();              /* 실제 브라우저처럼 재생이 시작되면 곧바로 알린다 */
          return this;
        } };
      },
      pause: function () { this.paused = true; },
      addEventListener: function (k, fn) {
        __vidEvents[k] = fn;
        if (k === 'ended') globalThis.__onEnded = fn;
        if (k === 'volumechange') globalThis.__onVolumeChange = fn;
      }
    };
    globalThis.__fireVid = function (k) { if (__vidEvents[k]) __vidEvents[k](); };
    globalThis.__gEl = __stub('g');
    globalThis.__cover = { style: {} };
    __gEl.setAttribute('data-gelato', '1');
    __gEl.classList = { add: function (k) { __classes[k] = 1; },
                        remove: function (k) { delete __classes[k]; },
                        contains: function (k) { return !!__classes[k]; },
                        toggle: function () {} };
    __gEl.querySelector = function (sel) {
      if (sel === '.gm-video') return __vid;
      if (sel === '.gm-cover') return __cover;
      if (sel === '.gm-grab') return __lever;
      return null;
    };
    document.querySelector = function (sel) {
      if (sel === '.gelato-hint') return __hint;
      if (sel === '.gelato-mach') return __gEl;
      return __stub('q');
    };
    """)
    TRIGGER = js(c, "UI._internal.GELATO_DRAG_TRIGGER")
    check("임계 거리는 44px", TRIGGER == 44, TRIGGER)
    check("영상 파일은 gelato-clay.mp4", js(c, "UI._internal.GELATO_VIDEO") == "gelato-clay.mp4")
    SPIN_MS = js(c, "UI._internal.GELATO_SPIN_MS")
    check("안전망 타이머는 영상(3.03초)보다 길다", SPIN_MS >= 3100, SPIN_MS)

    def gdown():
        c.eval("UI._internal.onGelatoDown({ target: __gEl, clientX: 100, clientY: 100, pointerId: 1, button: 0 });")

    def gmove(dx=0, dy=0):
        c.eval("UI._internal.onGelatoMove({ clientX: %d, clientY: %d, pointerId: 1 });" % (100 + dx, 100 + dy))

    def gup(dx=0, dy=0):
        c.eval("UI._internal.onGelatoUp({ clientX: %d, clientY: %d, pointerId: 1 });" % (100 + dx, 100 + dy))
        drain(c)

    def tap():
        """톡 누르고 뗌 (이동 없음)"""
        gdown(); gup()

    def swipe(dx=0, dy=0):
        """누름 → 이동 → 뗌"""
        gdown(); gmove(dx, dy); gup(dx, dy)

    def grab_tf():
        return c.eval("String(__lever.style.transform || '')")

    tap()
    check("그냥 톡 누르면 안 나옴", js(c, "UI.view.gelatoSpinning") is False)
    check("톡만 누르면 빈 콘 덮개는 그대로", c.eval("__cover.style.display || ''") == "", c.eval("__cover.style.display || ''"))
    check("톡 누르면 무음 프리웜(play→pause→0)만 걸고 영상은 숨긴 채로 둔다",
          js(c, "__vid.plays") == 1 and js(c, "__vid.muted") is True
          and js(c, "__vid.paused") is True and js(c, "__vid.currentTime") == 0
          and js(c, "!!__vidClass['is-live']") is False and js(c, "UI.view.gelatoTurned") is False,
          (js(c, "__vid.plays"), js(c, "__vid.paused"), js(c, "__vidClass")))
    check("톡 누르면 아직 닫힘", js(c, "UI.view.gelatoOpen") is False and "sheet-back is-open" not in html_of(c))
    click(c, "BUTTON", **{"data-act": "gelato-turn", "data-gelato": "1"})
    check("버튼 클릭(마우스·터치)만으로도 안 나옴", js(c, "UI.view.gelatoSpinning") is False
          and js(c, "UI.view.gelatoTurned") is False, html_of(c)[:0])

    swipe(0, 12)
    check("짧게 당기면 안 나옴", js(c, "UI.view.gelatoSpinning") is False)
    check("짧게 당긴 뒤 아직 닫힘", js(c, "UI.view.gelatoOpen") is False and "sheet-back is-open" not in html_of(c))
    swipe(60, 6)
    check("가로로 끌면 양보", js(c, "UI.view.gelatoSpinning") is False, js(c, "UI.view.gelatoTurned"))

    gdown(); gmove(0, 28)
    check("임계 전에는 잡기 표시가 손끝을 따라 내려간다",
          "translateY(28" in grab_tf() and js(c, "UI.view.gelatoSpinning") is False, grab_tf())
    check("잡고 있는 동안 드래그 클래스", js(c, "!!__classes['is-dragging']") is True)
    check("임계 전에는 영상이 시작되지 않는다", js(c, "__vid.muted") is True
          and js(c, "__vid.paused") is True and js(c, "!!__vidClass['is-live']") is False
          and js(c, "UI.view.gelatoSpinning") is False,
          (js(c, "__vid.paused"), js(c, "__vidClass")))
    gup(0, 28)
    check("임계 전에 손을 떼면 표시가 원위치", grab_tf() == '', grab_tf())
    check("임계 전에 손을 떼면 드래그 클래스도 해제", js(c, "!!__classes['is-dragging']") is False)
    check("임계 전에 손을 떼면 발동 안 함", js(c, "UI.view.gelatoSpinning") is False and js(c, "UI.view.gelatoTurned") is False)
    check("임계 전에 손을 떼면 빈 콘 덮개가 그대로 보인다",
          c.eval("__cover.style.display || ''") == "" and js(c, "!!__vidClass['is-live']") is False)

    c.eval("globalThis.__timers = []; setTimeout = function(fn, ms){ __timers.push({ ms: ms, fn: fn }); return 1; };")
    gdown(); gmove(0, TRIGGER - 1)
    check("임계 직전(%dpx)까지는 아직 안 나옴" % (TRIGGER - 1), js(c, "UI.view.gelatoSpinning") is False)
    before = js(c, "__vid.plays")
    gmove(0, TRIGGER)
    check("임계 거리(%dpx)에 닿는 즉시 — 손을 떼기 전에 — 재생" % TRIGGER,
          js(c, "UI.view.gelatoSpinning") is True)
    check("그 순간 영상이 처음부터 무음으로 재생", js(c, "__vid.muted") is True
          and js(c, "__vid.currentTime") == 0 and js(c, "__vid.paused") is False,
          (js(c, "__vid.muted"), js(c, "__vid.currentTime")))
    c.eval("__vid.muted = false; __onVolumeChange && __onVolumeChange();")
    check("무음이 풀리려 하면 곧바로 muted = true 로 되돌린다", js(c, "__vid.muted") is True)
    check("재생이 시작(playing)하기 전에는 빈 콘 덮개를 걷지 않는다 — 베이지 배경이 드러나지 않게",
          (c.eval("__cover.style.display || ''") == "") and js(c, "!!__vidClass['is-live']") is False,
          (c.eval("__cover.style.display || ''"), js(c, "__vidClass")))
    c.eval("__fireVid('playing')")
    check("재생이 시작되면(playing) 빈 콘 덮개를 걷어 영상을 보여 준다",
          c.eval("__cover.style.display || ''") == "none" and js(c, "!!__vidClass['is-live']") is True,
          (c.eval("__cover.style.display || ''"), js(c, "__vidClass")))
    check("영상 재생은 한 번만", js(c, "__vid.plays") == before + 1, (before, js(c, "__vid.plays")))
    gup(0, TRIGGER + 4)
    check("그대로 뗀 뒤에도 한 번만 뽑힌다", js(c, "UI.view.gelatoSpinning") is True
          and js(c, "__timers.map(function(t){ return t.ms; })") == [SPIN_MS],
          js(c, "__timers.map(function(t){ return t.ms; })"))
    check("뽑는 중 클래스", js(c, "!!__classes['spinning']") is True)
    check("뽑는 동안 안내 문구 교체", "아이스크림이 나오는 중" in js(c, "__hint.innerHTML"))
    check("영상이 끝나기 전에는 시트가 닫혀 있다", js(c, "UI.view.gelatoOpen") is False
          and "sheet-back is-open" not in html_of(c))
    check("안전망 타이머는 영상 길이보다 뒤에 걸린다", js(c, "__timers[0].ms") >= 3100, js(c, "__timers[0].ms"))

    # 재생이 브라우저에 막힌 경우 — 무음을 다시 보장하고 한 번 더 재생을 시도한다
    plays = js(c, "__vid.plays")
    c.eval("__thenFail()")
    check("재생이 막히면 muted 를 보장하고 다시 시도해 영상은 계속 나온다", js(c, "__vid.muted") is True
          and js(c, "__vid.plays") == plays + 1 and js(c, "__vid.paused") is False,
          (js(c, "__vid.muted"), js(c, "__vid.plays")))

    c.eval("__onEnded && __onEnded()")
    drain(c)
    h = html_of(c)
    check("영상이 끝나면(ended) '현재 일정' 시트가 열림", js(c, "UI.view.gelatoOpen") is True
          and "sheet-back is-open" in h)
    check("여는 애니메이션은 한 번만", "is-opening" in h)
    check("열린 시트에 일정 카드", "1월 10일 서울대입구 4:4" in h and 'data-act="round-open" data-id="r-1"' in h)
    c.eval("__timers.length && __timers[__timers.length - 1].fn()")
    drain(c)
    check("ended 뒤 안전망 타이머가 다시 불러도 시트는 한 번만",
          js(c, "UI.view.gelatoOpen") is True
          and html_of(c).count("sheet-back is-open") == 1)
    check("기계는 아이스크림이 나온 상태로 남는다", js(c, "UI.view.gelatoTurned") is True
          and "gelato-mach turned" in html_of(c), html_of(c)[html_of(c).find("gelato-mach"):][:80])
    h = html_of(c)
    check("끝난 뒤에는 마지막 프레임 그림으로 남는다", "gm-still" in h and 'data:image/webp;base64,' in h
          and '<video class="gm-video"' not in h, h[h.find("gm-scene"):][:200])
    c.eval("setTimeout = function(fn){ return 0; };")

    print("\n[현재 일정 시트 — X · 배경 닫기 · 다시 열기]")
    run(c, "schedule-close")
    h = html_of(c)
    check("X 닫기", js(c, "UI.view.gelatoOpen") is False and "sheet-back is-open" not in h)
    check("본문은 그대로, 안내만 '다시 보기'", "현재 일정</b> 다시 보기" in h, h[h.find("gelato-hint"):][:120])
    tap()
    check("한 번 뽑은 뒤엔 톡 눌러도 바로 열린다", js(c, "UI.view.gelatoOpen") is True
          and "sheet-back is-open" in html_of(c))
    run(c, "schedule-close")
    swipe(0, 20)
    check("한 번 뽑은 뒤엔 짧게 당겨도 바로 열린다", js(c, "UI.view.gelatoOpen") is True,
          js(c, "UI.view.gelatoSpinning"))
    run(c, "schedule-close")
    click(c, "BUTTON", **{"data-act": "gelato-turn", "data-gelato": "1"})
    h = html_of(c)
    check("한 번 뽑은 기계는 2초 기다리지 않고 바로 열림", js(c, "UI.view.gelatoOpen") is True and "sheet-back is-open" in h
          and js(c, "UI.view.gelatoSpinning") is False)
    click(c, "DIV", **{"data-act": "schedule-close", "data-schedule-back": "1"})
    check("배경 클릭으로 닫힘", js(c, "UI.view.gelatoOpen") is False)

    print("\n[현재 일정 시트 — 카드 조작 · 신청 이동]")
    run(c, "schedule-open")
    check("톡 눌러 열기", "sheet-back is-open" in html_of(c))
    run(c, "round-age", **{"data-id": "r-1"})
    check("시트 안 나이 보기 토글", "age-panel" in html_of(c) and "99년생" in html_of(c))
    run(c, "round-age", **{"data-id": "r-1"})
    run(c, "reload")
    check("시트 열린 채 다시 그려도 닫히지 않는다", js(c, "UI.view.gelatoOpen") is True
          and "sheet-back is-open" in html_of(c))
    check("다시 그려도 여는 애니메이션은 반복되지 않음", js(c, "UI.view.gelatoOpening") is False)
    run(c, "wait-open", **{"data-id": "r-1"})
    check("시트 위로 대기 신청 모달", "대기 신청" in modal_html(c) and 'data-field="waitName"' in modal_html(c))
    run(c, "wait-close")
    run(c, "round-open", **{"data-id": "r-1"})
    check("시트 위로 신청 확인 모달", "신청서로 이동할까요?" in modal_html(c))
    run(c, "apply-confirm-cancel")
    check("모달만 닫히고 시트는 유지", "sheet-back is-open" in html_of(c) and "신청서로 이동할까요?" not in html_of(c))
    run(c, "intro-apply", **{"data-id": "r-1"})
    h = html_of(c)
    check("이 일정 신청하기 → 신청 화면", js(c, "UI.view.mode") == "apply" and "신청서 작성" in h, h[:200])
    check("이동하며 시트가 닫힌다", js(c, "UI.view.gelatoOpen") is False)
    run(c, "mode", **{"data-mode": "intro"})
    h = html_of(c)
    check("소개로 돌아오면 시트는 닫혀 있다", "sheet-back is-open" not in h and js(c, "UI.view.gelatoTurned") is True)
    run(c, "schedule-open")
    run(c, "schedule-apply")
    check("시트 하단 '지금 누멜티 신청하기' → 신청 화면", js(c, "UI.view.mode") == "apply"
          and "신청서 작성" in html_of(c))
    run(c, "mode", **{"data-mode": "intro"})

    print("\n[탭 이동]")
    for mode, label in [("apply", "신청"), ("vote", "투표·매칭"), ("intro", "소개")]:
        run(c, "mode", **{"data-mode": mode})
        items = nav_items(c)
        actives = [lab for on, lab in items if on]
        check(f"{label} 탭만 활성", actives == [label], actives)

    print("\n[참가자 나이 보기 — 출생연도별 현황]")
    h = html_of(c)
    check("나이 보기 토글", 'data-act="round-age"' in h and "참가자 나이 보기" in h, h[:200])
    check("기본은 접힌 상태", "age-panel" not in h)
    check("일정 카드 클릭 대상", 'data-act="round-open"' in h and "round-card is-clickable" in h)
    run(c, "round-age", **{"data-id": "r-1"})
    h = html_of(c)
    rows = age_rows(c)
    check("펼치면 2열(여자·남자)", h.count('class="age-col ') == 2 and 'age-col f' in h and 'age-col m' in h, h[:300])
    check("토글 문구가 ∧ 로", "참가자 나이 보기</span><span class=\"age-caret\" aria-hidden=\"true\">∧" in h, h[:400])
    check("출생연도 행 8개", len(rows) == 8, rows)
    check("남자 97년생 1명", ("97년생", "m", "100", "1") in rows, rows)
    check("여자 99년생 1명", ("99년생", "f", "100", "1") in rows, rows)
    check("공개 화면에 이름·연락처 없음", "정하윤" not in h and "010-1000" not in h)
    c.eval("__mock.db.applications.filter(function(a){return a.id==='a-f2';})[0].age=28;")
    run(c, "reload")
    rows = age_rows(c)
    check("같은 출생연도는 합산", ("99년생", "f", "100", "2") in rows, rows)
    check("막대는 인원에 비례", ("97년생", "f", "50", "1") in rows, rows)
    check("여자 합계 4명", '<div class="age-head f"><span>여자</span><span class="age-total">4명</span>' in html_of(c),
          html_of(c)[-400:])
    c.eval("__mock.db.applications.filter(function(a){return a.id==='a-f2';})[0].age=29;")
    print("\n[나이 보기 — SQL 미실행(404) 폴백]")
    c.eval("__mock.setMissingRpc('get_round_age_stats', true);")
    run(c, "reload")
    h = html_of(c)
    check("사이트는 그대로 뜬다", "현재 일정" in h and "1월 10일 서울대입구 4:4" in h, h[:200])
    check("빈 상태 안내", h.count("아직 확정된 참가자가 없어요") == 2, h.count("아직 확정된 참가자가 없어요"))
    check("빈 나이 데이터", js(c, "UI.view.ageStats") == [])
    c.eval("__mock.setMissingRpc('get_round_age_stats', false);")
    run(c, "reload")
    check("복구 후 다시 집계", len(age_rows(c)) == 8)
    run(c, "round-age", **{"data-id": "r-1"})

    print("\n[일정 카드 클릭 → 신청서 이동 확인]")
    run(c, "round-open", **{"data-id": "r-1"})
    h = html_of(c)
    check("확인 모달", "신청서로 이동할까요?" in h and "이동하기" in h and "취소" in h, h[:300])
    check("모달에 일정 표시", "1월 10일(일) 19:00" in h, h[:400])
    run(c, "apply-confirm-cancel")
    check("취소하면 모달 닫힘", "신청서로 이동할까요?" not in html_of(c))
    run(c, "round-age", **{"data-id": "r-1"})
    check("나이 토글은 모달을 열지 않음", "신청서로 이동할까요?" not in html_of(c))
    run(c, "round-open", **{"data-id": "r-1"})
    run(c, "apply-confirm-go", **{"data-id": "r-1"})
    h = html_of(c)
    check("이동하기 → 신청 탭", "신청서 작성" in h, h[:200])
    check("회차가 미리 선택됨", js(c, "UI.view.apply.roundId") == "r-1", js(c, "UI.view.apply.roundId"))
    check("모달 닫힘", "신청서로 이동할까요?" not in h)

    print("\n[신청 — 참가 안내 게이트]")
    run(c, "mode", **{"data-mode": "apply"})
    h = html_of(c)
    check("안내가 먼저", "신청한 모든 분이 자동으로 참가 확정되는 것은 아닙니다." in h, h[:300])
    check("안내 설명", "내부 기준에 따라 참가 여부가 결정될 수 있습니다" in h)
    check("탈락 안내 아코디언", "참가 신청 및 탈락 안내" in h and "참가비를 100% 환불" in h)
    ages_label = c.eval("(function(){var r=Core.util.birthYearRange();return String(r.max).slice(-2)+'년생 ~ '+String(r.min).slice(-2)+'년생';})()")
    check("참가 안내 · 나이", ages_label in h, h[:400])
    c.eval("UI.view.rounds[0].minBirthYear = 1996; UI.view.rounds[0].maxBirthYear = 2003; UI.render();")
    check("참가 안내 · 회차 나이 제한 반영", "1996~2003년생" in html_of(c), html_of(c)[:400])
    c.eval("UI.view.rounds[0].minBirthYear = null; UI.view.rounds[0].maxBirthYear = null; UI.render();")
    check("참가 안내 · 참가비", "35,000원 · 선발 확정 후 안내" in h, h[:600])
    check("참가 안내 · 선발 고지", "선발되지 않은 분에게는 <b>비용이 청구되지 않아요</b>" in h, h[:800])
    check("참가 안내 · 장소", "서울대입구역 부근 (확정 후 개별 안내)" in h)
    check("참가 안내 · 시간", "회차별 약 2시간 진행 (일정 참고)" in h)
    check("수정 불가 경고", "*신청서 제출 후 수정은 불가합니다." in h)
    check("확인 전에는 입력 폼 없음", 'data-field="name"' not in h)
    run(c, "tab", **{"data-tab": "11"})
    h = html_of(c)
    check("1:1 안내는 무료", "무료 (유튜브 촬영 콘텐츠)" in h and "촬영 40~60분" in h, h[:400])
    run(c, "tab", **{"data-tab": "44"})

    print("\n[스텝 폼 — 진행 바 · 홈/이전]")
    run(c, "apply-notice-ack")
    h = html_of(c)
    check("확인했습니다 → 스텝 1", "STEP 1" in h and 'data-field="name"' in h, h[:300])
    check("확인 상태 세션 저장", c.eval("sessionStorage.getItem('numelti_notice_v1')") == "1")
    check("진행 카운터 1/5", '<span class="steps-count"><b>1</b>/5</span>' in h, h[:500])
    check("진행 바 20%", 'class="steps-bar"><i style="width:20%"></i>' in h, h[:600])
    check("← 홈으로 버튼", 'data-act="apply-home"' in h and "← 홈으로" in h)
    check("1단계에서는 이전 비활성", 'data-act="apply-prev" disabled' in h, h[h.find("step-nav"):][:200])
    check("이름·전화번호 입력칸", 'data-field="phone"' in h and "하이픈 없이 숫자만" in h)
    run(c, "apply-home")
    check("홈으로 → 소개 탭", "현재 일정" in html_of(c), html_of(c)[:200])
    run(c, "mode", **{"data-mode": "apply"})
    check("돌아오면 스텝 유지", "STEP 1" in html_of(c))

    print("\n[STEP 1 — 이름 · 휴대폰 번호 확인 → SMS 인증]")
    field(c, "name", "홍길동")
    field(c, "phone", "010-1234-5678")
    check("번호는 숫자만 저장", js(c, "UI.view.apply.phone") == "01012345678", js(c, "UI.view.apply.phone"))
    run(c, "apply-next")
    h = html_of(c)
    check("핸드폰 번호 확인 모달", "핸드폰 번호 확인" in h and "입력하신 번호가 본인 번호가 맞는지 확인해주세요" in h, h[:400])
    check("번호 표시 010-1234-5678", "010-1234-5678" in h, h[:600])
    check("다시 확인 · 맞습니다", "다시 확인" in h and "맞습니다" in h)
    check("아직 스텝 1", js(c, "UI.view.applyStep") == 1)
    run(c, "phone-confirm-close")
    check("다시 확인 → 모달 닫힘", js(c, "UI.view.modal") is None and "핸드폰 번호 확인" not in html_of(c))

    field(c, "phone", "")
    run(c, "apply-next")
    h = html_of(c)
    check("번호 없으면 안내", "휴대폰 번호를 정확히 입력해 주세요" in h and js(c, "UI.view.modal") is None, h[:300])
    field(c, "phone", "01012345678")

    run(c, "phone-confirm-ok")
    check("맞습니다 → 전화번호 인증 모달", "전화번호 인증" in html_of(c) and "인증번호 받기" in html_of(c), html_of(c)[:400])
    check("reCAPTCHA 자리", 'id="recaptcha-container"' in html_of(c))
    run(c, "sms-send")
    h = html_of(c)
    check("발송 후 재전송 59초", "재전송 59초" in h, h[h.find("sms-modal"):][:600])
    check("6자리 입력칸", 'data-field="smsCode"' in h and "6자리 인증번호" in h)
    check("인증 확인 버튼", 'data-act="sms-confirm"' in h and "인증 확인" in h)
    check("mock 으로 문자 발송", js(c, "window.__NUMELTI_MOCK_SMS__.sent.length") == 1,
          js(c, "window.__NUMELTI_MOCK_SMS__.sent"))
    check("E.164 로 변환", js(c, "window.__NUMELTI_MOCK_SMS__.sent[0].phone") == "+821012345678",
          js(c, "window.__NUMELTI_MOCK_SMS__.sent"))

    run(c, "sms-send")
    check("재전송 대기 중에는 막힘", "잠시 후 다시 보낼 수 있어요" in html_of(c), html_of(c)[-400:])
    check("문자는 한 번만", js(c, "window.__NUMELTI_MOCK_SMS__.sent.length") == 1)

    set_sms_code(c, "000000")
    run(c, "sms-confirm")
    check("틀린 인증번호 안내", "인증번호가 맞지 않아요" in html_of(c), html_of(c)[-400:])
    check("아직 미인증", js(c, "UI.view.apply.phoneVerified") is False)
    set_sms_code(c, "123456")
    run(c, "sms-confirm")
    h = html_of(c)
    check("인증 완료 배지", "✓ 전화번호 인증이 완료되었습니다." in h, h[:500])
    check("모달 닫힘", js(c, "UI.view.modal") is None)
    check("인증 상태 저장", js(c, "UI.view.apply.phoneVerified") is True)

    print("\n[STEP 1 — 발송 실패 · 재전송 타이머]")
    run(c, "phone-reset")
    check("번호 변경 → 미인증", js(c, "UI.view.apply.phoneVerified") is False)
    run(c, "apply-next")
    run(c, "phone-confirm-ok")
    c.eval("window.__NUMELTI_MOCK_SMS__.failSend = 'auth/too-many-requests';")
    run(c, "sms-send")
    check("발송 실패 한글 안내", "인증 요청이 너무 많아요" in html_of(c), html_of(c)[-400:])
    check("실패 후에도 재시도 가능", js(c, "UI.view.sms.sent") is False)
    c.eval("window.__NUMELTI_MOCK_SMS__.failSend = null;")
    run(c, "sms-send")
    check("재시도 성공", js(c, "UI.view.sms.sent") is True and "재전송 59초" in html_of(c))
    c.eval("UI.view.sms.left = 0; UI.render();")
    run(c, "sms-send")
    check("타이머가 0이면 다시 받기", js(c, "window.__NUMELTI_MOCK_SMS__.sent.length") == 3,
          js(c, "window.__NUMELTI_MOCK_SMS__.sent.length"))
    set_sms_code(c, "123456")
    run(c, "sms-confirm")
    check("다시 인증 완료", js(c, "UI.view.apply.phoneVerified") is True)

    print("\n[STEP 2 — 성별 · 출생연도 · 인스타 팔로우]")
    run(c, "apply-next")
    h = html_of(c)
    check("스텝 2", "STEP 2" in h and '<span class="steps-count"><b>2</b>/5</span>' in h, h[:400])
    check("진행 바 40%", 'style="width:40%"' in h)
    check("성별 여자·남자", 'data-act="gender" data-val="F"' in h and 'data-act="gender" data-val="M"' in h,
          h[h.find("성별"):][:300])
    check("출생연도 입력", 'data-field="birthYear"' in h and "1986~2007년생만 신청할 수 있어요" in h, h[:800])
    check("인스타 팔로우 카드", "누멜티 인스타그램 팔로우는 필수예요" in h)
    check("인스타 링크 새 탭", 'href="https://www.instagram.com/numelty_official/" target="_blank"' in h,
          h[h.find("인스타그램 열기") - 200:][:300])
    run(c, "apply-next")
    check("성별 없으면 막힘", "성별을 선택해 주세요" in html_of(c), html_of(c)[:300])
    run(c, "gender", **{"data-val": "M"})
    field(c, "birthYear", "1980")
    run(c, "apply-next")
    check("범위 밖 출생연도 막힘", "1986~2007년생만 신청할 수 있어요" in html_of(c), html_of(c)[:300])
    field(c, "birthYear", "1999")
    check("한 글자씩 입력해도 값이 유지됨", js(c, "UI.view.apply.birthYear") == "1999", js(c, "UI.view.apply.birthYear"))
    c.eval("UI.render()")
    h = html_of(c)
    check("출생연도 → 나이 힌트", "한국 나이 28살로 접수돼요" in h, h[:400])
    check("힌트에 범위 안내", "1986~2007년생만" not in h.split("한국 나이")[1][:40], h[:600])
    run(c, "apply-next")
    check("인스타 미완료면 막힘", "인스타그램 팔로우를 완료해 주세요" in html_of(c), html_of(c)[:300])
    run(c, "insta-follow")
    check("팔로우 토글 완료", "✓ 팔로우 완료했습니다" in html_of(c))

    print("\n[STEP 3 — 날짜 선택 · 출생연도 제한]")
    c.eval("""
      __mock.addRound({ id:'r-3', title:'2월 7일 서울대입구 4:4', date:'2027-02-07', time:'15:00',
        end_time:'17:00', join_code:'NM0207', status:'open', min_birth_year:1990, max_birth_year:2000 });
      __mock.addRound({ id:'r-4', title:'3월 1일 20대 초반 4:4', date:'2027-03-01', time:'19:00',
        end_time:'21:00', join_code:'NM0301', status:'open', min_birth_year:2001, max_birth_year:2007 });
    """)
    run(c, "reload")
    run(c, "apply-next")
    h = html_of(c)
    check("스텝 3", "STEP 3" in h and '<span class="steps-count"><b>3</b>/5</span>' in h, h[:300])
    check("일정 문구", "참가 가능한 날짜를 선택해주세요" in h)
    check("회차 카드 3개(4:4)", h.count('class="pick-card') == 3, h.count('class="pick-card'))
    check("출생연도 제한 표시", "참가 가능 출생연도 · <b>1990~2000년생</b>" in h, h[h.find("1990"):][:200])
    check("안 맞는 회차는 선택 불가", "신청하신 출생연도와 맞지 않는 회차예요 (2001~2007년생)" in h,
          h[h.find("맞지 않는"):][:200])
    check("불가 배지 1개", h.count("선택 불가") == 1, h.count("선택 불가"))
    check("나이 보기 카드 유지", 'data-act="round-age"' in h)
    run(c, "round-pick", **{"data-id": "r-4"})
    check("불가 회차 클릭 차단", js(c, "UI.view.modal") is None and js(c, "UI.view.apply.roundId") == "",
          js(c, "UI.view.apply.roundId"))
    run(c, "round-pick", **{"data-id": "r-1"})
    h = html_of(c)
    check("일정 시간 확인 모달", "일정 시간 확인" in h, h[:300])
    check("주의 문구", "주의! 선택하신 시간은" in h and "19:00 ~ 21:00" in h, h[h.find("주의"):][:220])
    check("환불 불가 안내", "참가 시간 착오로 인한 날짜변경 및 환불은 불가합니다." in h)
    run(c, "time-confirm-cancel")
    check("다른 일정 보기 → 닫힘", js(c, "UI.view.modal") is None)
    run(c, "round-pick", **{"data-id": "r-1"})
    run(c, "time-confirm-ok", **{"data-id": "r-1"})
    h = html_of(c)
    check("선택 확정", js(c, "UI.view.apply.roundId") == "r-1" and js(c, "UI.view.apply.timeAck") is True)
    check("선택됨 표시", "✓ 선택됨" in h and "이 일정으로 선택됨" in h, h[:400])
    run(c, "apply-next")
    check("스텝 4 로", js(c, "UI.view.applyStep") == 4)

    print("\n[STEP 4 — 프로필 (키 · MBTI 4×4)]")
    h = html_of(c)
    check("스텝 4", "STEP 4" in h and '<span class="steps-count"><b>4</b>/5</span>' in h)
    check("키 입력", 'data-field="height"' in h and "130 ~ 220cm" in h)
    mbti_btns = re.findall(r'data-act="mbti" data-val="([A-Z]{4})"', h)
    check("MBTI 16개", len(mbti_btns) == 16, mbti_btns)
    check("MBTI 4×4 배치", 'class="mbti-grid"' in h and mbti_btns[:4] == ["ISTJ", "ISFJ", "INFJ", "INTJ"], mbti_btns[:4])
    check("지역·직업·지인회피·알레르기·유입경로",
          'data-field="region"' in h and 'data-field="job"' in h and 'data-field="avoidNote"' in h
          and 'data-field="allergies"' in h and 'data-field="channel"' in h)
    field(c, "height", "129")
    run(c, "apply-next")
    check("키 범위 검증", "키는 130~220cm 사이로 입력해 주세요" in html_of(c), html_of(c)[:300])
    field(c, "height", "175")
    run(c, "apply-next")
    check("MBTI 필수", "MBTI를 선택해 주세요" in html_of(c), html_of(c)[:300])
    run(c, "mbti", **{"data-val": "ENFP"})
    field(c, "region", "관악구 봉천동")
    field(c, "job", "디자이너")
    field(c, "allergies", "없음")
    run(c, "apply-next")
    check("스텝 5 로", js(c, "UI.view.applyStep") == 5)

    print("\n[STEP 5 — 본인 사진 3장 업로드]")
    h = html_of(c)
    check("스텝 5", "STEP 5" in h and '<span class="steps-count"><b>5</b>/5</span>' in h)
    check("사진 슬롯 3개", h.count('class="photo-slot') == 3, h.count('class="photo-slot'))
    check("얼굴 나온 전신 사진", "얼굴 나온 전신 사진" in h)
    check("얼굴 전면 셀카", "얼굴 전면 셀카" in h)
    check("본인 표현 사진", "본인 표현 사진" in h)
    check("file input 3개", h.count('type="file"') == 3)
    pick_photo(c, "full", "AAAA")
    h = html_of(c)
    url_full = js(c, "UI.view.photo.full.url")
    check("Storage 로 업로드", url_full.startswith(
        "https://yihssqunojdvnufhsolw.supabase.co/storage/v1/object/public/applicant-photos/applications/"),
        url_full)
    check("업로드 기록", js(c, "window.__MOCK_STORAGE__") if False else js(c, "__mock.storage.length") == 1,
          js(c, "__mock.storage"))
    check("미리보기 썸네일", 'class="photo-slot done"' in h and "1/3장 올림" in h, h[h.find("photo-grid"):][:400])
    check("지우기 버튼", 'data-act="photo-clear" data-slot="full"' in h)
    pick_photo(c, "face")
    check("2장째 업로드", js(c, "__mock.storage.length") == 2, js(c, "__mock.storage.length"))

    print("\n[사진 — 버킷 없음(DataURL 폴백)]")
    c.eval("__mock.setMissingBucket(true);")
    pick_photo(c, "express")
    h = html_of(c)
    check("폴백 URL 은 DataURL", js(c, "UI.view.photo.express.url").startswith("data:image/jpeg;base64,"),
          js(c, "UI.view.photo.express.url")[:60])
    check("폴백 표시", js(c, "UI.view.photo.express.fallback") is True and "저장소 미설정" in h, h[:400])
    check("버킷 없으면 저장 안 됨", js(c, "__mock.storage.length") == 2)
    c.eval("__mock.setMissingBucket(false);")
    pick_photo(c, "express")
    check("버킷 복구 후 업로드", js(c, "__mock.storage.length") == 3 and
          js(c, "UI.view.photo.express.fallback") is False, js(c, "UI.view.photo.express"))

    print("\n[STEP 5 — 한 줄 이상형 · 신청 이유 · 동의]")
    check("이상형 안내", "한 줄 이상형" in h and "5자 이상 25자 이하" in h)
    field(c, "ideal", "좋은사람")
    c.eval("UI.render()")
    h = html_of(c)
    check("글자수 카운터", "<span data-ideal-count>4</span>/25" in h, h[h.find("data-ideal-count") - 60:][:160])
    run(c, "apply-next")
    check("5자 미만 막힘", "한 줄 이상형을 5자 이상 적어 주세요" in html_of(c), html_of(c)[:300])
    field(c, "ideal", "가" * 26)
    run(c, "apply-next")
    check("25자 초과 막힘", "한 줄 이상형은 25자까지" in html_of(c), html_of(c)[:300])
    field(c, "ideal", "대화가 잘 통하는 사람")
    field(c, "whyApply", "술 없이 편하게 이야기할 수 있어서 좋았어요.")
    c.eval("UI.render()")
    h = html_of(c)
    check("카운터 갱신", "<span data-ideal-count>12</span>/25" in h, h[h.find("data-ideal-count") - 60:][:160])
    run(c, "apply-next")
    check("개인정보 동의 필요", "개인정보 수집·이용 동의가 필요합니다" in html_of(c), html_of(c)[:300])
    field(c, "privacy", "", kind="checkbox", checked=True)
    run(c, "apply-next")
    check("환불 동의 필요", "환불 규정 동의가 필요합니다" in html_of(c), html_of(c)[:300])
    field(c, "refund", "", kind="checkbox", checked=True)
    run(c, "apply-next")
    h = html_of(c)
    check("완료 카드", "신청이 접수됐어요" in h, h[:300])
    check("전화 인증 표시", "✓ 인증 완료" in h, h[:600])
    check("키·이상형 표시", "175cm" in h and "대화가 잘 통하는 사람" in h, h[:800])
    check("사진 3장 접수", "3장 접수" in h)
    check("신청 완료 화면에 계좌·입금 요청 없음", "국민은행" not in h and "250537" not in h and "입금자명" not in h, h[:600])
    check("예시 계좌 문구 없음", "예시 계좌" not in h and "토스뱅크" not in h)
    check("선발 확정 후 안내 문구", "참가비는 선발 확정 후에 안내드려요" in h, h[:800])
    check("선발되지 않으면 비용 없음", "선발되지 않은 분에게는 비용이 청구되지 않아요" in h, h[:900])
    check("환불 규정", "참가비 100% 환불" in h)
    check("입장 안내", "이름 + 휴대폰 뒷 4자리" in h)

    row = js(c, "__mock.db.applications.slice(-1)[0]")
    check("DB 저장 — 이름·성별·MBTI", row["name"] == "홍길동" and row["gender"] == "M" and row["mbti"] == "ENFP", row)
    check("DB 저장 — 숫자만 번호", row["phone"] == "01012345678", row.get("phone"))
    expect_age = js(c, "Core.util.ageFromBirthYear(1999)")
    check("DB 저장 — 출생연도→나이", row["age"] == expect_age, (row.get("age"), expect_age))
    check("DB 저장 — 키", row["height"] == 175, row.get("height"))
    check("DB 저장 — 신청 이유", row["why_apply"].startswith("술 없이"), row.get("why_apply"))
    check("DB 저장 — 사진 3장 URL", len(row["photo_urls"]) == 3 and
          row["photo_urls"][0].startswith("https://"), row.get("photo_urls"))
    check("DB 저장 — 전화 인증", row["phone_verified"] is True, row.get("phone_verified"))
    check("기존 회차 신청 수", js(c, "__mock.db.applications.filter(function(a){return a.round_id==='r-1';}).length") == 10,
          js(c, "__mock.db.applications.filter(function(a){return a.round_id==='r-1';}).length"))

    print("\n[예전 스키마(step-upgrade.sql 미실행) 폴백]")
    c.eval("__mock.setMissingColumns(true);")
    apply_state(c, name="김새칸", phone="01077778888", phoneVerified=True, gender="F", birthYear="1997",
                instaFollow=True, roundId="r-1", height="165", mbti="ISFJ", region="동작구", job="간호사",
                ideal="웃음이 예쁜 사람", whyApply="친구 추천", privacy=True, refund=True)
    c.eval("UI.view.applyStep = 5; Object.keys(UI.view.photo).forEach(function(k){ UI.view.photo[k] = {url:'data:image/jpeg;base64,AAAA', thumb:'data:image/jpeg;base64,AAAA', uploading:false, error:'', fallback:true}; }); UI.render();")
    run(c, "apply-next")
    h = html_of(c)
    check("새 칸 없이도 접수", "신청이 접수됐어요" in h, h[:300])
    slim = js(c, "__mock.db.applications.slice(-1)[0]")
    check("예전 스키마 행 저장", slim["name"] == "김새칸" and "height" not in slim, slim)
    c.eval("__mock.setMissingColumns(false);")

    print("\n[중복 신청 · 1:1 흐름]")
    run(c, "apply-again")
    check("추가 신청 → 스텝 1", "STEP 1" in html_of(c) and js(c, "UI.view.applyStep") == 1)
    apply_state(c, name="홍길동", phone="01012345678", phoneVerified=True, gender="M", birthYear="1999",
                instaFollow=True, roundId="r-1", height="175", mbti="ENFP", ideal="대화가 잘 통하는 사람",
                privacy=True, refund=True)
    c.eval("Object.keys(UI.view.photo).forEach(function(k){ UI.view.photo[k] = {url:'https://x/y.jpg', thumb:'https://x/y.jpg', uploading:false, error:'', fallback:false}; }); UI.view.applyStep = 5; UI.render();")
    before = js(c, "__mock.db.applications.length")
    run(c, "apply-next")
    check("같은 번호 재신청 차단", "이미 같은 회차에 신청된 번호" in html_of(c), html_of(c)[:300])
    check("중복은 저장 안 됨", js(c, "__mock.db.applications.length") == before)

    run(c, "apply-again")
    run(c, "tab", **{"data-tab": "11"})
    apply_state(c, name="촬영희망", phone="01033334444", phoneVerified=True, gender="F", birthYear="1998",
                instaFollow=True, roundId="r-2", height="162", mbti="INFJ", ideal="조용한 대화 좋아해요",
                whyApply="유튜브를 보고", privacy=True, media=False)
    c.eval("Object.keys(UI.view.photo).forEach(function(k){ UI.view.photo[k] = {url:'https://x/c.jpg', thumb:'https://x/c.jpg', uploading:false, error:'', fallback:false}; }); UI.view.applyStep = 5; UI.render();")
    h = html_of(c)
    check("1:1 은 환불 동의 없음", "참가비 및 환불 규정에 동의합니다" not in h, h[:400])
    check("1:1 초상권 동의 있음", "초상권 · 2차 편집" in h)
    run(c, "apply-next")
    check("1:1 초상권 동의 필요", "1:1 촬영은 초상권·2차 편집 동의가 필요합니다" in html_of(c), html_of(c)[:300])
    field(c, "media", "", kind="checkbox", checked=True)
    run(c, "apply-next")
    h = html_of(c)
    check("1:1 완료 카드", "신청이 접수됐어요" in h and "촬영 콘텐츠는 참가비가 없어요" in h, h[:400])
    eleven = js(c, "__mock.db.applications.slice(-1)[0]")
    check("1:1 행 저장", eleven["type"] == "11" and eleven["round_id"] == "r-2", eleven.get("type"))

    print("\n[입장 — 시작 30분 전이면 신청 확인 카드]")
    c.eval("__mock.setNow(new Date(2027,0,5,12,0).getTime());")
    run(c, "mode", **{"data-mode": "vote"})
    c.eval("UI.view.entryRoundId='r-1'; UI.view.entryName='이준호'; UI.view.entryPhone='0002';")
    run(c, "entry-common")
    h = html_of(c)
    check("신청 확인 내역", "신청 확인 내역" in h, h[:250])
    check("본 행사 화면 아님", "오늘의 진행" not in h)
    check("입금 완료 표시", "입금 확인 완료" in h and "참가 확정" in h, h[:500])
    check("입금 완료면 계좌 안내 없음", "국민은행" not in h)
    check("오픈 시각 18:30", "18:30부터" in h, h[h.find("30분 전"):][:120])
    check("배정 번호", "남자 2번" in h)

    print("\n[본 행사 입장 · 투표]")
    c.eval("__mock.db.rounds[0].status='voting';")
    run(c, "entry-check")
    h = html_of(c)
    check("본 행사 화면", "안녕하세요, 남자 2번!" in h, h[:250])
    check("타임라인", "1라운드" in h and "마무리 선택" in h)
    check("메모장 4칸", h.count('data-act="entry-memo"') == 4)
    check("투표 선택지 4개", h.count('data-act="entry-vote"') == 4)
    run(c, "entry-vote", **{"data-num": "1"})
    run(c, "entry-vote-submit")
    vote_row = js(c, "__mock.db.votes.filter(function(v){return v.voter_id==='a-m2';})")
    check("투표가 DB 에 저장", vote_row[0]["target_number"] == 1, vote_row)
    check("제출 안내 토스트", "여자 1번으로 제출했어요" in html_of(c), html_of(c)[-200:])

    print("\n[결과 — 한쪽만 선택]")
    c.eval("__mock.db.rounds[0].status='revealed';")
    run(c, "entry-check")
    h = html_of(c)
    check("매칭 실패 문구", "아쉽게도 매칭에 실패했습니다" in h, h[:300])
    check("선택해 준 상대 표시", "여자 3번" in h and "당신을 선택했습니다" in h)
    check("대화하기 버튼", "여자 3번님과 대화해 보기" in h)

    print("\n[2차 연결 — 요청 → 수락]")
    run(c, "entry-interest", **{"data-id": "a-f3"})
    h = html_of(c)
    check("요청 보냄", "대화 요청을 보냈어요" in h and "상대 수락을 기다리는 중" in h, h[:400])
    check("연락처는 아직 비공개", "010-1000-0013" not in h)
    check("DB interests 저장", js(c, "__mock.db.interests.length") == 1)

    run(c, "entry-logout")
    c.eval("UI.view.entryRoundId='r-1'; UI.view.entryName='오세린'; UI.view.entryPhone='0013';")
    run(c, "entry-common")
    h = html_of(c)
    check("받은 요청 알림", "남자 2번님이 대화를 요청했습니다" in h, h[:400])
    check("수락/거절 버튼", "수락하고 연락처 보기" in h and "정중히 거절" in h)
    check("수락 전 번호 비공개", "010-1000-0002" not in h)
    iid = js(c, "__mock.db.interests[0].id")
    run(c, "entry-accept", **{"data-id": iid})
    h = html_of(c)
    check("수락 후 상대 번호 공개", "010-1000-0002" in h, h[:400])

    run(c, "entry-logout")
    c.eval("UI.view.entryRoundId='r-1'; UI.view.entryName='이준호'; UI.view.entryPhone='0002';")
    run(c, "entry-common")
    h = html_of(c)
    check("요청자 화면에도 번호 공개", "010-1000-0013" in h, h[:400])
    check("수락 확인 문구", "수락이 확인돼 서로 연락처가 열렸어요" in h)

    print("\n[명단 · 잠금 차단]")
    run(c, "entry-logout")
    c.eval("UI.view.entryRoundId='r-1'; UI.view.entryName='대기자'; UI.view.entryPhone='0099';")
    run(c, "entry-common")
    check("미확정자는 본 행사 차단", "확정 명단" in html_of(c), html_of(c)[:250])
    c.eval("__mock.db.rounds[0].entry_lock='locked'; UI.view.entryName='이준호'; UI.view.entryPhone='0002';")
    run(c, "entry-common")
    check("일시 잠금 차단", "잠금" in html_of(c), html_of(c)[:250])
    c.eval("__mock.db.rounds[0].entry_lock='open';")

    print("\n[이름·번호가 틀리면 다시 입력]")
    run(c, "entry-logout")
    c.eval("__mock.db.rounds[0].status='voting'; UI.view.entryRoundId='r-1'; UI.view.entryName='없는사람'; UI.view.entryPhone='0002';")
    run(c, "entry-common")
    h = html_of(c)
    check("입장 폼으로 되돌아옴", 'data-field="entryName"' in h and 'data-field="entryPhone"' in h, h[:250])
    check("안내 문구", "입력하신 이름과 번호가 명단에 없어요" in h, h[:300])
    c.eval("UI.view.entryName='이준호'; UI.view.entryPhone='9999';")
    run(c, "entry-common")
    check("번호만 틀려도 폼 유지", 'data-field="entryPhone"' in html_of(c), html_of(c)[:250])

    print("\n[공통 QR 링크 입장]")
    c.eval("UI.view.entry=null; UI.view.joinCode='NM0110'; UI.go('vote');")
    h = html_of(c)
    check("공통 코드로 회차 자동 선택", "1월 10일 서울대입구 4:4" in h and "휴대폰 뒷 4자리" in h)
    c.eval("UI.view.joinCode='ZZZZZZ'; UI.go('vote');")
    check("잘못된 코드 안내", "공통 입장 코드가 맞지 않아요" in html_of(c))

    print("\n[운영자 — 이메일 로그인]")
    c.eval("UI.view.joinCode=''; sessionStorage.clear(); location.search='?mode=admin'; location.hash=''; UI._internal.parseRoute(); UI.render();")
    h = html_of(c)
    check("로그인 화면", "운영자 로그인" in h and 'data-field="adminEmail"' in h and 'type="password"' in h)
    check("로그인 전 개인정보 없음", "이준호" not in h)
    check("고정 비밀번호 안내 없음", "numelti2026" not in h)
    check("재설정 메일 버튼", "비밀번호 재설정 메일 받기" in h)
    c.eval("UI.view.adminEmail='owner@numelti.com'; UI.view.adminPw='wrong';")
    run(c, "admin-login")
    check("틀린 비밀번호 거부", "이메일 또는 비밀번호가 맞지 않아요" in html_of(c), html_of(c)[:200])
    c.eval("UI.view.adminEmail='owner@numelti.com'; UI.view.adminPw='numelti-pw-1234';")
    run(c, "admin-login")
    h = html_of(c)
    check("로그인 성공 → 대시보드", "운영자 모드" in h and "입장 제어" in h, h[:300])
    check("신청자 수 표시", "신청자 11" in h, h[:400])
    check("access_token 세션 저장", "access_token" in c.eval("sessionStorage.getItem('numelti_admin_v1') || ''"))
    tabs = nav_items(c)
    check("로그인 후 운영자 탭", [t[1] for t in tabs][-1] == "운영자", tabs)

    print("\n[운영자 — 신청자 관리 (사진 · 키 · 이상형 · 인증)]")
    run(c, "admin-tab", **{"data-tab": "apps"})
    h = html_of(c)
    check("신청자 개인정보", "이준호" in h and "010-1000-0002" in h)
    check("MBTI 표시", "ENFJ" in h)
    check("신청자 목록에 출생연도", js(c, "Core.util.birthYearLabel(30)") + " (30세)" in h, h[:400])
    check("입금 체크박스", 'data-act="admin-paid"' in h)
    check("전화 인증 표시", "✓ 인증" in h and "미인증" in h, h[:600])
    check("사진 썸네일", 'class="thumb"' in h and 'data-act="admin-photo"' in h, h[:600])
    check("키 · 이상형 · 이유", "175cm" in h and "이상형: 대화가 잘 통하는 사람" in h and "이유: 술 없이" in h,
          h[h.find("175cm") - 100:][:400])
    app_new = js(c, "__mock.db.applications.filter(function(a){return a.name==='홍길동';})[0].id")
    run(c, "admin-photo", **{"data-id": app_new, "data-i": "0"})
    h = html_of(c)
    check("사진 크게 보기", "photo-viewer" in h and "얼굴 나온 전신 사진" in h, h[:400])
    check("사진 3장 전환 버튼", h.count('data-act="photo-view-at"') == 3, h.count('data-act="photo-view-at"'))
    run(c, "photo-view-at", **{"data-i": "2"})
    check("3번째 사진으로 전환", js(c, "UI.view.photoView.i") == 2)
    run(c, "photo-view-close")
    check("사진 모달 닫힘", js(c, "UI.view.photoView") is None)

    c.eval("__mock.db.applications.filter(function(a){return a.id==='a-wait';})[0].avoid_note='정하윤 이름 겹침';")
    run(c, "admin-refresh")
    check("회피 충돌 배너", "회피 충돌" in html_of(c) and "대기자 ↔ 정하윤" in html_of(c), html_of(c)[:500])
    c.eval("__mock.db.applications.filter(function(a){return a.id==='a-wait';})[0].avoid_note='';")
    run(c, "admin-refresh")
    c.eval("(function(){var el=__stub('t'); el.setAttribute('data-id','a-wait'); el.checked=true; UI.run('admin-paid', el);})()")
    drain(c)
    check("입금 체크가 DB 반영", js(c, "__mock.db.applications.filter(function(a){return a.id==='a-wait';})")[0]["paid"] is True)
    run(c, "admin-assign", **{"data-id": "a-wait", "value": "3"})
    check("이미 찬 자리 거부 안내", "이미 남자 3번 자리에" in html_of(c), html_of(c)[-260:])
    run(c, "admin-unassign", **{"data-id": "a-m3"})
    check("배정 해제", js(c, "__mock.db.applications.filter(function(a){return a.id==='a-m3';})")[0]["number"] is None)
    run(c, "admin-assign-slot", **{"data-id": "x", "data-gender": "M", "data-num": "3", "value": "a-wait"})
    check("빈 자리 배정", js(c, "__mock.db.applications.filter(function(a){return a.id==='a-wait';})")[0]["number"] == 3)
    check("배정 시 확정", js(c, "__mock.db.applications.filter(function(a){return a.id==='a-wait';})")[0]["confirmed"] is True)

    print("\n[운영자 — 입장 제어 · 매칭 집계]")
    run(c, "admin-tab", **{"data-tab": "rounds"})
    run(c, "admin-strict", **{"data-id": "x", "checked": "false"})
    check("확정 명단 차단 해제가 DB 반영", js(c, "__mock.db.rounds[0].strict_roster") is False)
    c.eval("(function(){var el=__stub('t'); el.checked=true; UI.run('admin-strict', el);})()")
    drain(c)
    run(c, "admin-status", **{"data-status": "revealed"})
    check("회차 상태 변경이 DB 반영", js(c, "__mock.db.rounds[0].status") == "revealed")
    run(c, "admin-tab", **{"data-tab": "match"})
    h = html_of(c)
    check("매칭 집계 표", "쌍방 매칭" in h and "한쪽만" in h)
    check("2차 연결 표", "2차 연결" in h and "수락 완료" in h, h[:200])
    check("남2 & 여3 쌍방 매칭 표기", "쌍방 매칭 2쌍" in h, h[h.find("match-summary"):][:200])
    check("운영자 참가자 메모 카드", "참가자 상대방 메모" in h, h[h.find("참가자 상대방 메모"):][:300])

    print("\n[운영자 — QR · CSV · 회차 생성/수정]")
    run(c, "admin-tab", **{"data-tab": "place"})
    h = html_of(c)
    check("공통 입장 코드", "NM0110" in h)
    check("입장 링크는 배포 주소 기반", "https://numelti-dating.vercel.app/?join=NM0110" in h, h[h.find("mini-link"):][:160])
    run(c, "admin-qr", **{"data-id": "r-1"})
    check("QR 크게보기", "공통 입장 QR" in html_of(c))
    run(c, "admin-qr-close", **{"data-next": "1"})
    run(c, "admin-tab", **{"data-tab": "rounds"})
    h = html_of(c)
    check("회차에 출생연도 제한 표시", "참가 가능 출생연도" in h and "제한 없음 (전체)" in h, h[:600])
    run(c, "admin-round", **{"data-id": "r-3"})
    check("제한 있는 회차 표시", "1990~2000년생" in html_of(c), html_of(c)[:600])
    run(c, "admin-round", **{"data-id": "r-1"})
    run(c, "admin-newround")
    h = html_of(c)
    check("새 회차 폼에 제한 입력", 'data-field="minBirthYear"' in h and 'data-field="maxBirthYear"' in h, h[:400])
    c.eval("UI._internal.onChange({target:{getAttribute:function(k){return k==='data-field'?'time':null;},value:'14:00',type:'time'}});")
    check("시작 시간 14:00 → 종료 16:00 자동 설정", js(c, "UI.view.roundForm.endTime") == "16:00", js(c, "UI.view.roundForm.endTime"))
    c.eval("UI._internal.onChange({target:{getAttribute:function(k){return k==='data-field'?'time':null;},value:'23:00',type:'time'}});")
    check("시작 시간 23:00 → 종료 01:00 자동 설정", js(c, "UI.view.roundForm.endTime") == "01:00", js(c, "UI.view.roundForm.endTime"))
    c.eval("UI.view.roundForm = {title:'2월 14일 서울대입구 4:4', type:'44', date:'2027-02-14', time:'19:00', endTime:'21:00', place:'모임공간', fee:35000, minBirthYear:'1995', maxBirthYear:'2002'}; UI.render();")
    run(c, "admin-createround")
    created = js(c, "__mock.db.rounds.slice(-1)[0]")
    check("회차 생성이 DB 반영", js(c, "__mock.db.rounds.length") == 5, js(c, "__mock.db.rounds.length"))
    check("생성된 회차 값", created["title"] == "2월 14일 서울대입구 4:4" and created["join_code"], created)
    check("생성된 출생연도 제한", created["min_birth_year"] == 1995 and created["max_birth_year"] == 2002, created)

    run(c, "admin-round", **{"data-id": "r-1"})
    run(c, "admin-editround", **{"data-id": "r-1"})
    h = html_of(c)
    check("수정 폼에 기존 값", 'value="1월 10일 서울대입구 4:4"' in h, h[:600])
    c.eval("UI.view.roundForm.maxBirthYear = '2001'; UI.render();")
    run(c, "admin-saveround")
    r1 = js(c, "__mock.db.rounds.filter(function(r){return r.id==='r-1';})[0]")
    check("회차 수정이 DB 반영", r1["max_birth_year"] == 2001, r1)
    run(c, "admin-csv", **{"data-id": "r-1"})
    check("CSV 복사 토스트", "CSV" in html_of(c), html_of(c)[-200:])

    print("\n[로그아웃 · 새로고침 · 오프라인]")
    run(c, "admin-logout")
    h = html_of(c)
    check("로그아웃 후 소개", "현재 일정" in h)
    check("로그아웃 후 운영자 탭 없음", [t[1] for t in nav_items(c)] == ["소개", "신청", "투표·매칭"], nav_items(c))
    check("세션 비움", c.eval("sessionStorage.getItem('numelti_admin_v1')") is None)

    c.eval("__mock.setFailMode('offline');")
    run(c, "reload")
    check("네트워크 실패 안내", "인터넷 연결" in html_of(c), html_of(c)[:250])
    c.eval("__mock.setFailMode(null);")
    run(c, "reload")
    check("복구 후 다시 렌더", "현재 일정" in html_of(c))

    print("\n[대기 신청 — 정원이 찬 다가오는 회차에만 나온다]")
    c.eval("__mock.resetClock(); __mock.setNow(new Date(2026,11,14,10,0).getTime());"
           " __mock.db.rounds[0].status='open'; __mock.db.rounds[0].max_birth_year=null;")
    run(c, "reload")
    card1, card3 = card_html(c, "r-1"), card_html(c, "r-3")
    conf = js(c, "(function(){var s=UI._internal.seatsFor(UI.view.rounds.filter(function(r){return r.id==='r-1';})[0]);"
                " return {M:s.M||0,F:s.F||0,t:(s.M||0)+(s.F||0)};})()")
    check("정원 찬 회차는 정원 마감", "정원 마감" in card1, card1[-400:])
    check("대기 신청하기 버튼", 'data-act="wait-open" data-id="r-1"' in card1 and ">대기 신청하기</button>" in card1, card1[-400:])
    check("정원 찬 회차엔 일반 신청 버튼 없음", "이 일정 신청하기" not in card1)
    check("정원/확정 숫자 표시", "정원 <b>8</b>" in card1 and ("확정 <b>%d</b>" % conf["t"]) in card1, card1[-500:])
    check("자리 남은 회차엔 일반 신청 버튼", "이 일정 신청하기" in card3 and "대기 신청하기" not in card3, card3[-400:])
    check("자리 남은 회차는 잔여 일정", "잔여 일정" in card3)
    check("자리 남은 회차엔 대기 표시 없음", "대기 " not in card3, card3[-300:])

    c.eval("__mock.addWait({round_id:'r-1', name:'김대기', phone:'010-2222-0001'});"
           " __mock.addWait({round_id:'r-1', name:'이대기', phone:'010-2222-0002'});"
           " __mock.addWait({round_id:'r-1', name:'박대기', phone:'010-2222-0003'});")
    run(c, "reload")
    h = html_of(c)
    check("대기 3명 표시", "대기 3명" in card_html(c, "r-1"), card_html(c, "r-1")[-400:])
    check("대기자 이름·연락처는 공개 화면에 없음", "김대기" not in h and "010-2222" not in h, h[:300])
    c.eval("globalThis.__WL_STATUS = null; (async function(){ var r = await fetch('https://yihssqunojdvnufhsolw.supabase.co"
           "/rest/v1/waitlist?select=*', { method:'GET', headers:{ apikey:'sb_publishable_YDDsAWvWW3aARGqqwX9Hew_7LuEDzUo',"
           " Authorization:'Bearer sb_publishable_YDDsAWvWW3aARGqqwX9Hew_7LuEDzUo' } }); globalThis.__WL_STATUS = r.status; })();")
    drain(c)
    check("비로그인 대기 명단 조회는 막힌다(401)", c.eval("globalThis.__WL_STATUS") == 401,
          c.eval("globalThis.__WL_STATUS"))

    print("\n[대기 신청 — 이름·연락처만, 결제·입금 안내 없음]")
    run(c, "wait-open", **{"data-id": "r-1"})
    m = modal_html(c)
    check("대기 신청 모달", "대기 신청" in m and 'data-field="waitName"' in m and 'data-field="waitPhone"' in m, m[:300])
    check("모달에 그 회차 정보", "1월 10일(일)" in m and "19:00" in m)
    check("지금 대기 인원 안내", "지금 대기 3명" in m, m[:400])
    check("계좌·금액·입금 안내 없음", "국민은행" not in m and "250537" not in m and "30,000원" not in m and "35,000원" not in m and "입금" not in m, m[:400])
    check("5단계 항목 없음(문자 인증·사진·출생연도)",
          'data-field="smsCode"' not in m and 'type="file"' not in m and 'data-field="birthYear"' not in m)
    check("지금은 결제 없음 안내", "지금은 결제할 것이 없어요" in m)
    run(c, "wait-submit")
    check("이름 없으면 막힘", "이름을 두 글자 이상" in html_of(c))
    field(c, "waitName", "김대기")
    field(c, "waitPhone", "010-1234")
    run(c, "wait-submit")
    check("번호 형식 검증", "휴대폰 번호를 정확히" in html_of(c), modal_html(c)[:300])
    field(c, "waitPhone", "010-9999-8888")
    before = js(c, "__mock.db.waitlist.length")
    run(c, "wait-submit")
    after = js(c, "__mock.db.waitlist.length")
    row = js(c, "__mock.db.waitlist.filter(function(w){return w.phone==='01099998888';})[0] || null")
    check("대기 신청이 표에 저장", after == before + 1 and row is not None, (before, after, row))
    check("저장 항목은 이름·연락처·회차", row and row["name"] == "김대기" and row["round_id"] == "r-1"
          and row["status"] == "waiting", row)
    check("결제·입금 정보 없음", row and "paid" not in row and "amount" not in row, row)
    h = html_of(c)
    check("완료 안내", "대기 명단에 올렸어요" in h, h[:300])
    check("완료 화면에도 계좌·금액 없음",
          "국민은행" not in modal_html(c) and "30,000원" not in modal_html(c) and "35,000원" not in modal_html(c), modal_html(c)[:400])
    check("대기 4명으로 갱신", "대기 4명" in card_html(c, "r-1"), card_html(c, "r-1")[-300:])
    run(c, "wait-close")
    check("모달 닫힘", "대기 신청 완료" not in html_of(c))

    run(c, "wait-open", **{"data-id": "r-1"})
    field(c, "waitName", "김대기")
    field(c, "waitPhone", "01099998888")
    n_dup = js(c, "__mock.db.waitlist.length")
    run(c, "wait-submit")
    check("같은 번호 중복 대기 차단", "이미 이 회차에 대기 신청된 번호예요" in html_of(c), modal_html(c)[:300])
    check("중복은 저장 안 됨", js(c, "__mock.db.waitlist.length") == n_dup)
    run(c, "wait-close")

    print("\n[대기 신청 — 조건 밖에서는 열리지 않는다]")
    run(c, "wait-open", **{"data-id": "r-3"})
    check("자리 남은 회차는 대기 모달 안 열림",
          js(c, "UI.view.wait") is None and "대기 신청을 받지 않아요" in html_of(c), html_of(c)[-200:])
    c.eval("__mock.db.rounds[0].status='voting';")
    run(c, "reload")
    card1 = card_html(c, "r-1")
    check("진행중 회차엔 대기 버튼 없음", "대기 신청하기" not in card1 and "이 일정 신청하기" in card1, card1[-300:])
    run(c, "wait-open", **{"data-id": "r-1"})
    check("진행중 회차는 대기 모달도 차단", js(c, "UI.view.wait") is None)
    c.eval("__mock.db.rounds[0].status='open'; __mock.db.rounds[0].date='2026-01-05';")
    run(c, "reload")
    check("종료된 회차는 현재 일정에서 빠진다", card_html(c, "r-1") == "" and "1월 10일 서울대입구 4:4" not in html_of(c),
          card_html(c, "r-1")[:200])
    c.eval("(function(){var d=new Date(); var m=('0'+(d.getMonth()+1)).slice(-2); var day=('0'+d.getDate()).slice(-2);"
           " __mock.db.rounds[0].date=d.getFullYear()+'-'+m+'-'+day; __mock.db.rounds[0].time='00:00';"
           " __mock.db.rounds[0].end_time='23:59';})()")
    run(c, "reload")
    check("오늘 시작했지만 아직 안 끝난 회차는 남는다", "1월 10일 서울대입구 4:4" in card_html(c, "r-1"),
          card_html(c, "r-1")[:200])
    check("시작이 지난 회차엔 대기 버튼 없음", "대기 신청하기" not in card_html(c, "r-1"), card_html(c, "r-1")[-300:])
    c.eval("__mock.db.rounds[0].time='19:00'; __mock.db.rounds[0].end_time='21:00';")
    c.eval("__mock.db.rounds[0].date='2027-01-10';")
    run(c, "reload")
    check("다시 다가오는 회차 → 대기 버튼", "대기 신청하기" in card_html(c, "r-1"))
    c.eval("__mock.addApp({id:'a-11x', round_id:'r-2', type:'11', name:'촬영확정', gender:'F', age:29,"
           " confirmed:true, paid:true});")
    run(c, "reload")
    c.eval("UI.view.applyNoticeAck = true; UI.view.tab = '11'; UI.view.applyStep = 3; UI.view.apply.roundId = '';"
           " UI.view.apply.birthYear = '1997'; UI.go('apply'); UI.render();")
    h = html_of(c)
    check("1:1 은 정원이 차도 대기 버튼 없음", "1:1 촬영" in h and "대기 신청하기" not in h, h[:300])
    c.eval("UI.view.tab = '44'; UI.view.applyStep = 1;")

    print("\n[운영자 — 대기자 명단은 로그인한 운영자만]")
    c.eval("sessionStorage.clear(); location.search='?mode=admin'; location.hash='';"
           " UI.view.adminEmail='owner@numelti.com'; UI.view.adminPw='numelti-pw-1234';")
    run(c, "admin-login")
    run(c, "admin-round", **{"data-id": "r-1"})
    run(c, "admin-tab", **{"data-tab": "wait"})
    h = html_of(c)
    check("대기자 탭", 'data-tab="wait"' in h and "대기자" in h, h[:400])
    check("대기자 이름·연락처", "김대기" in h and "010-9999-8888" in h, h[:800])
    check("신청 시각 표시", re.search(r"\d{2}-\d{2} \d{2}:\d{2}", h) is not None, h[:800])
    check("정원/확정/대기 숫자", "정원 <b>8</b>" in h and '<span class="wait">대기 4명</span>' in h, h[:900])
    check("확정으로 올리기 버튼", 'data-act="admin-wait-promote"' in h)
    check("자동 발송하지 않음 안내", "자동 발송은 하지 않아요" in h)
    wid = js(c, "__mock.db.waitlist.filter(function(w){return w.name==='김대기' && w.round_id==='r-1';})[0].id")
    run(c, "admin-wait-promote", **{"data-id": wid})
    prow = js(c, "__mock.db.waitlist.filter(function(w){return w.id===" + json.dumps(wid) + ";})[0]")
    check("확정으로 올리기 → promoted", prow["status"] == "promoted" and bool(prow["promoted_at"]), prow)
    check("확정 안내 토스트", "본 신청 링크를 보내 주세요" in html_of(c), html_of(c)[-200:])
    h = html_of(c)
    check("확정 안내함 배지", "확정 안내함" in h, h[:600])
    check("본 신청 링크 복사 버튼", ('data-act="admin-wait-copy" data-id="' + wid + '"') in h, h[:800])
    check("대기 인원 감소(3명)", '<span class="wait">대기 3명</span>' in h, h[:500])
    run(c, "admin-wait-copy", **{"data-id": wid})
    check("확정 안내 문구 복사 토스트", "확정 안내 문구를 복사했어요" in html_of(c))
    run(c, "admin-wait-restore", **{"data-id": wid})
    check("대기로 되돌리기", js(c, "__mock.db.waitlist.filter(function(w){return w.id===" + json.dumps(wid)
                                     + ";})[0].status") == "waiting")
    run(c, "admin-wait-del", **{"data-id": wid})
    check("대기자 삭제", js(c, "__mock.db.waitlist.filter(function(w){return w.id===" + json.dumps(wid)
                                 + ";}).length") == 0)

    print("\n[운영자 — 확정자 목록 · 확정 토글]")
    run(c, "admin-tab", **{"data-tab": "selected"})
    h = html_of(c)
    n_sel = js(c, "UI._internal.selectedList().length")
    check("확정자 탭 · 인원", ("확정자 %d명" % n_sel) in h and n_sel > 0, (n_sel, h[:300]))
    check("확정자 이름·전화번호", "이준호" in h and "010-1000-0002" in h, h[:600])
    check("신청 시각 표시", re.search(r"\d{2}-\d{2} \d{2}:\d{2}", h) is not None, h[:600])
    check("연락처 전체 복사 버튼", 'data-act="admin-selected-copy"' in h)
    check("확정 문자 문안 미리보기",
          "안녕하세요, 누멜티 소개팅입니다." in h and "250537-04-008302" in h, h[:2000])
    check("문안 — 일정·장소·금액·기한",
          "일정:" in h and "장소:" in h and "35,000원" in h and "입금 기한" in h, h[:2000])
    run(c, "admin-message", **{"data-id": "r-1"})
    m = modal_html(c)
    check("문안 모달", "확정 문자 문안" in m and "국민은행 250537-04-008302" in m, m[:600])
    run(c, "admin-message-copy", **{"data-id": "r-1", "data-name": "이준호"})
    check("문안 복사 토스트", "확정 문자 문안을 복사했어요" in html_of(c), html_of(c)[-200:])
    run(c, "msg-close")
    check("문안 모달 닫힘", "확정 문자 문안" not in modal_html(c))
    run(c, "admin-selected-copy")
    check("연락처 전체 복사 토스트", "연락처를 복사했어요" in html_of(c), html_of(c)[-200:])

    run(c, "admin-tab", **{"data-tab": "apps"})
    h = html_of(c)
    check("신청자 행에 확정 버튼", 'data-act="admin-confirm"' in h and ">확정</button>" in h, h[:500])
    a_tog = js(c, "__mock.db.applications.filter(function(a){return a.name==='홍길동';})[0].id")
    n_before = js(c, "UI._internal.selectedList().length")
    run(c, "admin-confirm", **{"data-id": a_tog})
    check("확정 토글 → confirmed", js(c, "__mock.db.applications.filter(function(a){return a.name==='홍길동';})[0].confirmed") is True)
    check("확정 토스트", "확정했어요" in html_of(c), html_of(c)[-200:])
    check("확정자 수 +1", js(c, "UI._internal.selectedList().length") == n_before + 1)
    run(c, "admin-confirm", **{"data-id": a_tog})
    check("확정 취소 → confirmed false",
          js(c, "__mock.db.applications.filter(function(a){return a.name==='홍길동';})[0].confirmed") is False)
    check("확정 취소 토스트", "확정을 취소했어요" in html_of(c), html_of(c)[-200:])

    print("\n[회귀 — 번호 셀렉트를 눌러도 배정이 풀리지 않는다]")
    run(c, "admin-tab", **{"data-tab": "apps"})
    run(c, "admin-unassign", **{"data-id": "a-m4"})
    check("준비 — 남자 4번 미배정",
          js(c, "__mock.db.applications.filter(function(a){return a.id==='a-m4';})[0].number") is None)
    c.eval("__mock.clearCalls(); UI.view.toast=''; UI.render();")
    click(c, "SELECT", **{"data-act": "admin-assign", "data-id": "a-m4", "value": ""})
    check("select 클릭만으로는 PATCH 없음", len(patch_calls(c, "a-m4")) == 0, patch_calls(c, "a-m4"))
    check("select 클릭만으로는 해제 토스트 없음", "배정을 해제했어요" not in html_of(c), html_of(c)[-200:])
    check("click 후에도 DB 는 미배정",
          js(c, "__mock.db.applications.filter(function(a){return a.id==='a-m4';})[0].number") is None)
    change(c, "SELECT", **{"data-act": "admin-assign", "data-id": "a-m4", "value": "4"})
    check("change 후 번호가 저장됨",
          js(c, "__mock.db.applications.filter(function(a){return a.id==='a-m4';})[0].number") == 4,
          js(c, "__mock.db.applications.filter(function(a){return a.id==='a-m4';})[0]"))
    check("배정 토스트", "번호를 배정했어요" in html_of(c), html_of(c)[-200:])
    c.eval("__mock.clearCalls();")
    run(c, "admin-tab", **{"data-tab": "place"})
    click(c, "SELECT", **{"data-act": "admin-assign-slot", "data-gender": "M", "data-num": "2", "value": ""})
    check("좌석 셀렉트 클릭만으로도 PATCH 없음",
          len([x for x in js(c, "__mock.calls") if x["method"] == "PATCH" and "applications" in x["url"]]) == 0)
    run(c, "admin-tab", **{"data-tab": "apps"})
    c.eval("(function(){ var el=__stub('t'); el.tagName='INPUT'; el.setAttribute('data-act','admin-paid');"
           " el.setAttribute('data-id','a-m4'); el.checked=false; UI._internal.onClick({target:el}); })()")
    drain(c)
    check("입금 체크는 click 으로도 반영(체크박스)",
          js(c, "__mock.db.applications.filter(function(a){return a.id==='a-m4';})[0].paid") is False)

    print("\n[대기 기능 — 마이그레이션 SQL 미실행 시 폴백]")
    c.eval("__mock.setMissingRpc('get_round_waitlist_counts', true);")
    run(c, "admin-logout")
    run(c, "reload")
    h = html_of(c)
    card1 = card_html(c, "r-1")
    check("집계 RPC 가 없으면 대기 버튼 없음", "대기 신청하기" not in h, h[:200])
    check("예전처럼 일반 신청 버튼", "이 일정 신청하기" in card1, card1[-300:])
    check("사이트는 그대로 뜬다", "현재 일정" in h)
    c.eval("__mock.setMissingRpc('get_round_waitlist_counts', false);")
    run(c, "reload")
    check("SQL 실행 후 대기 버튼 복귀", "대기 신청하기" in card_html(c, "r-1"))

    print("\n[결제 순서 — 신청·확인 화면에 계좌가 없다]")
    c.eval("UI.view.submitted = null; UI.view.applyNoticeAck = true; UI.view.tab='44'; UI.view.applyStep=1;"
           " UI.view.apply.roundId=''; UI.go('apply'); UI.render();")
    for step in range(1, 6):
        c.eval("UI.view.applyStep = %d; UI.render();" % step)
        h = html_of(c)
        check("%d단계 신청서에 계좌 없음" % step,
              "국민은행" not in h and "250537" not in h and "입금자명" not in h, h[:300])
    c.eval("UI.go('intro'); UI.render();")
    h = html_of(c)
    check("소개 화면에도 계좌 없음", "국민은행" not in h and "250537" not in h)
    check("소개 화면 참가비 문구", "참가비 35,000원" in h)
    c.eval("__mock.db.applications.filter(function(a){return a.name==='홍길동';})[0].confirmed=false;"
           " __mock.db.applications.filter(function(a){return a.name==='홍길동';})[0].paid=false;")
    c.eval("UI.view.entry=null; UI.view.joinCode=''; UI.go('vote'); UI.view.entryRoundId='r-1';"
           " UI.view.entryName='홍길동'; UI.view.entryPhone='5678';")
    run(c, "entry-common")
    h = html_of(c)
    check("미확정 신청자 — 신청 확인 내역", "신청 확인 내역" in h, h[:300])
    check("미확정 신청자 화면에 계좌 없음", "국민은행" not in h and "250537" not in h, h[:500])
    check("미확정 신청자는 선발 결과 대기", "선발 결과 대기" in h, h[:700])

    print("\n[시간 지난 회차 — 종료 시점에 맞춰 자동으로 닫힘]")
    c.eval("UI.view.entry = null; UI.view.submitted = null; sessionStorage.clear(); location.search=''; location.hash='';"
           " UI.go('intro');")
    c.eval("__mock.addRound({id:'r-past', title:'12월 14일 철판아이스크림소개팅', date:'2026-12-14',"
           " time:'11:30', end_time:'13:30', status:'voting', join_code:'NM1214'});")
    c.eval("__mock.clearCalls();")
    run(c, "reload")
    run(c, "schedule-open")
    h = html_of(c)
    check("종료 시각이 지난 '진행중' 회차는 현재 일정에서 빠진다",
          "철판아이스크림" not in h and "1월 10일 서울대입구 4:4" in h, h[h.find("sheet-body"):][:300])
    check("앞으로의 회차는 그대로 남는다", 'data-act="round-open" data-id="r-1"' in h)
    run(c, "schedule-close")
    check("지나간 회차를 DB 에 되쓰지 않는다(PATCH 없음)",
          len([x for x in js(c, "__mock.calls") if x["method"] == "PATCH" and "rounds" in x["url"]]) == 0)
    c.eval("UI.view.applyNoticeAck = true; UI.view.tab = '44'; UI.view.applyStep = 3;"
           " UI.view.apply.roundId = ''; UI.view.apply.birthYear = '1997'; UI.go('apply'); UI.render();")
    h = html_of(c)
    check("신청서 STEP 3 회차 목록에서도 빠진다",
          "철판아이스크림" not in h and "1월 10일 서울대입구 4:4" in h, h[:400])
    run(c, "round-pick", **{"data-id": "r-past"})
    check("마감된 회차를 직접 골라도 모달이 열리지 않는다", js(c, "UI.view.modal") is None)
    check("마감 안내 토스트", "마감된 일정" in js(c, "UI.view.toast"), js(c, "UI.view.toast"))
    c.eval("UI.view.apply.roundId = 'r-past'; UI.render();")
    run(c, "apply-next")
    check("마감된 회차로는 3단계를 넘지 못한다",
          js(c, "UI.view.applyStep") == 3 and "마감된 일정" in html_of(c), js(c, "UI.view.applyStep"))
    c.eval("UI.view.apply.roundId = ''; UI.view.applyStep = 1;")
    run(c, "mode", **{"data-mode": "vote"})
    h = html_of(c)
    check("현장 입장 화면에는 남는다(결과·연락처 확인용)", 'value="r-past"' in h, h[:400])
    check("입장 목록에서도 '회차종료 (자동)'으로 보인다", "회차종료 (자동)" in h, h[:600])
    c.eval("sessionStorage.clear(); location.search='?mode=admin'; location.hash='';"
           " UI.view.adminEmail='owner@numelti.com'; UI.view.adminPw='numelti-pw-1234';")
    run(c, "admin-login")
    check("운영자 회차 목록에는 지난 회차가 남는다", "철판아이스크림" in html_of(c), html_of(c)[:400])
    check("목록에서 '(지남)'으로 구분", "(지남)" in html_of(c))
    run(c, "admin-round", **{"data-id": "r-past"})
    h = html_of(c)
    check("운영자 화면에 '회차종료 (자동)'", "회차종료 (자동)" in h, h[:600])
    check("자동 종료 안내 문구", "자동으로 종료된 회차" in h, h[:800])
    check("입장 제어줄도 종료 시각을 짚어 준다", "종료 시각 지남" in h, h[:800])
    run(c, "admin-logout")
    c.eval("location.search=''; location.hash=''; __mock.db.rounds = __mock.db.rounds.filter(function(r){return r.id!=='r-past';});"
           " UI.go('intro');")
    run(c, "reload")

    print("\n[원본 파일에 남은 흔적 검사]")
    raw = open(HTML, encoding="utf-8").read()
    check("샘플 데이터 없음", "김도윤" not in raw and "a-m1" not in raw)
    check("운영자 고정 비밀번호 없음", "numelti2026" not in raw)
    check("프로토타입 계좌 없음", "토스뱅크" not in raw and "예시 계좌" not in raw)
    check("PROTOTYPE 바 없음", "PROTOTYPE" not in raw)
    check("Supabase 주소 포함", "yihssqunojdvnufhsolw.supabase.co" in raw)
    check("Firebase 프로젝트 포함", "projectId: 'numelti-dating'" in raw and "numelti-dating.firebaseapp.com" in raw,
          raw[raw.find("numelti-dating.firebaseapp"):][:80])
    check("Firebase SDK CDN 포함", "https://www.gstatic.com/firebasejs/" in raw)
    check("Storage 버킷 이름 포함", "applicant-photos" in raw)
    check("SMS 모듈 포함", "var SMS = (function ()" in raw and "RecaptchaVerifier" in raw)
    check("테스트 대역은 window 플래그로만", "__NUMELTI_MOCK_SMS__" in raw and "mock" in raw)
    check("대기 신청 기능 포함", "대기 신청하기" in raw and "rest/v1/waitlist" in raw
          and "get_round_waitlist_counts" in raw and "check_waitlist_duplicate" in raw)
    check("select 는 click 위임에서 제외", "if (isSelectEl(el)) return;" in raw)
    check("확정 문자 문안 포함", "누멜티 소개팅입니다" in raw and "selectMessage" in raw)
    check("합격이라는 단어 없음", "합격" not in raw)

    print(f"\n결과: {passed} 통과 / {failed} 실패")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
