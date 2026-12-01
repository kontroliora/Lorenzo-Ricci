-- ============================================================================
-- finance_settings.sql — Finance settings (owner only) + unit_cost on products.
--
-- 1. finance_settings: ONE row with the tax rates, the default cost of goods per category and the per-parcel / payment
--    costs the "Печалба преди данък" block on the Оборот tab subtracts (Econt, returns, Stripe fallback).
-- 2. wallet_inventory.unit_cost: the cost price of one product (EUR); NULL = the category default from finance_settings.
--
-- RLS: only the owner reads/writes finance_settings (is_owner(), supabase/orders_call_center.sql). The panel's server code
-- reads it with the service role. Nothing customer-facing reads either of them.
-- Safe to run more than once (IF NOT EXISTS / ON CONFLICT DO NOTHING / DROP POLICY IF EXISTS). Does not change any order.
-- ============================================================================

-- ── 1. finance_settings (one row for the whole shop) ─────────────────────────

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

-- Parcel and payment costs (02.12.2026). Added with ALTER so a table created by an earlier version of this file gets them too.
ALTER TABLE finance_settings ADD COLUMN IF NOT EXISTS econt_cost_per_parcel   numeric;              -- € Econt charges per delivered parcel
ALTER TABLE finance_settings ADD COLUMN IF NOT EXISTS econt_cod_fee_percent   numeric;              -- % of a cash-on-delivery amount
ALTER TABLE finance_settings ADD COLUMN IF NOT EXISTS return_cost_per_parcel  numeric DEFAULT 10;   -- € returned/refused parcel, out + back
ALTER TABLE finance_settings ADD COLUMN IF NOT EXISTS stripe_fee_percent      numeric;              -- fallback when Stripe cannot be read
ALTER TABLE finance_settings ADD COLUMN IF NOT EXISTS stripe_fee_fixed        numeric;              -- € per card payment, fallback

-- The starting row: watches €10, jewellery €3, cardholders €6, a returned parcel €10 (same as the ROAS tab). Econt and
-- Stripe stay empty until the owner enters them (Stripe is read from the Stripe API anyway). Never overwrites a saved row.
INSERT INTO finance_settings (id, default_cost_watches, default_cost_jewellery, default_cost_cardholders, return_cost_per_parcel)
VALUES (true, 10, 3, 6, 10)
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

-- Service role (the panel's server code: supabaseAdmin / adminDb) reads and writes it.
GRANT SELECT, INSERT, UPDATE ON finance_settings TO service_role;

-- ── 2. unit_cost on wallet_inventory ─────────────────────────────────────────
-- Nullable: NULL = "use the category default from finance_settings". EUR. Adding a nullable column changes no stock value.

ALTER TABLE wallet_inventory ADD COLUMN IF NOT EXISTS unit_cost numeric;

-- Make the API see the new table / column at once (otherwise PostgREST may answer "not in the schema cache" for a minute).
NOTIFY pgrst, 'reload schema';
