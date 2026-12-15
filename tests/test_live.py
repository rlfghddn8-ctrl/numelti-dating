"""실제 Supabase 응답으로 배포본(index.html)을 렌더해 보는 확인 스크립트.
   네트워크가 없으면 skip 한다. (테스트 데이터를 쓰지 않고 읽기·RPC 만 호출)

   python3 tests/test_live.py
"""
import json
import os
import re
import sys
import urllib.request

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HTML = os.path.join(ROOT, "index.html")
URL = "https://yihssqunojdvnufhsolw.supabase.co"
KEY = "sb_publishable_YDDsAWvWW3aARGqqwX9Hew_7LuEDzUo"

SHIM = r"""
var __els = {};
function __stub(id) {
  var attrs = {};
  var el = { id: id, innerHTML: '', textContent: '', value: '', checked: false, type: 'text',
    className: '', style: {},
    classList: { add: function(){}, remove: function(){}, toggle: function(){}, contains: function(){ return false; } },
    addEventListener: function(){}, appendChild: function(){}, removeChild: function(){},
    setAttribute: function(k,v){ attrs[k]=String(v); }, getAttribute: function(k){ return k in attrs?attrs[k]:null; },
    querySelector: function(){ return __stub('q'); }, querySelectorAll: function(){ return []; },
    focus: function(){}, select: function(){}, click: function(){} };
  return el;
}
var document = {
  getElementById: function (id) { if (!__els[id]) __els[id] = __stub(id); return __els[id]; },
  createElement: function () { return __stub('new'); },
  querySelector: function () { return __stub('q'); }, querySelectorAll: function () { return []; },
  addEventListener: function () {}, execCommand: function () { return true; },
  body: { className: '', appendChild: function(){}, removeChild: function(){} }
};
var localStorage = (function(){var m={};return{getItem:function(k){return k in m?m[k]:null;},setItem:function(k,v){m[k]=String(v);},removeItem:function(k){delete m[k];},clear:function(){m={};}};})();
var sessionStorage = (function(){var m={};return{getItem:function(k){return k in m?m[k]:null;},setItem:function(k,v){m[k]=String(v);},removeItem:function(k){delete m[k];},clear:function(){m={};}};})();
var location = { href: 'https://numelti-dating.vercel.app/', search: '', hash: '' };
var navigator = { clipboard: null };
var window = { confirm: function(){return true;}, print: function(){}, scrollTo: function(){}, addEventListener: function(){} };
var console = { warn: function(){}, log: function(){}, error: function(){} };
function setTimeout(){ return 0; }
function clearTimeout(){}
"""


def call(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(URL + path, data=data, method="POST" if body is not None else "GET")
    req.add_header("apikey", KEY)
    req.add_header("Authorization", "Bearer " + KEY)
    if body is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=25) as r:
        raw = r.read().decode()
        return json.loads(raw) if raw else None


