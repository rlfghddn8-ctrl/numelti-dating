# 누멜티 소개팅 — 서울대입구 4:4 로테이션 소개팅 사이트

서울대입구 4:4 로테이션 소개팅 + 1:1 촬영 콘텐츠 신청/현장 진행 사이트입니다.
**정적 파일 하나(`index.html`)** 로 동작하고, 데이터는 **Supabase**(DB·Auth·RPC·Storage),
문자 인증은 **Firebase Phone Auth(SMS)** 를 씁니다. 서버 코드는 없습니다.

- 참가자 화면(`소개 / 신청 / 투표·매칭`) — 누구나 접속
- 운영자 화면 — `?mode=admin` (또는 `#admin`) 주소로만 들어가고 **이메일·비밀번호 로그인**을 해야 열립니다

---

## 1. 처음 한 번만 하면 되는 설정

### ① Supabase 에 표·보안 규칙 만들기
1. Supabase 대시보드 → 프로젝트 `yihssqunojdvnufhsolw` → **SQL Editor**
2. 이 저장소의 [`supabase-setup.sql`](supabase-setup.sql) 내용을 통째로 붙여넣고 **Run**
   - `rounds` / `applications` / `votes` / `interests` 표
   - 개인정보 보호를 위한 RLS 정책
   - 참가자용 RPC(`participant_lookup`, `participant_cast_vote`, `participant_save_memo`,
     `participant_send_interest`, `participant_respond_interest`, `get_round_seat_counts`,
     `check_application_duplicate`)
   - 표 접근 권한(GRANT) — 이 프로젝트는 표를 만들어도 `anon`/`authenticated` 권한이 자동으로 붙지 않습니다.
     빠뜨리면 사이트가 `42501 permission denied for table` 오류를 냅니다.
   - 여러 번 다시 실행해도 안전합니다. **이미 표를 만든 적이 있다면, GRANT 를 위해 한 번 더 Run 해 주세요.**
   - `get_round_age_stats()`(일정 카드 '참가자 나이 보기')만 따로 켜고 싶으면 [`age-stats-rpc.sql`](age-stats-rpc.sql) 만 붙여넣어도 됩니다.
     - 실행 전에도 사이트는 정상 동작합니다 — 나이 보기를 펼치면 `아직 확정된 참가자가 없어요` 로만 보입니다.

### ①-b 5단계 신청서 업그레이드 (SMS 인증 · 사진 3장)
이미 표를 만든 적이 있다면 **한 번만** [`step-upgrade.sql`](step-upgrade.sql) 를 SQL Editor 에 붙여넣고 Run 하세요.
- `applications` 에 `height` · `why_apply` · `photo_urls` · `phone_verified` 칸 추가
- `rounds` 에 `min_birth_year` · `max_birth_year` (회차별 참가 가능 출생연도) 칸 추가
- Storage 에 **`applicant-photos`** 버킷(공개 읽기 · anon 업로드) + 정책 생성
- `get_round_age_stats()` 함수
> SQL 을 실행하기 전에도 사이트는 동작합니다 — 새 칸이 없는 DB 면 신청은 예전 칸으로만 저장되고,
> 사진은 Storage 대신 DataURL 로 접수됩니다(화면에 "저장소 미설정 · 임시 저장" 표시). 실행 후 자동으로 정상 저장됩니다.

### ①-c Firebase 콘솔 — 문자 인증 켜기
이 저장소의 `src/sms.js` 위쪽 `CONFIG` 에는 사용자가 준 Firebase 웹 설정이 들어 있습니다
(프로젝트 `numelti-dating`). 실제로 문자가 가려면 Firebase 콘솔에서 세 가지가 필요합니다.
1. **Authentication → Sign-in method → Phone : 사용 설정**
2. **Authentication → Settings → 승인된 도메인** 에 배포 주소(`numelti-dating.vercel.app`, 커스텀 도메인) 추가
3. **요금제 Blaze(종량제)** + 결제 등록 — SMS 발송은 무료(Spark) 플랜에서 막혀 있습니다.
   (한국 번호 1건당 요금이 붙습니다. `auth/billing-not-enabled`, `auth/unauthorized-domain` 오류는 이 설정이 빠졌을 때 납니다.)
> 위 설정이 끝나기 전에는 신청서 1단계에서 "인증번호 받기"를 누르면 상황에 맞는 한글 안내가 뜹니다.

