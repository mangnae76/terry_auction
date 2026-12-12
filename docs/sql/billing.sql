-- 결제(토스페이먼츠) 표 두 개 — 2026-12-12, docs/결제-토스.md 3-2
-- Supabase 대시보드 › SQL Editor 에 통째로 붙여 넣고 Run. 두 번 돌려도 괜찮게 if not exists 로 썼다.
-- 쓰기는 중계 서버(service_role)만, 본인은 자기 줄 읽기만.

create table if not exists public.payments (
  order_id     text primary key,               -- 우리가 만든 주문번호(토스 orderId)
  uid          text not null,                  -- Firebase 로그인 uid
  plan_key     text not null,                  -- m1 · m3 · m6 · m12
  months       int  not null,
  order_name   text not null,                  -- '마이턴옥션 3개월'
  amount       int  not null,                  -- 결제 금액(서버가 요금표로 계산)
  point_used   int  not null default 0,
  status       text not null default 'ready',  -- ready 결제 전 · done 완료 · waiting 입금 대기 · canceled 취소 · failed 실패
  method       text,                           -- 카드 · 가상계좌 · 간편결제 …
  payment_key  text,                           -- 토스 paymentKey
  receipt_url  text,
  vbank        jsonb,                          -- 가상계좌: 은행 · 계좌번호 · 입금기한
  paid_from    timestamptz,                    -- 이 결제로 늘어난 이용 기간
  paid_to      timestamptz,
  approved_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists payments_uid_created on public.payments (uid, created_at desc);

create table if not exists public.entitlements (
  uid         text primary key,
  paid_until  timestamptz,                     -- 이용권 끝나는 때
  last_order  text,
  updated_at  timestamptz not null default now()
);

alter table public.payments     enable row level security;
alter table public.entitlements enable row level security;

grant select on public.payments, public.entitlements to anon, authenticated;
grant all    on public.payments, public.entitlements to service_role;

drop policy if exists payments_own_read on public.payments;
create policy payments_own_read on public.payments for select to anon, authenticated
  using ((auth.jwt() ->> 'iss') = 'https://securetoken.google.com/terryauction-6b374'
         and uid = (auth.jwt() ->> 'sub'));

drop policy if exists entitlements_own_read on public.entitlements;
create policy entitlements_own_read on public.entitlements for select to anon, authenticated
  using ((auth.jwt() ->> 'iss') = 'https://securetoken.google.com/terryauction-6b374'
         and uid = (auth.jwt() ->> 'sub'));
