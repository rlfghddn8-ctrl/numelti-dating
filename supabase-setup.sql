-- 누멜티 소개팅 DB & 보안 RPC 설정
-- Supabase 대시보드 → SQL Editor 에 이 파일 내용을 통째로 붙여넣고 Run 한 번만 누르면 됩니다.
-- (여러 번 다시 실행해도 안전합니다 — 모두 create if not exists / create or replace / drop policy if exists)
--
-- 실행 후 해야 할 일 두 가지
--   1) Authentication → Users → Add user 로 운영자 계정(이메일·비밀번호)을 만든다.
--      (Auto Confirm User 를 켜야 바로 로그인됩니다. 이메일 확인 메일을 쓰려면 그대로 두어도 됩니다.)
--   2) 사이트 운영자 화면(?mode=admin)에서 회차를 만든다. (아래 샘플 회차는 주석 처리해 두었습니다)

create extension if not exists pgcrypto;

-- 1. 테이블 생성
-- 기존에 round 테이블을 먼저 만든 경우를 위해 note 칸을 보충한다.
create table if not exists public.rounds (
  id text primary key,
  type text not null default '44',
  title text not null,
  date text not null,
  time text not null default '19:00',
  end_time text not null default '21:00',
  place text not null,
  fee integer not null default 35000,
  note text not null default '',
  status text not null default 'open', -- open | voting | revealed | closed
  entry_lock text not null default 'open', -- open | locked
  strict_roster boolean not null default true,
  join_code text not null,
  min_birth_year integer, -- 참가 가능 최소 출생연도 (비우면 전체)
  max_birth_year integer, -- 참가 가능 최대 출생연도 (비우면 전체)
  created_at timestamptz not null default now()
);

create table if not exists public.applications (
  id text primary key,
  round_id text not null references public.rounds(id) on delete cascade,
  type text not null default '44',
  name text not null,
  gender text not null, -- M | F
  age integer not null,
  phone text not null,
  region text not null default '',
  job text not null default '',
  intro text not null default '',
  hobbies text not null default '',
  ideal text not null default '',
  mbti text not null default '',
  avoid_friends boolean not null default false,
  avoid_note text not null default '',
  allergies text not null default '없음',
  channel text not null default '인스타',
  consent_media boolean not null default false,
  consent_privacy boolean not null default true,
  consent_refund boolean not null default true,
  paid boolean not null default false,
  confirmed boolean not null default false,
  number integer, -- 1..4
  memo text not null default '',
  height integer,                               -- 키(cm) · 5단계 신청서
  why_apply text not null default '',           -- 신청 이유
  photo_urls jsonb not null default '[]'::jsonb,-- 본인 사진 3장 URL
  phone_verified boolean not null default false,-- SMS 인증 여부
  created_at timestamptz not null default now()
);

create table if not exists public.votes (
  round_id text not null references public.rounds(id) on delete cascade,
  voter_id text not null references public.applications(id) on delete cascade,
  target_number integer not null,
  updated_at timestamptz not null default now(),
  primary key (round_id, voter_id)
);

create table if not exists public.interests (
  id text primary key,
  round_id text not null references public.rounds(id) on delete cascade,
  from_id text not null references public.applications(id) on delete cascade,
  to_id text not null references public.applications(id) on delete cascade,
  status text not null default 'requested', -- requested | accepted | declined
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (round_id, from_id, to_id)
);

-- 이미 만들어져 있는 테이블에 없으면 보충한다 (5단계 신청서 업그레이드 포함)
alter table public.rounds add column if not exists note text not null default '';
alter table public.rounds add column if not exists min_birth_year integer;
alter table public.rounds add column if not exists max_birth_year integer;
alter table public.applications add column if not exists height integer;
alter table public.applications add column if not exists why_apply text not null default '';
alter table public.applications add column if not exists photo_urls jsonb not null default '[]'::jsonb;
alter table public.applications add column if not exists phone_verified boolean not null default false;

-- 2. RLS(Row Level Security) — 개인정보 보호
alter table public.rounds enable row level security;
alter table public.applications enable row level security;
alter table public.votes enable row level security;
alter table public.interests enable row level security;

-- rounds: 공개 조회 허용 (소개/신청 페이지), 수정/삭제는 로그인한 운영자만
drop policy if exists "rounds_public_select" on public.rounds;
create policy "rounds_public_select" on public.rounds for select using (true);
drop policy if exists "rounds_admin_all" on public.rounds;
create policy "rounds_admin_all" on public.rounds for all to authenticated using (true) with check (true);