### ② 운영자 계정 만들기
Supabase 대시보드 → **Authentication → Users → Add user**

| 항목 | 값 |
| --- | --- |
| Email | 운영에 쓸 이메일 (예: 본인 메일) |
| Password | 본인만 아는 비밀번호 |
| Auto Confirm User | **켜기** (꺼 두면 메일 확인 전까지 로그인 불가) |

> 비밀번호를 잊으면 사이트 로그인 화면의 **[비밀번호 재설정 메일 받기]** 로 재설정할 수 있습니다.
> (재설정 메일의 링크 주소는 Supabase → Authentication → URL Configuration 의 Site URL 을 따라갑니다.)

### ③ 배포 (Vercel)
1. Vercel → **Add New → Project → Import Git Repository** → 이 저장소 선택
2. Framework Preset **Other**, Build Command 비움, Output Directory 비움 → Deploy
3. 배포된 주소가 참가자용 주소, `주소/?mode=admin` 이 운영자용 주소입니다.

GitHub Pages 로도 바로 열 수 있습니다(Settings → Pages → Branch: main / root).

---

## 2. 운영 흐름 (현장에서)

1. **운영자 로그인** — `주소/?mode=admin`
2. **＋ 새 회차** — 날짜·시간·장소·참가비 + **최소/최대 출생연도**(비우면 전체) 입력 → 회차 생성 (공통 입장 코드 자동 발급)
   - 만든 뒤 **[회차 정보 수정]** 으로 출생연도 제한을 나중에 바꿀 수 있습니다
3. **신청자 탭** — 신청이 들어오면 확인
   - 입금 체크, 번호 배정(남1~4 / 여1~4, 자동 배치 버튼), 삭제, **CSV 복사**
   - 참가자 나이는 `98년생 (29세)` 처럼 출생연도와 함께 보입니다
   - **본인 사진 3장 썸네일**(누르면 크게 보기 · 3장 전환), **키(cm)**, **한 줄 이상형**, **신청 이유**, **전화 인증 `✓ 인증`** 이 함께 보입니다
   - 지인·회사·학교 회피 문구가 다른 신청자와 겹치면 ⚠️ 배너로 알려 줌
4. **배치 · 입장 QR 탭** — 현장에 붙일 **공통 QR 1개**(크게보기·인쇄·링크 복사·코드 재발급)
5. 현장에서 **진행중(투표 열림)** 으로 바꾸면 참가자 화면에서 마무리 선택이 열립니다
6. **결과공개** 로 바꾸면 참가자에게 매칭 결과가 열립니다 (쌍방 매칭 → 연락처 공개)
7. 끝나면 **회차 종료** — 그 회차의 QR·링크가 모두 만료됩니다

### 입장 제어
| 버튼 | 동작 |
| --- | --- |
| 입장 허용 | 확정 명단(번호 배정된 참가자)이 입장 가능 |
| 일시 잠금 | 전원 차단 ("잠시 입장이 멈춰 있어요") |
| 회차 종료 | QR·링크 영구 만료 ("종료된 회차입니다") |
| 확정 명단 외 차단 (스위치) | 끄면 번호 배정 전 신청자도 입장 가능 |

---

## 3. 참가자 흐름

1. `소개` → 일정 카드를 누르면 **`신청서로 이동할까요?`** 확인창 → `이동하기` 로 신청 탭 이동
   - 카드 안의 **`참가자 나이 보기 ⌄`** 를 누르면 그 자리에서 여자/남자 **출생연도별 확정 인원 + 막대**가 펼쳐집니다(공개 정보: 성별·나이·인원만)
