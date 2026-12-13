-- 표 접근 권한(GRANT) 보정 스크립트
-- Supabase SQL Editor 에서 이 파일만 Run 해도 됩니다. (여러 번 실행해도 안전)
-- supabase-setup.sql 의 10번 섹션과 같은 내용입니다.
-- 증상: GET /rest/v1/rounds → 401 `42501 permission denied for table rounds`

alter table public.rounds add column if not exists note text not null default '';

grant usage on schema public to anon, authenticated;
grant select on public.rounds to anon, authenticated;
grant insert, update, delete on public.rounds to authenticated;
grant insert on public.applications to anon;
grant select, insert, update, delete on public.applications to authenticated;
grant select, insert, update, delete on public.votes to authenticated;
grant select, insert, update, delete on public.interests to authenticated;
