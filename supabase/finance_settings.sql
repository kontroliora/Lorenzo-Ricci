-- ============================================================================
-- finance_settings.sql — Tax settings (owner only) + unit_cost on products.
-- Creates finance_settings (single-row config table) and adds unit_cost to
-- wallet_inventory so each product can have an explicit cost of goods.
--
-- RLS: only the owner reads/writes finance_settings.
-- unit_cost on wallet_inventory is read by the service role (panel server code).
-- Idempotent, re-runnable.
-- ============================================================================

-- ── Tax / COGS settings (one row for the whole shop) ─────────────────────────

CREATE TABLE IF NOT EXISTS finance_settings (
  id                        bool    PRIMARY KEY DEFAULT true CHECK (id = true),
  vat_registered            bool    NOT NULL DEFAULT true,
  vat_registration_date     date,
  vat_rate                  numeric NOT NULL DEFAULT 20,
  corporate_tax_rate        numeric NOT NULL DEFAULT 10,
  dividend_tax_rate         numeric NOT NULL DEFAULT 5,
  default_cost_watches      numeric,
  default_cost_jewellery    numeric,
  default_cost_wallets      numeric,
  default_cost_cardholders  numeric,
  default_cost_bags         numeric,
  updated_at                timestamptz DEFAULT now()
);

-- Seed factory defaults (watches €10, jewellery €3, cardholders €6)
INSERT INTO finance_settings (
  id, default_cost_watches, default_cost_jewellery, default_cost_cardholders
) VALUES (true, 10, 3, 6)
ON CONFLICT (id) DO NOTHING;

-- RLS: owner only
ALTER TABLE finance_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner_read_finance_settings"  ON finance_settings;
DROP POLICY IF EXISTS "owner_write_finance_settings" ON finance_settings;

CREATE POLICY "owner_read_finance_settings"  ON finance_settings
  FOR SELECT TO authenticated USING (is_owner());

CREATE POLICY "owner_write_finance_settings" ON finance_settings
  FOR ALL    TO authenticated
  USING (is_owner()) WITH CHECK (is_owner());

-- Service role (panel server code uses supabaseAdmin / adminDb) must also read/write
GRANT SELECT, INSERT, UPDATE ON finance_settings TO service_role;

-- ── unit_cost on wallet_inventory ─────────────────────────────────────────────
-- Nullable: NULL means "use the category default from finance_settings". EUR.

ALTER TABLE wallet_inventory ADD COLUMN IF NOT EXISTS unit_cost numeric;