2. `신청` — 입력 폼 전에 **참가 안내('확인했습니다')** 를 먼저 확인합니다. 한 번 누르면 그 탭(세션)에서는 바로 폼이 열립니다.
   그다음은 **5단계 스텝 폼**입니다 (상단 `1/5` 진행 바 · `← 홈으로` · `이전`).

   | 단계 | 내용 |
   | --- | --- |
   | 1 | 이름 · 전화번호(숫자만) → `다음` → **[핸드폰 번호 확인]**("입력하신 번호가 본인 번호가 맞는지 확인해주세요") → `맞습니다` → **[전화번호 인증]** reCAPTCHA + `인증번호 받기` → `재전송 59초` 카운트다운 + 6자리 입력 + `인증 확인` → `✓ 전화번호 인증이 완료되었습니다.` |
   | 2 | 성별(여자/남자) · 출생연도 4자리(1986~2007 검증) · **누멜티 인스타 팔로우 필수**([인스타그램 열기] + `팔로우 완료했습니다` 토글) |
   | 3 | 참가 가능한 날짜 선택 — 회차별 **참가 가능 출생연도** 표시, 범위 밖 회차는 `신청하신 출생연도와 맞지 않는 회차예요` 로 막힘. 카드 선택 시 **[일정 시간 확인]**("주의! 선택하신 시간은 OO:OO ~ OO:OO 입니다. 참가 시간 착오로 인한 날짜변경 및 환불은 불가합니다.") |
   | 4 | 키(cm, 130~220) · MBTI 4×4 · 지역 · 직업 · 피하고 싶은 지인·회사·학교 · 알레르기 · 유입경로 |
   | 5 | **본인 사진 3장**(얼굴 나온 전신 사진 / 얼굴 전면 셀카 / 본인 표현 사진 → 1080px JPEG 압축 후 Storage 업로드, 미리보기) · 한 줄 이상형(5~25자, `0/25` 카운터) · 신청 이유 · 동의 |

   - 4:4 는 **환불 규정 + 개인정보(매칭 실패 시 2차 확인 문구 포함)**, 1:1 은 **초상권 + 개인정보**(환불·매칭 실패 문구 없음) 동의.
   - **나이는 출생연도로 받습니다.** DB 에는 정수 `age`(한국 나이 = 올해 − 출생연도 + 1)로 저장돼요.
3. 신청 직후 **입금 계좌 안내** (국민은행 250537-04-008302 · 예금주 길홍우(뜨물))
3. 현장에서 QR(또는 공통 링크) → **이름 + 휴대폰 뒷 4자리** 로 입장
   - 행사 시작 **30분 전까지는 "신청 확인 내역"** 카드(입금 상태·계좌·장소)만 보입니다
   - 30분 전부터 본 행사 화면(타임라인·상대별 메모·마무리 선택)
4. 마무리 선택 제출 → 결과 확인
   - 서로 선택 = 매칭 성공(연락처 공개)
   - 한쪽만 선택 = "아쉽게도 매칭에 실패했습니다. 하지만 ○○님이 당신을 선택했습니다" → **[대화해 보기]** 요청
   - 요청을 받은 쪽이 **수락**해야 양쪽 연락처가 열립니다 (재확인형)

---

## 4. 파일 구조

```
index.html            ← 빌드 결과물 (이 파일 하나로 사이트가 돌아갑니다 / Vercel 루트 배포 대상)
supabase-setup.sql    ← 처음 설치용 스키마·RPC·RLS·Storage
step-upgrade.sql      ← 이미 운영 중인 DB 에 5단계 신청서 칸·Storage 를 더하는 SQL (한 번 Run)
age-stats-rpc.sql     ← '참가자 나이 보기' RPC 만 따로 켜는 짧은 SQL
vercel.json           ← Vercel 정적 배포 설정
src/
  index.template.html ← 조립 템플릿
  style.css           ← 크림(#FAF7F2) + 에스프레소(#4A2C18) 디자인
  core.js             ← 순수 규칙(매칭·자리·회피·CSV·시각)
  api.js              ← Supabase REST/RPC/Auth/Storage 호출 (CDN·SDK 없이 fetch 직접)
  sms.js              ← Firebase Phone Auth(SMS) 문자 인증 + 테스트 대역
  photo.js            ← 본인 사진 리사이즈(1080px JPEG) · Storage 업로드 · DataURL 폴백
  ui.js               ← 화면 조립·이벤트 (5단계 스텝 폼)
  qr.js               ← QR 생성기
  hero-web.jpg        ← 히어로 사진
build.py              ← src/ → index.html 재조립
tests/
  mock_supabase.js    ← 테스트용 Supabase 대역
  test_core.py        ← 규칙 테스트 (112개)
  test_ui.py          ← 화면·흐름 종단 테스트 (255개 · SMS 인증·사진 업로드 포함)
  test_qr.py          ← QR 생성·디코딩 테스트
  test_live.py        ← 실제 Supabase 응답으로 배포본을 렌더해 보는 확인(읽기 전용)
```

