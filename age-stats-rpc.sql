-- 누멜티 소개팅 — 일정 카드 '참가자 나이 보기(출생연도)' 켜기
-- Supabase 대시보드 → SQL Editor 에 이 파일 내용만 붙여넣고 Run 한 번이면 끝입니다.
-- (여러 번 다시 실행해도 안전합니다. supabase-setup.sql 을 다시 실행해도 이 함수는 그대로 들어 있습니다.)
--
-- 이 함수가 없어도 사이트는 깨지지 않습니다 — '참가자 나이 보기'를 펼치면
-- '아직 확정된 참가자가 없어요'로만 보입니다. 이 SQL 을 실행하면 실제 인원이 채워집니다.
--
-- 개인정보: 이름·연락처 없이 '성별 · 나이 · 인원'만 돌려줍니다. (확정된 참가자만 집계)

create or replace function public.get_round_age_stats()
returns table(round_id text, gender text, age integer, cnt bigint)
language sql security definer set search_path = public as $$
  select a.round_id, a.gender, a.age, count(*)::bigint as cnt
  from public.applications a
  where a.confirmed
  group by a.round_id, a.gender, a.age
  order by a.round_id, a.gender, a.age desc;
$$;

grant execute on function public.get_round_age_stats() to anon, authenticated;

-- 확인용 (선택) — 함수가 생겼는지 빠르게 보고 싶을 때만 마지막 줄의 주석을 풀고 실행하세요.
-- select * from public.get_round_age_stats();