-- applications: 누구나 신청(INSERT) 가능, 조회/수정/삭제는 로그인한 운영자만!
drop policy if exists "apps_public_insert" on public.applications;
create policy "apps_public_insert" on public.applications for insert with check (true);
drop policy if exists "apps_admin_all" on public.applications;
create policy "apps_admin_all" on public.applications for all to authenticated using (true) with check (true);

-- votes & interests: 로그인한 운영자만 직접 조회/관리 (일반 참가자는 아래 보안 RPC 함수로만 접근)
drop policy if exists "votes_admin_all" on public.votes;
create policy "votes_admin_all" on public.votes for all to authenticated using (true) with check (true);
drop policy if exists "interests_admin_all" on public.interests;
create policy "interests_admin_all" on public.interests for all to authenticated using (true) with check (true);

-- 3. 공개 회차별 남은 자리 카운트 (개인정보 없이 성별 확정 인원만 반환)
create or replace function public.get_round_seat_counts()
returns table(round_id text, male_count bigint, female_count bigint)
language sql security definer set search_path = public as $$
  select a.round_id,
    count(*) filter (where a.gender = 'M' and a.confirmed) as male_count,
    count(*) filter (where a.gender = 'F' and a.confirmed) as female_count
  from public.applications a
  group by a.round_id;
$$;

-- 3-1. 일정 카드 '참가자 나이 보기' — 확정 참가자의 출생연도(나이)별 인원
-- (이름·연락처 없이 성별 · 나이 · 인원만 반환한다)
create or replace function public.get_round_age_stats()
returns table(round_id text, gender text, age integer, cnt bigint)
language sql security definer set search_path = public as $$
  select a.round_id, a.gender, a.age, count(*)::bigint as cnt
  from public.applications a
  where a.confirmed
  group by a.round_id, a.gender, a.age;
$$;

-- 4. 참가자 공통 입장 조회 & 본인 화면 데이터 반환
create or replace function public.participant_lookup(
  p_round_id text,
  p_name text,
  p_phone_input text
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_round public.rounds;
  v_app public.applications;
  v_digits text := regexp_replace(coalesce(p_phone_input, ''), '\D', '', 'g');
  v_name text := regexp_replace(coalesce(p_name, ''), '\s+', '', 'g');
  v_opens_at timestamptz;
  v_phase text := 'live';
  v_my_vote integer;
  v_partner public.applications;
  v_chosen_by jsonb := '[]'::jsonb;
  v_incoming jsonb := '[]'::jsonb;
  v_sent jsonb := '[]'::jsonb;
begin
  select * into v_round from public.rounds where id = p_round_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', '회차를 찾을 수 없어요.');
  end if;
  if v_round.status = 'closed' then
    return jsonb_build_object('ok', false, 'reason', '종료된 회차입니다.');
  end if;
  if v_round.entry_lock = 'locked' then
    return jsonb_build_object('ok', false, 'reason', '지금은 입장이 일시 잠금 상태예요.');
  end if;

  if length(v_digits) < 4 then
    return jsonb_build_object('ok', false, 'reason', '휴대폰 번호 뒷 4자리 이상 입력해 주세요.');
  end if;

  select * into v_app from public.applications a
  where a.round_id = p_round_id
    and regexp_replace(a.name, '\s+', '', 'g') = v_name
    and (
      (length(v_digits) = 4 and right(regexp_replace(a.phone, '\D', '', 'g'), 4) = v_digits)
      or (length(v_digits) > 4 and regexp_replace(a.phone, '\D', '', 'g') = v_digits)
    )
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', '입력하신 이름과 번호가 명단에 없어요.');
  end if;

  -- 시작 30분 전 판정 (KST 기준)
  v_opens_at := ((v_round.date || ' ' || v_round.time || ':00')::timestamp at time zone 'Asia/Seoul') - interval '30 minutes';
  if v_round.status = 'open' and now() < v_opens_at then
    v_phase := 'preview';
  end if;

  if v_phase = 'live' and v_round.strict_roster and (not v_app.confirmed or v_app.number is null) then
    return jsonb_build_object('ok', false, 'reason', '이번 회차 확정 명단에 아직 배정되지 않았어요. 진행자에게 문의해 주세요.');
  end if;

  select target_number into v_my_vote from public.votes where round_id = p_round_id and voter_id = v_app.id;

  -- 내가 선택한 상대 번호로 상대방 찾기
  if v_my_vote is not null then
    select * into v_partner from public.applications
    where round_id = p_round_id and gender <> v_app.gender and number = v_my_vote limit 1;
  end if;

  -- 나를 선택한 이성들 (번호, 이름, MBTI, 소개 - 연락처는 미공개)
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'number', a.number, 'gender', a.gender, 'name', a.name, 'mbti', a.mbti, 'intro', a.intro
  )), '[]'::jsonb) into v_chosen_by
  from public.votes v
  join public.applications a on a.id = v.voter_id
  where v.round_id = p_round_id and a.gender <> v_app.gender and v.target_number = v_app.number;

  -- 내가 보낸 2차 연결 요청 (accepted일 때만 상대 phone 포함)
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id, 'toId', i.to_id, 'status', i.status,
    'targetNumber', t.number, 'targetGender', t.gender, 'targetName', t.name,
    'targetPhone', case when i.status = 'accepted' then t.phone else null end
  )), '[]'::jsonb) into v_sent
  from public.interests i
  join public.applications t on t.id = i.to_id
  where i.round_id = p_round_id and i.from_id = v_app.id;

  -- 내가 받은 2차 연결 요청 (accepted일 때만 요청자 phone 포함)
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id, 'fromId', i.from_id, 'status', i.status,
    'fromNumber', f.number, 'fromGender', f.gender, 'fromName', f.name, 'fromMbti', f.mbti,
    'fromPhone', case when i.status = 'accepted' then f.phone else null end
  )), '[]'::jsonb) into v_incoming
  from public.interests i
  join public.applications f on f.id = i.from_id
  where i.round_id = p_round_id and i.to_id = v_app.id;

  -- 쌍방 매칭 여부 확인
  return jsonb_build_object(
    'ok', true,
    'phase', v_phase,
    'opensAt', to_char(v_opens_at at time zone 'Asia/Seoul', 'HH24:MI'),
    'round', jsonb_build_object(
      'id', v_round.id, 'type', v_round.type, 'title', v_round.title,
      'date', v_round.date, 'time', v_round.time, 'endTime', v_round.end_time,
      'place', v_round.place, 'fee', v_round.fee, 'status', v_round.status
    ),
    'app', jsonb_build_object(
      'id', v_app.id, 'name', v_app.name, 'gender', v_app.gender, 'number', v_app.number,
      'paid', v_app.paid, 'confirmed', v_app.confirmed, 'mbti', v_app.mbti, 'memo', v_app.memo
    ),
    'myVote', v_my_vote,
    'partner', case
      when v_partner.id is not null and exists (
        select 1 from public.votes pv where pv.round_id = p_round_id and pv.voter_id = v_partner.id and pv.target_number = v_app.number
      ) then jsonb_build_object(
        'matched', true, 'id', v_partner.id, 'number', v_partner.number, 'gender', v_partner.gender,
        'name', v_partner.name, 'mbti', v_partner.mbti, 'intro', v_partner.intro, 'phone', v_partner.phone
      )
      else null
    end,
    'chosenBy', v_chosen_by,
    'sentInterests', v_sent,
    'incomingInterests', v_incoming
  );