### 고칠 때
```bash
python3 build.py            # src/ 수정 후 index.html 재조립
python3 tests/test_core.py  # 규칙 테스트
python3 tests/test_ui.py    # 화면·흐름 테스트 (mock DB 사용)
python3 tests/test_live.py  # 실DB 응답으로 배포본 렌더 확인 (테스트 데이터 생성 없음)
```
`index.html` 은 빌드 산출물이므로 직접 고치지 말고 `src/` 를 고친 뒤 다시 빌드하세요.

---

## 5. 설정값 (바꿀 때)

`src/api.js` 위쪽:

```js
var CONFIG = {
  URL: 'https://yihssqunojdvnufhsolw.supabase.co',
  KEY: 'sb_publishable_YDDsAWvWW3aARGqqwX9Hew_7LuEDzUo'
};
```
- 이 키는 **공개되어도 되는 publishable(anon) 키**입니다. 실제 데이터 보호는 Supabase 의 RLS 정책이 담당합니다.
- 계좌·문의처는 `src/ui.js` 의 `bankBox()`, `foot()` 에 있습니다.
- 신청서 2단계 **인스타그램 열기** 링크 기본값은 `https://www.instagram.com/numelti_official/` 입니다.
  다른 계정을 쓰려면 `src/ui.js` 의 `instaCard()` 값을 고치거나, 배포 페이지에서 `window.NUMELTI_INSTA_URL = '...'` 로 덮어쓸 수 있습니다.
- Firebase 웹 설정은 `src/sms.js` 위쪽 `CONFIG` 에 있습니다(공개되어도 되는 웹 키이며, 실제 보호는 Firebase 콘솔의 도메인·요금제 설정이 담당합니다).
- **나이 표시 규칙:** DB 에는 정수 `age`(한국 나이) 하나만 저장합니다. 화면의 `98년생` 은 `Core.util.birthYearLabel(age)` (올해 − age + 1),
  신청서 드롭다운 범위는 `Core.util.birthYearRange()` (20~41살 → 2026년 기준 1986~2007년생) 로 계산합니다. 해가 바뀌면 자동으로 밀립니다.
- `service_role` 같은 비밀 키는 절대 이 저장소나 `index.html` 에 넣지 마세요.

## 6. 보안·개인정보 메모

- 신청자 목록·연락처·투표·2차 연결은 **로그인한 운영자만** 읽을 수 있습니다(RLS). 참가자는 자기 것만 RPC 로 받습니다.
- 참가자 화면은 `이름 + 휴대폰 뒷 4자리` 로 본인 확인합니다. 같은 회차에 같은 이름·같은 뒷 4자리가 있으면 전체 번호를 입력해야 합니다.
- 회차의 `join_code` 는 공개 조회 대상입니다(QR 링크에 쓰임). 코드가 새면 [코드 재발급] 으로 교체하세요.
- `applications` 는 누구나 INSERT 할 수 있습니다(신청서 공개). 중복 번호는 RPC 로 막고, 스팸이 문제가 되면 Cloudflare/Vercel 방화벽 규칙을 추가하세요.
- 개인정보는 행사 종료 후 30일 이내 파기 원칙으로 운영합니다(화면 안내 문구 기준).

## 7. 알려진 제한

- 결제는 자동화되어 있지 않습니다. 계좌 입금 후 운영자가 **입금 체크**로 확정합니다.
- 알림(문자/카톡)은 자동 발송하지 않습니다. 공통 링크/QR을 공지로 뿌려 주세요.
- 사진은 신청서 본인 사진 3장만 올립니다(프로필 사진 편집 기능은 없습니다).

## 8. 문자 인증(SMS) 메모
- 인증은 **Firebase Phone Auth** 로 하고, 번호는 `01012345678` → `+821012345678` 로 변환해 보냅니다.
- reCAPTCHA(`로봇이 아닙니다`)가 함께 뜹니다. 광고 차단 프로그램이 켜져 있으면 실패할 수 있어요.
- 인증 여부는 신청서 `phone_verified` 칸에 기록됩니다(참고용 표시이며, 실제 본인 확인은 운영자가 필요 시 대조).
- 테스트·미리보기에서는 `window.__NUMELTI_MOCK_SMS__ = { code: '123456' }` 을 넣으면 네트워크 없이 흐름을 볼 수 있습니다
  (실제 문자는 가지 않습니다. 테스트 스크립트가 이 대역을 씁니다).