def main():
    try:
        rounds = call("/rest/v1/rounds?select=*&order=date.asc,time.asc")
        seats = call("/rest/v1/rpc/get_round_seat_counts", {})
    except Exception as e:
        print("skip: 실DB에 닿지 못했습니다 —", e)
        return 0

    # 나이 보기 RPC — 아직 SQL(age-stats-rpc.sql)을 실행하지 않았으면 404 가 정상이다.
    age_stats = None
    age_rpc_ok = True
    try:
        age_stats = call("/rest/v1/rpc/get_round_age_stats", {})
    except Exception as e:
        age_rpc_ok = False
        print("  note: get_round_age_stats 404 (SQL 미실행) — 빈 상태로 그려지는지 확인합니다:", e)

    # 대기 인원 집계 RPC — waitlist-upgrade.sql 을 실행하지 않았으면 404 가 정상이다.
    wait_counts = None
    wait_rpc_ok = True
    try:
        wait_counts = call("/rest/v1/rpc/get_round_waitlist_counts", {})
    except Exception as e:
        wait_rpc_ok = False
        print("  note: get_round_waitlist_counts 404 (SQL 미실행) — 대기 버튼 없이 그려지는지 확인합니다:", e)

    lookup = call("/rest/v1/rpc/participant_lookup",
                  {"p_round_id": rounds[0]["id"] if rounds else "x", "p_name": "없는사람", "p_phone_input": "0000"})
    dup = call("/rest/v1/rpc/check_application_duplicate",
               {"p_round_id": rounds[0]["id"] if rounds else "x", "p_phone": "010-0000-0000"})

    c = quickjs.Context()
    c.eval(SHIM)
    c.eval("var __ROUNDS = " + json.dumps(rounds) + ";")
    c.eval("var __SEATS = " + json.dumps(seats) + ";")
    c.eval("var __AGES = " + json.dumps(age_stats) + ";")
    c.eval("var __AGES_MISSING = " + json.dumps(not age_rpc_ok) + ";")
    c.eval("var __LOOKUP = " + json.dumps(lookup) + ";")
    c.eval("var __DUP = " + json.dumps(dup) + ";")
    c.eval("var __WAIT = " + json.dumps(wait_counts) + ";")
    c.eval("var __WAIT_MISSING = " + json.dumps(not wait_rpc_ok) + ";")
    c.eval(r"""
    globalThis.fetch = function (url, opts) {
      var path = String(url).replace('https://yihssqunojdvnufhsolw.supabase.co', '');
      var body = null;
      if (path.indexOf('/rest/v1/rounds?') === 0) body = __ROUNDS;
      else if (path.indexOf('/rest/v1/rpc/get_round_seat_counts') === 0) body = __SEATS;
      else if (path.indexOf('/rest/v1/rpc/get_round_waitlist_counts') === 0) {
        if (__WAIT_MISSING) {
          return Promise.resolve({ ok: false, status: 404, text: function () { return Promise.resolve(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' })); }, json: function () { return Promise.resolve(null); } });
        }
        body = __WAIT;
      }
      else if (path.indexOf('/rest/v1/rpc/get_round_age_stats') === 0) {
        if (__AGES_MISSING) {
          return Promise.resolve({ ok: false, status: 404, text: function () { return Promise.resolve(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' })); }, json: function () { return Promise.resolve(null); } });
        }
        body = __AGES;
      }
      else if (path.indexOf('/rest/v1/rpc/participant_lookup') === 0) body = __LOOKUP;
      else if (path.indexOf('/rest/v1/rpc/check_application_duplicate') === 0) body = __DUP;
      else body = { code: 'PGRST205', message: 'unexpected ' + path };
      return Promise.resolve({
        ok: true, status: 200,
        text: function () { return Promise.resolve(body == null ? '' : JSON.stringify(body)); },
        json: function () { return Promise.resolve(body); }
      });
    };
    """)

    html = open(HTML, encoding="utf-8").read()
    for s in re.findall(r"<script>(.*?)</script>", html, re.S):
        c.eval(s)
    for _ in range(400):
        if not c.execute_pending_job():
            break

    app = c.eval("document.getElementById('app').innerHTML")

    print("실DB 응답:", len(rounds), "개 회차 / 좌석:", seats, "/ lookup:", lookup.get("reason") if isinstance(lookup, dict) else lookup)
    ok = True
    # 종료 시각이 지난 회차는 화면에서 자동으로 닫힌다 — 브라우저가 쓰는 규칙(Core)으로 갈라 본다
    upcoming_ids = json.loads(c.eval(
        "JSON.stringify(UI.view.rounds.filter(function(r){ return !Core.isClosedNow(r); })"
        ".map(function(r){ return r.id; }))"))
    past_ids = json.loads(c.eval(
        "JSON.stringify(UI.view.rounds.filter(function(r){ return Core.isClosedNow(r); })"
        ".map(function(r){ return r.id; }))"))
    by_id = {r["id"]: r for r in (rounds or [])}
    upcoming = [by_id[i] for i in upcoming_ids if i in by_id and by_id[i].get("type") != "11"]
    print("  화면에 남은 회차:", len(upcoming), "개 / 종료된 회차:", len(past_ids), "개")
    if upcoming:
        r = upcoming[0]
        d = c.eval("Core.util.dateLabel(%s)" % json.dumps(r["date"]))
        expect_title = r.get("title") or (d + (" 1:1 촬영" if r["type"] == "11" else " 4:4 소개팅"))
        if expect_title not in app:
            ok = False
            print("  FAIL 회차 카드:", expect_title)
        else:
            print("  ok   회차 카드:", expect_title)
        if "자리 남음" not in app:
            ok = False
            print("  FAIL 남은 자리 게이지")
        else:
            print("  ok   남은 자리 게이지")
        if r["title"][:6] not in app and expect_title not in app:
            ok = False
            print("  FAIL 회차 제목")
    else:
        if "모집 중인 일정이 없어요" not in app:
            ok = False
            print("  FAIL 빈 일정 안내")
        else:
            print("  ok   빈 일정 안내")
    # 지나간 회차는 '현재 일정' 목록에 남지 않는다
    leaked = [by_id[i]["title"] for i in past_ids
              if i in by_id and by_id[i].get("type") != "11" and by_id[i].get("title") and by_id[i]["title"] in app]
    if leaked:
        ok = False
        print("  FAIL 지난 회차가 현재 일정에 남아 있음:", leaked)
    else:
        print("  ok   지난 회차는 현재 일정에서 빠짐")
    if "운영자 로그인" in app or "ADMIN" in c.eval("document.getElementById('site-head').innerHTML"):
        ok = False
        print("  FAIL 일반 화면에 운영자 흔적")
    else:
        print("  ok   일반 화면에 운영자 흔적 없음")

    # 일정 카드 '참가자 나이 보기'
    if "참가자 나이 보기" not in app:
        ok = False
        print("  FAIL 나이 보기 토글")
    else:
        print("  ok   나이 보기 토글")
    first = (upcoming[0]["id"] if upcoming else (rounds[0]["id"] if rounds else "x"))
    c.eval("UI.view.ageOpen[" + json.dumps(first) + "] = true; UI.render();")
    panel = c.eval("document.getElementById('app').innerHTML")
    years = re.findall(r'<span class="age-yy">([^<]+)</span>', panel)
    if age_rpc_ok:
        first_id = first
        expected = [s for s in (age_stats or []) if s.get("round_id") == first_id]
        print("  실DB 나이 집계:", len(age_stats or []), "개 묶음 / 이 회차", len(expected), "개")
        if expected and not years:
            ok = False
            print("  FAIL 나이 패널이 비어 있음")
        elif not expected and "아직 확정된 참가자가 없어요" not in panel:
            ok = False
            print("  FAIL 빈 상태 안내 없음")
        else:
            print("  ok   나이 패널 렌더")
    else:
        if "아직 확정된 참가자가 없어요" not in panel:
            ok = False
            print("  FAIL 빈 상태 안내")
        else:
            print("  ok   빈 상태 안내 (SQL 미실행 폴백)")

    # 5단계 신청서 화면이 실제 데이터로 그려지는지 (참가 안내 → 스텝 1)
    c.eval("UI.view.applyNoticeAck = true; UI.go('apply'); UI.render();")
    step1 = c.eval("document.getElementById('app').innerHTML")
    for needle, label in [("STEP 1", "스텝 1 헤더"), ('data-field="phone"', "전화번호 입력"),
                          ("<b>1</b>/5", "1/5 진행 바"), ("본인 확인을 위해 문자 인증", "문자 인증 안내")]:
        if needle in step1:
            print("  ok   신청서 —", label)
        else:
            ok = False
            print("  FAIL 신청서 —", label)
    if "var SMS = (function" not in html or "applicant-photos" not in html:
        ok = False
        print("  FAIL 모듈(SMS · Storage) 포함")
    else:
        print("  ok   모듈(SMS · Storage) 포함")

    # 실DB 참가자 조회 → 입장 폼 되돌림
    c.eval("UI.go('vote'); UI.view.entryRoundId = " + json.dumps(rounds[0]["id"] if rounds else "x") +
           "; UI.view.entryName = '없는사람'; UI.view.entryPhone = '0000'; UI.actions['entry-common']();")
    for _ in range(400):
        if not c.execute_pending_job():
            break
    app2 = c.eval("document.getElementById('app').innerHTML")
    # 잠금·종료된 회차는 명단 조회보다 먼저 막히는 것이 정상이다(실DB 상태에 따라 갈린다).
    if "입력하신 이름과 번호가 명단에 없어요" in app2:
        print("  ok   실DB 입장 조회 안내")
    elif "잠금" in app2 or "종료된 회차" in app2:
        print("  note: 실DB 회차가 잠금·종료 상태라 입장 조회가 그 사유로 막힙니다(정상)")
    else:
        ok = False
        print("  FAIL 실DB 입장 조회 안내:", app2[:200])

    # 대기 인원 집계 (집계 RPC 가 없으면 대기 버튼이 숨어야 한다)
    if wait_rpc_ok:
        print("  실DB 대기 집계:", wait_counts)
        if "대기 신청하기" in app and not (wait_counts or []):
            ok = False
            print("  FAIL 대기 인원이 없는데 대기 버튼이 보임")
        else:
            print("  ok   대기 버튼 조건")
    else:
        if "대기 신청하기" in app:
            ok = False
            print("  FAIL SQL 미실행인데 대기 버튼이 보임")
        else:
            print("  ok   SQL 미실행 — 대기 버튼 숨김")

    print("\n결과:", "통과" if ok else "실패")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
