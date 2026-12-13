"""Core 규칙 검증: src/core.js 를 QuickJS 로 실행해 표시·매칭·게이트·회피·CSV 규칙을 확인한다.
   (DB·저장소는 Supabase 로 옮겼으므로 Core 는 순수 규칙만 담당한다)"""
import json
import os
import sys

import quickjs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CORE_JS = os.path.join(ROOT, "src", "core.js")


def ctx():
    c = quickjs.Context()
    with open(CORE_JS, encoding="utf-8") as f:
        c.eval(f.read())
    return c


def js(c, expr):
    return json.loads(c.eval("JSON.stringify(" + expr + ")"))


passed = 0
failed = 0


def check(name, cond, extra=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"  ok   {name}")
    else:
        failed += 1
        print(f"  FAIL {name} {extra}")


ROUND = {
    "id": "r-1", "type": "44", "title": "테스트 회차", "date": "2027-01-10", "time": "19:00",
    "endTime": "21:00", "place": "서울대입구역 4번 출구 도보 1분", "fee": 30000,
    "status": "open", "entryLock": "open", "strictRoster": True, "joinCode": "NM0110", "note": ""
}


def app(i, gender, number, **kw):
    a = {
        "id": "a-" + str(i), "roundId": "r-1", "type": "44", "name": "참가자" + str(i),
        "gender": gender, "age": 30, "phone": "010-1000-00%02d" % i,
        "region": "관악구 봉천동", "job": "회사원", "intro": "안녕하세요", "hobbies": "러닝",
        "ideal": "다정한 사람", "mbti": "ENFP", "avoidFriends": False, "avoidNote": "",
        "allergies": "없음", "channel": "스타", "consentMedia": False, "consentPrivacy": True,
        "consentRefund": True, "paid": True, "confirmed": True, "number": number,
        "memo": "", "createdAt": "2027-01-01T10:00:00"
    }
    a.update(kw)
    return a


APPS = [app(1, "M", 1), app(2, "M", 2), app(3, "M", 3), app(4, "M", 4),
        app(5, "F", 1), app(6, "F", 2), app(7, "F", 3), app(8, "F", 4)]
VOTES = [
    {"roundId": "r-1", "voterId": "a-2", "targetNumber": 1},   # 남2 → 여1
    {"roundId": "r-1", "voterId": "a-1", "targetNumber": 2},   # 남1 → 여2
    {"roundId": "r-1", "voterId": "a-6", "targetNumber": 1},   # 여2 → 남1 (쌍방)
    {"roundId": "r-1", "voterId": "a-7", "targetNumber": 2},   # 여3 → 남2 (한쪽)
    {"roundId": "r-1", "voterId": "a-8", "targetNumber": 4},   # 여4 → 남4 (상대는 미투표)
    {"roundId": "r-1", "voterId": "a-3", "targetNumber": 3},   # 남3 → 여3 (상대는 다른 사람 선택)
]


