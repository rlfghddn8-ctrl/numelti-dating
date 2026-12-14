-- 누멜티 소개팅 — '대기 신청' 표 · 공개 집계 RPC · 보안 정책
-- Supabase 대시보드 → 프로젝트 yihssqunojdvnufhsolw → SQL Editor 에
-- 이 파일 내용을 통째로 붙여넣고 Run 한 번만 누르면 됩니다.
-- (여러 번 다시 실행해도 안전합니다 — create if not exists / create or replace / drop policy if exists)
--
-- 실행 전에도 사이트는 정상 동작합니다. 다만 '대기 신청하기' 버튼은 나오지 않고
-- 예전처럼 '이 일정 신청하기' 만 보입니다(사이트가 집계 RPC 가 없음을 감지해 대기 기능을 스스로 끕니다).
--
-- 개인정보 범위
--   · 대기 신청은 이름 · 연락처 · 희망 회차만 저장합니다 (문자 인증 · 사진 · MBTI · 결제 없음).
--   · 이름·연락처는 로그인한 운영자만 읽을 수 있습니다(RLS).
--   · 참가자(비로그인)에게는 '회차별 대기 몇 명'이라는 집계 숫자만 공개됩니다.

-- 1. 표
create table if not exists public.waitlist (
  id text primary key,
  round_id text not null references public.rounds(id) on delete cascade,
  name text not null,
  phone text not null,
  status text not null default 'waiting',   -- waiting(대기중) | promoted(확정 안내함) | canceled
  note text not null default '',
  created_at timestamptz not null default now(),
  promoted_at timestamptz
);

-- 이미 만들어져 있으면 빠진 칸만 보충
alter table public.waitlist add column if not exists note text not null default '';
alter table public.waitlist add column if not exists promoted_at timestamptz;

create index if not exists waitlist_round_idx on public.waitlist (round_id, status, created_at);

-- 같은 회차에 같은 번호로 두 번 대기하지 못하게 (취소한 줄은 제외하므로 다시 대기할 수 있음)
create unique index if not exists waitlist_round_phone_uidx
  on public.waitlist (round_id, phone) where status <> 'canceled';

-- 2. RLS — 개별 대기자 정보는 로그인한 운영자만, 대기 신청(INSERT)만 공개
alter table public.waitlist enable row level security;

drop policy if exists "waitlist_public_insert" on public.waitlist;
create policy "waitlist_public_insert" on public.waitlist for insert with check (true);

drop policy if exists "waitlist_admin_all" on public.waitlist;
create policy "waitlist_admin_all" on public.waitlist for all to authenticated using (true) with check (true);

-- 표 접근 권한(GRANT) — RLS 와 별개로 표 권한이 있어야 합니다.
grant insert on public.waitlist to anon;
grant select, insert, update, delete on public.waitlist to authenticated;

-- 3. 공개 집계 — 회차별 '대기 몇 명' 숫자 하나만 (이름·연락처 없음)
create or replace function public.get_round_waitlist_counts()
returns table(round_id text, waiting_count bigint)
language sql security definer set search_path = public as $$
  select w.round_id, count(*)::bigint as waiting_count
  from public.waitlist w
  where w.status = 'waiting'
  group by w.round_id;
$$;

-- 4. 대기 중복 확인 (공개 RPC — true/false 만 돌려준다)
create or replace function public.check_waitlist_duplicate(
  p_round_id text, p_phone text
) returns boolean
language sql security definer set search_path = public as $$
  select exists (
    select 1 from public.waitlist w
    where w.round_id = p_round_id
      and w.status <> 'canceled'
      and right(regexp_replace(w.phone, '\D', '', 'g'), 8)
        = right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 8)
  );
$$;

-- 5. 참가자(비로그인)도 호출할 수 있도록 실행 권한 지정
grant execute on function public.get_round_waitlist_counts() to anon, authenticated;
grant execute on function public.check_waitlist_duplicate(text, text) to anon, authenticated;
