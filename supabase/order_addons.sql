-- ============================================================================
-- Post-purchase add-ons (owner, 01.12.2026): "Добави към поръчката си" on the thank-you screen (lib/post-purchase.ts).
-- Additive, safe to run more than once. Project: xefgrsgijjrmctzezosg (PRODUCTION) - check the ref in the URL before running.
--
-- One row per piece a customer added to their own cash-on-delivery order after placing it: what, at which price, the order
-- total before / after, and the Meta event id of its own Purchase. Written ONLY by /api/order-addon with the service role;
-- no policies = nobody else can read or write it (RLS on). The order itself also gets a line in order_status_log.
--
-- Until this has run, /api/order-addon refuses every addition (it needs the table to log it) and the thank-you screen
-- simply shows "не успяхме да добавим" - nothing is half-done.
-- ============================================================================

CREATE TABLE IF NOT EXISTS order_addons (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id     bigint      NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_ref    text        NOT NULL,
  seq          int         NOT NULL,              -- 1, 2, 3 ... per order: the Meta event id is "<order_ref>-addon-<seq>"
  slug         text        NOT NULL,
  name         text        NOT NULL,
  list_price   numeric(10,2) NOT NULL,            -- the piece's price on the site at that moment
  unit_price   numeric(10,2) NOT NULL,            -- what the customer pays for it (list_price - discount)
  discount_pct numeric(5,2)  NOT NULL,
  old_total    numeric(10,2) NOT NULL,            -- orders.total (cash on delivery) before ...
  new_total    numeric(10,2) NOT NULL,            -- ... and after
  event_id     text        NOT NULL,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, seq)
);

CREATE INDEX IF NOT EXISTS order_addons_created_idx ON order_addons (created_at DESC);

ALTER TABLE order_addons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON order_addons FROM anon, authenticated;
