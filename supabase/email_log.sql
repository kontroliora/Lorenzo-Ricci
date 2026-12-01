-- ============================================================================
-- email_log (audit 02.12.2026): one row per customer e-mail, starting with the "Потвърдете поръчката си" e-mail
-- (lib/confirm-request.ts, kind 'confirm_request'). resend_id = the id Resend returned (look it up in the Resend dashboard).
-- dry_run = true: written by CONFIRM_REQUEST_DRY_RUN=1, nothing was sent. Server only (service role): RLS on, no policies.
-- The past e-mails (orders.confirm_email_sent_at, 18.11-02.12.2026) are copied in once, without a Resend id (it was never stored).
-- Run in: Supabase Dashboard → SQL Editor → paste → Run. Idempotent.
-- ============================================================================

CREATE TABLE IF NOT EXISTS email_log (
  id         bigserial PRIMARY KEY,
  order_id   bigint REFERENCES orders(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  resend_id  text,
  recipient  text,
  dry_run    boolean NOT NULL DEFAULT false,
  sent_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_log_order_idx ON email_log (order_id, kind);
ALTER TABLE email_log ENABLE ROW LEVEL SECURITY;

INSERT INTO email_log (order_id, kind, resend_id, recipient, sent_at)
SELECT o.id, 'confirm_request', NULL, o.email, o.confirm_email_sent_at
  FROM orders o
 WHERE o.confirm_email_sent_at IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM email_log l WHERE l.order_id = o.id AND l.kind = 'confirm_request' AND NOT l.dry_run);
