-- Partner: notice of a CANCELLED order (owner, 01.12.2026). Run once in Supabase -> SQL editor. Safe to run again.
-- Code: lib/partner/cancel-notify.ts (e-mail + bell), app/api/partner/notifications (his bell), app/partner/PartnerBell.tsx.

-- 1) once-per-order flag for the cancel e-mail (a second "Откажи", the Stripe webhook after a panel refund ... send nothing)
alter table public.orders add column if not exists cancellation_notified_at timestamptz;
alter table public.orders add column if not exists cancellation_notify_error text;

-- 2) the partner's bell. He has no Supabase account (signed cookie, lib/partner/access.ts), so rows are keyed by his e-mail and
--    read ONLY by the server (service role), always filtered by the signed-in partner's e-mail. The browser roles get nothing.
create table if not exists public.partner_notifications (
  id            bigserial primary key,
  partner_email text        not null,
  order_id      bigint      references public.orders(id) on delete set null,
  order_ref     text,
  type          text        not null default 'order_cancelled',
  title         text        not null,
  body          text        not null default '',
  read_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists partner_notifications_inbox on public.partner_notifications (partner_email, read_at, created_at desc);

alter table public.partner_notifications enable row level security;   -- no policies: anon / authenticated see and write nothing
revoke all on public.partner_notifications from anon, authenticated;
revoke all on sequence public.partner_notifications_id_seq from anon, authenticated;

-- check: both columns + the table exist
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'orders'
     and column_name in ('cancellation_notified_at', 'cancellation_notify_error')) as order_columns_2,
  (select relrowsecurity from pg_class where oid = 'public.partner_notifications'::regclass) as rls_on;
