-- Реалните пари от Еконт (owner, 13.12.2026): one row per Econt waybill of a Lorenzo Ricci order, filled by /api/cron/econt-money
-- from getShipmentStatuses (read only). The Оборот tab reads it for "Влезли пари" and the profit of the chosen period.
--   cod_collected / cod_collected_at  what the customer paid Econt (наложен платеж) and when
--   cod_paid / cod_paid_at            what Econt paid out to us and when (bank or cash)
--   sender_due                        what Econt charges US for this waybill (outbound: our part; return waybill: see kind)
--   total_price                       the whole price of the waybill (both sides)
--   kind                              'out' = to the customer, 'return' = the waybill that brings a refused parcel back
-- Safe to run twice.

create table if not exists public.econt_money (
  shipment_number   text primary key,
  order_id          bigint references public.orders(id) on delete set null,
  kind              text not null default 'out',
  parent_number     text,
  short_status      text,
  send_at           timestamptz,
  delivered_at      timestamptz,
  cod_collected     numeric,
  cod_collected_at  timestamptz,
  cod_paid          numeric,
  cod_paid_at       timestamptz,
  sender_due        numeric,
  receiver_due      numeric,
  total_price       numeric,
  currency          text,
  final             boolean not null default false,
  fetched_at        timestamptz not null default now()
);

create index if not exists econt_money_order_idx on public.econt_money (order_id);
create index if not exists econt_money_paid_idx on public.econt_money (cod_paid_at);
create index if not exists econt_money_send_idx on public.econt_money (send_at);

alter table public.econt_money enable row level security;
-- No policies: only the service role (server) reads and writes it.
