-- ============================================================
-- 누멜티 소개팅 — 5단계 신청서 업그레이드 (한 번만 실행)
--   Supabase 대시보드 → SQL Editor 에 통째로 붙여넣고 Run
--   · applications : 키(height) · 신청 이유(why_apply) · 본인 사진(photo_urls) · 전화 인증(phone_verified)
--   · rounds       : 출생연도 제한(min_birth_year ~ max_birth_year)
--   · Storage      : applicant-photos (공개 읽기) 버킷 + anon 업로드 정책
--   · get_round_age_stats() : 일정 카드 '참가자 나이 보기' 집계 함수
--   여러 번 다시 실행해도 안전합니다 (add column if not exists / drop policy if exists).
-- ============================================================

create extension if not exists pgcrypto;

-- 1) applications — 새 칸 4개
alter table public.applications add column if not exists height integer;
alter table public.applications add column if not exists why_apply text not null default '';
alter table public.applications add column if not exists photo_urls jsonb not null default '[]'::jsonb;
alter table public.applications add column if not exists phone_verified boolean not null default false;

-- 2) rounds — 출생연도 제한 (비우면 전체)
alter table public.rounds add column if not exists min_birth_year integer;
alter table public.rounds add column if not exists max_birth_year integer;

-- 3) 일정 카드 '참가자 나이 보기' — 확정 참가자의 출생연도(나이)별 인원
--    (이름·연락처 없이 성별 · 나이 · 인원만 돌려줍니다)
create or replace function public.get_round_age_stats()
returns table(round_id text, gender text, age integer, cnt bigint)
language sql security definer set search_path = public as $$
  select a.round_id, a.gender, a.age, count(*)::bigint as cnt
  from public.applications a
  where a.confirmed
  group by a.round_id, a.gender, a.age;
$$;
grant execute on function public.get_round_age_stats() to anon, authenticated;

-- 4) 표 권한 (새 칸도 같은 표이므로 기존 권한으로 충분하지만, 새로 만든 DB 라면 함께 실행)
grant usage on schema public to anon, authenticated;
grant insert on public.applications to anon;
grant select, insert, update, delete on public.applications to authenticated;

-- 5) Storage — applicant-photos 버킷 (공개 다운로드 + anon 업로드)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('applicant-photos', 'applicant-photos', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update
  set public = true,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

-- 신청자(비로그인)도 사진을 올릴 수 있어야 한다
drop policy if exists "applicant_photos_insert" on storage.objects;
create policy "applicant_photos_insert" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'applicant-photos');

-- 썸네일·원본 보기 (공개 버킷이라 읽기는 누구나)
drop policy if exists "applicant_photos_select" on storage.objects;
create policy "applicant_photos_select" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'applicant-photos');

-- 운영자(로그인)는 잘못 올라온 사진을 지울 수 있다
drop policy if exists "applicant_photos_admin_delete" on storage.objects;
create policy "applicant_photos_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'applicant-photos');

-- 6) 확인용 (필요하면 주석을 풀고 실행)
-- select column_name, data_type from information_schema.columns
--   where table_schema = 'public' and table_name = 'applications' order by ordinal_position;
-- select id, public, file_size_limit from storage.buckets where id = 'applicant-photos';