end;
$$;

-- 5. 참가자 투표 저장 RPC
create or replace function public.participant_cast_vote(
  p_round_id text, p_app_id text, p_target_number integer
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_round public.rounds;
begin
  select * into v_round from public.rounds where id = p_round_id;
  if not found or v_round.status <> 'voting' then
    return jsonb_build_object('ok', false, 'reason', '지금은 투표 시간이 아니에요.');
  end if;
  if p_target_number < 1 or p_target_number > 4 then
    return jsonb_build_object('ok', false, 'reason', '올바른 번호를 골라 주세요.');
  end if;
  insert into public.votes(round_id, voter_id, target_number, updated_at)
  values (p_round_id, p_app_id, p_target_number, now())
  on conflict (round_id, voter_id) do update set target_number = excluded.target_number, updated_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

-- 6. 참가자 메모 저장 RPC
create or replace function public.participant_save_memo(
  p_app_id text, p_memo text
) returns void
language sql security definer set search_path = public as $$
  update public.applications set memo = coalesce(p_memo, '') where id = p_app_id;
$$;

-- 7. 2차 대화 요청 & 수락/거절 RPC
create or replace function public.participant_send_interest(
  p_round_id text, p_from_id text, p_to_id text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id text := 'int-' || substr(md5(random()::text), 1, 8);
begin
  insert into public.interests(id, round_id, from_id, to_id, status)
  values (v_id, p_round_id, p_from_id, p_to_id, 'requested')
  on conflict (round_id, from_id, to_id) do update set status = case when interests.status = 'declined' then 'requested' else interests.status end, updated_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.participant_respond_interest(
  p_interest_id text, p_to_id text, p_decision text
) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if p_decision not in ('accepted', 'declined') then
    return jsonb_build_object('ok', false);
  end if;
  update public.interests set status = p_decision, updated_at = now()
  where id = p_interest_id and to_id = p_to_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- 8. 신청 중복 번호 확인 (공개 RPC — 개인정보를 돌려주지 않고 true/false 만)
create or replace function public.check_application_duplicate(
  p_round_id text, p_phone text
) returns boolean
language sql security definer set search_path = public as $$
  select exists (
    select 1 from public.applications a
    where a.round_id = p_round_id
      and right(regexp_replace(a.phone, '\D', '', 'g'), 8)
        = right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 8)
  );
$$;

-- 9. 참가자(비로그인)도 호출할 수 있도록 실행 권한 지정
grant execute on function public.get_round_seat_counts() to anon, authenticated;
grant execute on function public.get_round_age_stats() to anon, authenticated;
grant execute on function public.check_application_duplicate(text, text) to anon, authenticated;
grant execute on function public.participant_lookup(text, text, text) to anon, authenticated;
grant execute on function public.participant_cast_vote(text, text, integer) to anon, authenticated;
grant execute on function public.participant_save_memo(text, text) to anon, authenticated;
grant execute on function public.participant_send_interest(text, text, text) to anon, authenticated;
grant execute on function public.participant_respond_interest(text, text, text) to anon, authenticated;

-- 10. 표 접근 권한(GRANT)
-- RLS 정책과 별개로 표 자체에 대한 권한이 있어야 합니다.
-- 이게 없으면 anon/authenticated 요청이 `42501 permission denied for table` 로 막힙니다.
grant usage on schema public to anon, authenticated;

grant select on public.rounds to anon, authenticated;
grant insert, update, delete on public.rounds to authenticated;

grant insert on public.applications to anon;
grant select, insert, update, delete on public.applications to authenticated;

grant select, insert, update, delete on public.votes to authenticated;
grant select, insert, update, delete on public.interests to authenticated;

-- 10-1. Storage — 본인 사진 3장 (applicant-photos 버킷)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('applicant-photos', 'applicant-photos', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update
  set public = true,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

drop policy if exists "applicant_photos_insert" on storage.objects;
create policy "applicant_photos_insert" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'applicant-photos');

drop policy if exists "applicant_photos_select" on storage.objects;
create policy "applicant_photos_select" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'applicant-photos');

