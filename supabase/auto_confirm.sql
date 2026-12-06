-- ============================================================================
-- Авто-потвърждение на поръчки (owner, 07.12.2026). Run once in Supabase -> SQL Editor. Idempotent.
-- Only ADDS columns + one index: no existing row is changed (no backfill - orders before AUTO_CONFIRM_START stay as they are).
--
--  risk_reports_count   Nekorekten.com reports for the order's phone at the time of the order (0 = clean)
--  risk_check_status    'ok' (answered) | 'failed' (error / timeout / no key)
--  risk_checked_at      when that answer was taken
--  auto_confirm_state   NULL  = not evaluated (an order before AUTO_CONFIRM_START, or not yet)
--                       'checking' = the Nekorekten check has not answered yet (retried by the cron for 30 min)
--                       'pending'  = all conditions met, waits until auto_confirm_at, then the cron confirms it
--                       'skipped'  = goes to the manual call list, auto_confirm_skip_reason says why
--                       'stopped'  = someone pressed "Спри авто" (manual call list)
--                       'done'     = confirmed by the system (auto_confirm_at = when)
--  auto_confirm_at      'pending': when it will be confirmed; 'done': when it was
--  auto_confirm_skip_reason  the reason shown in the panel ("Ръчно – ...")
-- ============================================================================

ALTER TABLE orders ADD COLUMN IF NOT EXISTS risk_reports_count integer;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS risk_check_status text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS risk_checked_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS auto_confirm_state text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS auto_confirm_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS auto_confirm_skip_reason text;

-- the cron reads only the few open ones
CREATE INDEX IF NOT EXISTS orders_auto_confirm_open_idx ON orders (auto_confirm_at)
  WHERE auto_confirm_state IN ('pending', 'checking');

-- check
SELECT column_name FROM information_schema.columns
WHERE table_name = 'orders' AND column_name IN
  ('risk_reports_count', 'risk_check_status', 'risk_checked_at', 'auto_confirm_state', 'auto_confirm_at', 'auto_confirm_skip_reason');
