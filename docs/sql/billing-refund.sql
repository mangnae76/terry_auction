-- 환불 칸 더하기 — 2026-12-12, docs/결제-토스.md 3-8
-- Supabase SQL Editor 에 통째로 붙여 넣고 Run. 두 번 돌려도 괜찮다.
alter table public.payments add column if not exists email         text;               -- 결제한 계정 메일(운영 화면에서 알아보기)
alter table public.payments add column if not exists refunded      int not null default 0;  -- 돌려준 금액 합
alter table public.payments add column if not exists canceled_at   timestamptz;
alter table public.payments add column if not exists cancel_reason text;
alter table public.payments add column if not exists cancel_by     text;               -- 처리한 운영자 메일
-- status 에 'partial'(부분환불)이 더해진다: ready · done · waiting · partial · canceled · failed
