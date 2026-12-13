"""UI 종단 검증: 빌드된 index.html 을 DOM 심(shim) + Supabase 대역(mock) 위에서 실제로 돌린다.
   - 소개/신청/투표·매칭 화면이 mock DB 를 읽어 그리는지
   - 신청이 POST 로 저장되고 계좌·문의처가 실제 값으로 나오는지
   - 입장(신청 확인 → 본 행사) · 투표 · 결과 · 2차 연결(요청→수락) 이 DB 를 거쳐 동작하는지
   - 운영자 이메일 로그인 · 입장 제어 · 배정 · 매칭 집계 · CSV · 회차 생성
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
    type: 'text', className: '', style: {},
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
var window = {
  confirm: function(){ return true; }, print: function(){}, scrollTo: function(){},
  addEventListener: function(){}, location: location, document: document
};
var console = { warn: function(){}, log: function(){}, error: function(){} };
function setTimeout(fn){ return 0; }
function clearTimeout(){}
"""


def drain(c, limit=400):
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
        print(f"  FAIL {name} {str(extra)[:220]}")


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


def age_rows(c):
    """일정 카드 나이 보기 패널의 (출생연도, 성별, 막대%, 인원) 목록"""
    return re.findall(
        r'<span class="age-yy">([^<]+)</span><span class="age-bar"><i class="([fm])" style="width:(\d+)%"></i></span>'
        r'<span class="age-cnt">(\d+)명</span>', html_of(c))


