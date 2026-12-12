-- 푸시(FCM) 기기 주소 표 — 2026-12-12, docs/결제-토스.md 4-1
-- Supabase SQL Editor 에 통째로 붙여 넣고 Run. 두 번 돌려도 괜찮다.
-- 쓰기 · 읽기 모두 중계 서버(service_role)만. 화면은 이 표를 직접 보지 않는다.

create table if not exists public.push_tokens (
  token       text primary key,              -- FCM 기기 주소(브라우저 · 기기마다 하나)
  uid         text not null,                 -- Firebase 로그인 uid
  platform    text not null default 'web',   -- web · android · ios
  ua          text,                          -- 어느 브라우저인지(보기용)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists push_tokens_uid on public.push_tokens (uid);

alter table public.push_tokens enable row level security;
grant all on public.push_tokens to service_role;