def main():
    c = ctx()
    c.eval("var APPS = " + json.dumps(APPS) + "; var VOTES = " + json.dumps(VOTES) + ";")
    c.eval("var ROUND = " + json.dumps(ROUND) + ";")

    print("\n[출생연도 · 나이 보기 집계]")
    check("29살 → 98년생", c.eval("Core.util.birthYearLabel(29, new Date(2026,11,14))") == "98년생",
          c.eval("Core.util.birthYearLabel(29, new Date(2026,11,14))"))
    check("출생연도 1998 → 29살", c.eval("Core.util.ageFromBirthYear(1998, new Date(2026,11,14))") == 29)
    check("나이 없으면 빈 문자열", c.eval("Core.util.birthYearLabel(null)") == "")
    check("출생연도 없으면 null", c.eval("Core.util.ageFromBirthYear('')") is None)
    check("기본 범위 1986~2007", js(c, "Core.util.birthYearRange(new Date(2026,11,14))") == {"min": 1986, "max": 2007},
          js(c, "Core.util.birthYearRange(new Date(2026,11,14))"))
    ROWS = [
        {"round_id": "r-1", "gender": "F", "age": 29, "cnt": 2},
        {"round_id": "r-1", "gender": "F", "age": 28, "cnt": 1},
        {"round_id": "r-1", "gender": "F", "age": 31, "cnt": 1},
        {"round_id": "r-1", "gender": "M", "age": 30, "cnt": 3},
        {"round_id": "r-2", "gender": "F", "age": 29, "cnt": 5},
        {"round_id": "r-1", "gender": "M", "age": 30, "cnt": 1},
    ]
    c.eval("var ROWS = " + json.dumps(ROWS) + ";")
    women = js(c, "Core.ageStatsFor(ROWS, 'r-1', 'F', new Date(2026,11,14))")
    check("여자 3줄", len(women) == 3, women)
    check("출생연도 오름차순", [w["label"] for w in women] == ["96년생", "98년생", "99년생"], women)
    check("같은 해 합산", [w["count"] for w in women] == [1, 2, 1], women)
    check("최다 인원이 100%", [w["pct"] for w in women] == [50, 100, 50], women)
    check("다른 회차는 제외", sum(w["count"] for w in women) == 4)
    men = js(c, "Core.ageStatsFor(ROWS, 'r-1', 'M', new Date(2026,11,14))")
    check("남자 한 줄 · 합산 4", len(men) == 1 and men[0]["count"] == 4 and men[0]["pct"] == 100, men)
    check("확정자 없으면 빈 배열", js(c, "Core.ageStatsFor(ROWS, 'r-9', 'F')") == [])
    check("합계 계산", c.eval("Core.ageStatTotal(" + json.dumps(women) + ")") == 4)

    print("\n[표시 유틸]")
    check("dateLabel", c.eval("Core.util.dateLabel('2027-01-10')") == "1월 10일(일)",
          c.eval("Core.util.dateLabel('2027-01-10')"))
    check("money", c.eval("Core.util.money(30000)") == "30,000원")
    check("numLabel", c.eval("Core.util.numLabel('F', 3)") == "여자 3번")
    check("digits", c.eval("Core.util.digits('010-1234-5678')") == "01012345678")
    check("last4", c.eval("Core.util.last4('010-1234-5678')") == "5678")
    check("maskPhone", c.eval("Core.util.maskPhone('010-1234-5678')") == "010-****-5678")
    check("MBTI 정규화", c.eval("Core.util.normalizeMbti(' infp ')") == "INFP")
    check("잘못된 MBTI", c.eval("Core.util.normalizeMbti('XXXX')") == "")
    check("uid 접두어", c.eval("Core.util.uid('a').indexOf('a-')") == 0)
    check("newToken 8자", len(c.eval("Core.util.newToken()")) == 8)
    check("hm", c.eval("Core.util.hm(new Date(2027,0,10,18,30))") == "18:30")

    print("\n[입장 시각 · 30분 규칙]")
    check("입장 오픈 = 시작 30분 전",
          c.eval("Core.util.hm(Core.entryOpensAt(ROUND))") == "18:30",
          c.eval("Core.util.hm(Core.entryOpensAt(ROUND))"))
    check("시작 31분 전 = preview",
          c.eval("Core.entryPhase(ROUND, new Date(2027,0,10,18,29))") == "preview")
    check("시작 30분 전 = live",
          c.eval("Core.entryPhase(ROUND, new Date(2027,0,10,18,30))") == "live")
    c.eval("ROUND.status = 'voting'")
    check("진행중이면 시각 무관 live",
          c.eval("Core.entryPhase(ROUND, new Date(2027,0,1,9,0))") == "live")
    c.eval("ROUND.status = 'open'")

    print("\n[자리 · 배치]")
    seats = js(c, "Core.seatsOf(APPS, 'r-1')")
    check("확정 자리 M4/F4", seats == {"M": 4, "F": 4}, seats)
    check("빈 자리 없음", c.eval("Core.nextFreeSlot(APPS, 'r-1', 'M')") is None)
    check("빈 자리 3", c.eval("Core.nextFreeSlot(APPS.filter(function(a){return a.id!=='a-3';}), 'r-1', 'M')") == 3)
    check("slotApp 찾기", js(c, "Core.slotApp(APPS, 'r-1', 'F', 2)")["id"] == "a-6")
    check("다른 성별 번호는 별개", js(c, "Core.slotApp(APPS, 'r-1', 'M', 2)")["id"] == "a-2")
    ordered = js(c, "Core.assignedFor(APPS, 'r-1')")
    check("배치 정렬 남 먼저", [a["id"] for a in ordered[:4]] == ["a-1", "a-2", "a-3", "a-4"], ordered[:4])

    print("\n[매칭 결과]")
    m1 = js(c, "Core.matchResult(APPS[0], APPS, VOTES)")
    check("남1 쌍방 매칭", m1["kind"] == "success" and m1["mutual"]["id"] == "a-6", m1["kind"])
    m2 = js(c, "Core.matchResult(APPS[1], APPS, VOTES)")
    check("남2 한쪽만", m2["kind"] == "almost", m2["kind"])
    check("남2 선택 = 여1", m2["myChoice"] == 1)
    check("남2 를 선택한 사람 = 여3", [x["id"] for x in m2["chosen"]] == ["a-7"], m2["chosen"])
    m3 = js(c, "Core.matchResult(APPS[2], APPS, VOTES)")
    check("남3 선택 없음", m3["kind"] == "none", m3["kind"])
    m4 = js(c, "Core.matchResult(APPS[3], APPS, VOTES)")
    check("남4 는 미투표", m4["kind"] == "novote", m4["kind"])
    check("남4 를 선택한 여4", [x["id"] for x in m4["chosen"]] == ["a-8"], m4["chosen"])
    check("같은 성별 선택은 제외",
          js(c, "Core.chosenBy(APPS[0], APPS, VOTES.concat([{roundId:'r-1', voterId:'a-3', targetNumber:1}]))")[0]["gender"] == "F")
    check("번호 없으면 unassigned", js(c, "Core.matchResult(APPS[0] && {id:'a-9', roundId:'r-1', number:null, gender:'M'}, APPS, VOTES)")["kind"] == "unassigned")

    print("\n[통계]")
    st = js(c, "Core.statsFor(APPS, VOTES, 'r-1')")
    check("신청 8", st["apps"] == 8, st)
    check("확정 8", st["confirmed"] == 8, st)
    check("투표 6", st["votes"] == 6, st)

    print("\n[회피 메모]")
    check("토큰 추출", js(c, "Core.avoidTokens('가, 삼성전자 / 12 8841 (서울고)')") == ["삼성전자", "서울고"],
          js(c, "Core.avoidTokens('가, 삼성전자 / 12 8841 (서울고)')"))
    sample = [dict(a) for a in APPS]
    sample[0] = dict(sample[0], avoidNote="김참가자5, 0006")
    sample[1] = dict(sample[1], avoidNote="삼성전자")
    sample[2] = dict(sample[2], job="삼성전자 반도체 연구원")
    c.eval("var CONF = " + json.dumps(sample) + ";")
    conf = js(c, "Core.avoidConflictsFor(CONF, 'r-1')")
    reasons = {x["requester"]["id"] + ">" + x["target"]["id"]: x["reason"] for x in conf}
    check("이름 일치", reasons.get("a-1>a-5", "").startswith("이름 일치"), reasons)
    check("뒷4자리 일치", reasons.get("a-1>a-6", "").startswith("뒷4자리 일치"), reasons)
    check("회사/학교 일치", reasons.get("a-2>a-3", "").startswith("회사/학교"), reasons)
    check("메모 없으면 충돌 없음", js(c, "Core.avoidConflictsFor(APPS.filter(function(a){return !a.avoidNote;}), 'r-1')") == [])

    print("\n[메모(JSON 한 칸)]")
    check("빈 메모", js(c, "Core.parseMemo('')") == {})
    check("JSON 메모", js(c, "Core.parseMemo('{\"2\":\"좋았음\"}')") == {"2": "좋았음"})
    check("일반 텍스트는 1번 칸", js(c, "Core.parseMemo('그냥 메모')") == {"1": "그냥 메모"})
    check("빈 값은 저장 안 함", c.eval("Core.stringifyMemo({'1':' ','2':''})") == "")
    check("값 있으면 JSON", json.loads(c.eval("Core.stringifyMemo({'2':'좋았음'})")) == {"2": "좋았음"})

    print("\n[신청 검증]")
    base = {"name": "홍길동", "gender": "M", "age": 30, "phone": "010-1234-5678",
            "consentPrivacy": True, "consentRefund": True, "consentMedia": False}
    c.eval("var BASE = " + json.dumps(base) + ";")
    check("정상 통과", js(c, "Core.validateApplication(BASE, ROUND)")["ok"] is True)
    check("이름 필수", js(c, "Core.validateApplication(Object.assign({}, BASE, {name:''}), ROUND)")["field"] == "name")
    check("성별 필수", js(c, "Core.validateApplication(Object.assign({}, BASE, {gender:''}), ROUND)")["field"] == "gender")
    check("나이 범위", js(c, "Core.validateApplication(Object.assign({}, BASE, {age:17}), ROUND)")["field"] == "age")
    check("번호 길이", js(c, "Core.validateApplication(Object.assign({}, BASE, {phone:'010-1'}), ROUND)")["field"] == "phone")
    check("개인정보 동의", js(c, "Core.validateApplication(Object.assign({}, BASE, {consentPrivacy:false}), ROUND)")["field"] == "consentPrivacy")
    check("환불 동의", js(c, "Core.validateApplication(Object.assign({}, BASE, {consentRefund:false}), ROUND)")["field"] == "consentRefund")
    c.eval("var R11 = JSON.parse(JSON.stringify(ROUND)); R11.type = '11';")
    check("1:1 촬영 동의", js(c, "Core.validateApplication(BASE, R11)")["field"] == "consentMedia")
    check("회차 없음", js(c, "Core.validateApplication(BASE, null)")["field"] == "roundId")

    print("\n[CSV]")
    csv = c.eval("Core.csvFor(ROUND, APPS)")
    head = csv.split("\n")[0]
    check("헤더", head.startswith("신청일시,회차,번호,이름") and "MBTI" in head and "지인회피" in head, head)
    check("행 수", len(csv.split("\n")) == 9, len(csv.split("\n")))
    check("번호 라벨", "여자 2번" in csv)
    check("따옴표 이스케이프",
          c.eval("Core.csvFor(ROUND, [{id:'x', roundId:'r-1', name:'쉼표,이름', gender:'M', age:30, phone:'010', region:'', job:'', intro:'a\"b', hobbies:'', ideal:'', mbti:'', avoidNote:'', allergies:'없음', channel:'인스타', paid:false, confirmed:false, consentMedia:false, createdAt:'2027-01-01T10:00:00'}])").find('"쉼표,이름"') > 0)

    print(f"\n결과: {passed} 통과 / {failed} 실패")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