def main():
    c = build_ctx()

    print("\n[소개 탭 — 실제 DB 회차]")
    h = html_of(c)
    check("회차 카드", "1월 10일(일) 4:4 소개팅" in h, h[:300])
    check("남은 자리 0/4", "0자리 남음" in h)
    check("여자 자리 게이지 4", h.count("0자리 남음") == 2, h.count("0자리 남음"))
    check("FAQ", "자주 묻는 질문" in h)
    check("하단 CTA", "지금 누멜티 신청하기" in h)
    check("1:1 회차는 일정 목록에서 제외", "1:1 촬영 콘텐츠도 모집 중이에요" in h and "1월 12일(화) 1:1 촬영" not in h,
          h[:200])
    check("문의처 실제 번호", "070-8979-4818" in h)
    tabs = nav_items(c)
    check("일반 화면 3탭", [t[1] for t in tabs] == ["소개", "신청", "투표·매칭"], tabs)
    check("소개 탭 활성", tabs[0][0] and sum(1 for on, _ in tabs if on) == 1)
    check("일반 화면에 운영자 진입점 없음",
          "운영자 로그인" not in h and "운영자 모드" not in h and "ADMIN" not in head_of(c),
          head_of(c)[:200])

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
    check("여자 합계 4명", '<div class="age-head f"><span>여자</span><span class="age-total">4명</span>' in html_of(c), html_of(c)[-400:])
    c.eval("__mock.db.applications.filter(function(a){return a.id==='a-f2';})[0].age=29;")
    print("\n[나이 보기 — SQL 미실행(404) 폴백]")
    c.eval("__mock.setMissingRpc('get_round_age_stats', true);")
    run(c, "reload")
    h = html_of(c)
    check("사이트는 그대로 뜰다", "다가오는 일정" in h and "1월 10일(일) 4:4 소개팅" in h, h[:200])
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
    check("회차가 선택됨", js(c, "UI.view.form.roundId") == "r-1", js(c, "UI.view.form.roundId"))
    check("모달 닫힘", "신청서로 이동할까요?" not in h)

    print("\n[신청 — 참가 안내 게이트]")
    run(c, "mode", **{"data-mode": "apply"})
    h = html_of(c)
    check("안내가 먼저", "신청한 모든 분이 자동으로 참가 확정되는 것은 아닙니다." in h, h[:300])
    check("안내 설명", "내부 기준에 따라 참가 여부가 결정될 수 있습니다" in h)
    check("탈락 안내 아코디언", "참가 신청 및 탈락 안내" in h and "참가비를 100% 환불" in h)
    ages_label = c.eval("(function(){var r=Core.util.birthYearRange();return String(r.max).slice(-2)+'년생 ~ '+String(r.min).slice(-2)+'년생';})()")
    check("참가 안내 · 나이", ages_label in h, h[:400])
    check("참가 안내 · 참가비", "30,000원 (남녀 동일)" in h)
    check("참가 안내 · 장소", "서울대입구역 부근 (확정 후 개별 안내)" in h)
    check("참가 안내 · 시간", "회차별 약 2시간 진행 (일정 참고)" in h)
    check("수정 불가 경고", "*신청서 제출 후 수정은 불가합니다." in h)
    check("확인 전에는 입력 폼 없음", 'data-field="name"' not in h)
    run(c, "tab", **{"data-tab": "11"})
    h = html_of(c)
    check("1:1 안내는 무료", "무료 (유튜브 촬영 콘텐츠)" in h and "촬영 40~60분" in h, h[:400])
    run(c, "tab", **{"data-tab": "44"})

    print("\n[신청 — 실제 DB 저장]")
    run(c, "apply-notice-ack")
    h = html_of(c)
    check("확인했습니다 → 입력 폼", "4:4 소개팅 신청" in h and 'data-field="name"' in h, h[:300])
    check("확인 상태 세션 저장", c.eval("sessionStorage.getItem('numelti_notice_v1')") == "1")
    check("출생연도 드롭다운", 'data-field="birthYear"' in h and "2007년생" in h and "1986년생" in h, h[:200])
    check("나이 숫자 입력은 사라짐", 'data-field="age"' not in h)
    check("회차 선택지", "1월 10일(일)" in h)
    c.eval("UI.view.form.birthYear = '1998'; UI.render();")
    check("출생연도 → 나이 힌트", "한국 나이 29살로 접수돼요" in html_of(c), html_of(c)[:200])
    run(c, "mode", **{"data-mode": "intro"})
    run(c, "mode", **{"data-mode": "apply"})
    check("세션에서는 바로 폼", 'data-field="name"' in html_of(c) and "확인했습니다" not in html_of(c))
    c.eval("""UI.view.form = {name:'홍길동', gender:'M', birthYear:'1996', phone:'010-5555-6666',
      region:'관악구 봉천동', job:'디자이너', mbti:'ENFP', roundId:'r-1', channel:'인스타',
      intro:'반갑습니다', hobbies:'러닝', ideal:'밝은 사람', allergies:'없음', avoidNote:'',
      privacy:true, refund:true, media:false};""")
    run(c, "apply-submit")
    h = html_of(c)
    check("완료 카드", "신청이 접수됐어요" in h, h[:200])
    check("DB 에 저장됨", js(c, "__mock.db.applications.length") == 10, js(c, "__mock.db.applications.length"))
    row = js(c, "__mock.db.applications.slice(-1)[0]")
    check("저장된 값(이름·MBTI·라운드)", row["name"] == "홍길동" and row["mbti"] == "ENFP" and row["round_id"] == "r-1", row)
    expect_age = js(c, "Core.util.ageFromBirthYear(1996)")
    check("출생연도 → 기존 age 로 저장", row["age"] == expect_age, (row.get("age"), expect_age))
    check("계좌 = 국민은행 실제 계좌", "국민은행 250537-04-008302 · 예금주 길홍우(뜨물)" in h, h[h.find("acct"):][:160])
    check("예시 계좌 문구 없음", "예시 계좌" not in h and "토스뱅크" not in h)
    check("입금자명 안내", "홍길동" in h and "입금자명" in h)
    check("환불 규정", "참가비 100% 환불" in h)
    check("입장 안내", "이름 + 휴대폰 뒷 4자리" in h)

    print("\n[중복 신청 차단 · 출생연도 필수]")
    run(c, "apply-again")
    c.eval("""UI.view.form = {name:'홍길동', gender:'M', phone:'010-5555-6666',
      region:'', job:'', mbti:'', roundId:'r-1', channel:'인스타', intro:'또 신청',
      hobbies:'', ideal:'', allergies:'', avoidNote:'', privacy:true, refund:true, media:false};""")
    run(c, "apply-submit")
    check("출생연도 없으면 막힘", "출생연도를 선택해 주세요" in html_of(c), html_of(c)[:200])
    check("출생연도 없으면 저장 안 됨", js(c, "__mock.db.applications.length") == 10)
    c.eval("UI.view.form.birthYear = '1996'; UI.view.formError = ''; UI.render();")
    run(c, "apply-submit")
    check("같은 번호 재신청 차단", "이미 같은 회차에 신청된 번호" in html_of(c), html_of(c)[:200])
    check("중복은 저장 안 됨", js(c, "__mock.db.applications.length") == 10)

    print("\n[입장 — 시작 30분 전이면 신청 확인 카드]")
    c.eval("__mock.setNow(new Date(2027,0,5,12,0).getTime());")
    run(c, "mode", **{"data-mode": "vote"})
    c.eval("UI.view.entryRoundId='r-1'; UI.view.entryName='이준호'; UI.view.entryPhone='0002';")
    run(c, "entry-common")
    h = html_of(c)
    check("신청 확인 내역", "신청 확인 내역" in h, h[:250])
    check("본 행사 화면 아님", "오늘의 진행" not in h)
    check("입금 완료 표시", "입금 확인 완료 · 참가 확정" in h)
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
    run(c, "entry-result")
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
    run(c, "entry-result")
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
    check("신청자 수 표시", "신청자 10" in h, h[:400])
    check("access_token 세션 저장", "access_token" in c.eval("sessionStorage.getItem('numelti_admin_v1') || ''"))
    tabs = nav_items(c)
    check("로그인 후 운영자 탭", [t[1] for t in tabs][-1] == "운영자", tabs)

    print("\n[운영자 — 신청자 관리]")
    run(c, "admin-tab", **{"data-tab": "apps"})
    h = html_of(c)
    check("신청자 개인정보", "이준호" in h and "010-1000-0002" in h)
    check("MBTI 표시", "ENFJ" in h)
    check("신청자 목록에 출생연도", js(c, "Core.util.birthYearLabel(30)") + " (30세)" in h, h[:400])
    check("입금 체크박스", 'data-act="admin-paid"' in h)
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

    print("\n[운영자 — QR · CSV · 회차 생성]")
    run(c, "admin-tab", **{"data-tab": "place"})
    h = html_of(c)
    check("공통 입장 코드", "NM0110" in h)
    check("입장 링크는 배포 주소 기반", "https://numelti-dating.vercel.app/?join=NM0110" in h, h[h.find("mini-link"):][:160])
    run(c, "admin-qr", **{"data-id": "r-1"})
    check("QR 크게보기", "공통 입장 QR" in html_of(c))
    run(c, "admin-qr-close", **{"data-next": "1"})
    c.eval("UI.view.roundForm = {title:'2월 14일 서울대입구 4:4', type:'44', date:'2027-02-14', time:'19:00', endTime:'21:00', place:'모임공간', fee:30000}; UI.view.adminNewRound = true;")
    run(c, "admin-createround")
    check("회차 생성이 DB 반영", js(c, "__mock.db.rounds.length") == 3, js(c, "__mock.db.rounds.length"))
    created = js(c, "__mock.db.rounds[2]")
    check("생성된 회차 값", created["title"] == "2월 14일 서울대입구 4:4" and created["join_code"], created)
    run(c, "admin-csv", **{"data-id": "r-1"})
    check("CSV 복사 토스트", "CSV" in html_of(c), html_of(c)[-200:])

    print("\n[로그아웃 · 새로고침 · 오프라인]")
    run(c, "admin-logout")
    h = html_of(c)
    check("로그아웃 후 소개", "다가오는 일정" in h)
    check("로그아웃 후 운영자 탭 없음", [t[1] for t in nav_items(c)] == ["소개", "신청", "투표·매칭"], nav_items(c))
    check("세션 비움", c.eval("sessionStorage.getItem('numelti_admin_v1')") is None)

    c.eval("__mock.setFailMode('offline');")
    run(c, "reload")
    check("네트워크 실패 안내", "인터넷 연결" in html_of(c), html_of(c)[:250])
    c.eval("__mock.setFailMode(null);")
    run(c, "reload")
    check("복구 후 다시 렌더", "다가오는 일정" in html_of(c))

    print("\n[원본 파일에 남은 흔적 검사]")
    raw = open(HTML, encoding="utf-8").read()
    check("샘플 데이터 없음", "김도윤" not in raw and "a-m1" not in raw)
    check("운영자 고정 비밀번호 없음", "numelti2026" not in raw)
    check("프로토타입 계좌 없음", "토스뱅크" not in raw and "예시 계좌" not in raw)
    check("PROTOTYPE 바 없음", "PROTOTYPE" not in raw)
    check("Supabase 주소 포함", "yihssqunojdvnufhsolw.supabase.co" in raw)

    print(f"\n결과: {passed} 통과 / {failed} 실패")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