drop policy if exists "applicant_photos_admin_delete" on storage.objects;
create policy "applicant_photos_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'applicant-photos');

-- 10-2. 대기 신청(정원 마감 회차) — waitlist-upgrade.sql 과 같은 내용
--   이름·연락처·희망 회차만 저장하고, 개별 정보는 운영자만 읽는다.
--   참가자에게는 '회차별 대기 몇 명' 집계 숫자만 공개한다.
create table if not exists public.waitlist (
  id text primary key,
  round_id text not null references public.rounds(id) on delete cascade,
  name text not null,
  phone text not null,
  status text not null default 'waiting', -- waiting | promoted | canceled
  note text not null default '',
  created_at timestamptz not null default now(),
  promoted_at timestamptz
);
alter table public.waitlist add column if not exists note text not null default '';
alter table public.waitlist add column if not exists promoted_at timestamptz;
create index if not exists waitlist_round_idx on public.waitlist (round_id, status, created_at);
create unique index if not exists waitlist_round_phone_uidx
  on public.waitlist (round_id, phone) where status <> 'canceled';

alter table public.waitlist enable row level security;
drop policy if exists "waitlist_public_insert" on public.waitlist;
create policy "waitlist_public_insert" on public.waitlist for insert with check (true);
drop policy if exists "waitlist_admin_all" on public.waitlist;
create policy "waitlist_admin_all" on public.waitlist for all to authenticated using (true) with check (true);

grant insert on public.waitlist to anon;
grant select, insert, update, delete on public.waitlist to authenticated;

create or replace function public.get_round_waitlist_counts()
returns table(round_id text, waiting_count bigint)
language sql security definer set search_path = public as $$
  select w.round_id, count(*)::bigint as waiting_count
  from public.waitlist w
  where w.status = 'waiting'
  group by w.round_id;
$$;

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

grant execute on function public.get_round_waitlist_counts() to anon, authenticated;
grant execute on function public.check_waitlist_duplicate(text, text) to anon, authenticated;

-- 11. 샘플 회차가 필요하면 아래 주석을 풀고 실행하세요. 운영자 화면에서 직접 만들어도 됩니다.
-- insert into public.rounds (id, type, title, date, time, end_time, place, note, fee, status, entry_lock, strict_roster, join_code)
-- values
--   ('r-sample1', '44', '1월 10일 서울대입구 4:4', '2027-01-10', '19:00', '21:00',
--    '서울대입구역 4번 출구 도보 1분', '', 35000, 'open', 'open', true, 'NM0110')
-- on conflict (id) do nothing;
