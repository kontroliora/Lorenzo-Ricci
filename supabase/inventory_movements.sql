-- Stock history + counted stock (owner, 12.12.2026). Run ONCE in Supabase → SQL Editor (project xefgrsgijjrmctzezosg). Safe to re-run.
--
--   inventory_movements   one row per product per stock change: delta, stock before / after, reason, order, who, when.
--   reserve_wallet_stock  same all-or-nothing reservation as before (row locks, in a fixed slug order = no deadlocks) + history rows.
--   restock_wallet_stock  same give-back as before + history rows.
--   inventory_note        a history row with NO stock change ("Брак": the returned piece is not put back).
--   inventory_set_count   Инвентар: the owner types what is ON THE SHELF; stock = counted - units held by open orders that have not
--                         left yet (new / confirmed / pending_payment, parcels not shipped) - units reserved a moment ago by an order
--                         that is still being saved. One transaction under the product's row lock.
--   trigger               any OTHER change of wallet_inventory.stock (SQL editor, an old build) is written too, as "direct".
--   columns               wallet_inventory.counted / counted_at / counted_by (the last count);
--                         orders.return_received_at, order_shipments.return_received_at (Econt has the return back: "чака проверка"),
--                         order_shipments.return_decision (shelf / scrap).
--   inventory_count_drafts  Деивид's counting sheet (phone): saved there, applied by the owner from Инвентар.
--
-- The old one-argument calls keep working (the new arguments have defaults), so the site works before AND after this runs.

BEGIN;

CREATE TABLE IF NOT EXISTS inventory_movements (
  id            bigserial PRIMARY KEY,
  created_at    timestamptz NOT NULL DEFAULT now(),
  slug          text        NOT NULL,
  delta         integer     NOT NULL,
  stock_before  integer,
  stock_after   integer,
  reason        text        NOT NULL,
  order_ref     text,
  actor         text,
  counted       integer,
  reserved      integer,
  note          text
);
CREATE INDEX IF NOT EXISTS inventory_movements_slug_idx ON inventory_movements (slug, created_at DESC);
CREATE INDEX IF NOT EXISTS inventory_movements_ref_idx  ON inventory_movements (order_ref);
CREATE INDEX IF NOT EXISTS inventory_movements_at_idx   ON inventory_movements (created_at DESC);
ALTER TABLE inventory_movements ENABLE ROW LEVEL SECURITY;   -- no policies: only the server key reads / writes it
REVOKE ALL ON inventory_movements FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS inventory_count_drafts (
  id          bigserial PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  slug        text        NOT NULL,
  counted     integer     NOT NULL CHECK (counted >= 0),
  counted_by  text,
  applied_at  timestamptz,
  applied_by  text
);
CREATE INDEX IF NOT EXISTS inventory_count_drafts_slug_idx ON inventory_count_drafts (slug, created_at DESC);
ALTER TABLE inventory_count_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON inventory_count_drafts FROM anon, authenticated;

ALTER TABLE wallet_inventory ADD COLUMN IF NOT EXISTS counted    integer;
ALTER TABLE wallet_inventory ADD COLUMN IF NOT EXISTS counted_at timestamptz;
ALTER TABLE wallet_inventory ADD COLUMN IF NOT EXISTS counted_by text;
ALTER TABLE orders           ADD COLUMN IF NOT EXISTS return_received_at timestamptz;
ALTER TABLE order_shipments  ADD COLUMN IF NOT EXISTS return_received_at timestamptz;
ALTER TABLE order_shipments  ADD COLUMN IF NOT EXISTS return_decision text;   -- shelf | scrap (the order's own is restocked_source)

-- ── the safety net: a stock change that did not come through the functions below ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION inventory_log_direct() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE(current_setting('lr.stock_logged', true), '') <> '1' AND NEW.stock IS DISTINCT FROM OLD.stock THEN
    INSERT INTO inventory_movements (slug, delta, stock_before, stock_after, reason, actor)
    VALUES (NEW.slug, COALESCE(NEW.stock, 0) - COALESCE(OLD.stock, 0), OLD.stock, NEW.stock, 'direct', current_user);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wallet_inventory_log_direct ON wallet_inventory;
CREATE TRIGGER wallet_inventory_log_direct AFTER UPDATE OF stock ON wallet_inventory
  FOR EACH ROW EXECUTE FUNCTION inventory_log_direct();

-- merged per slug (a slug twice in one call counts once with the sum), sorted = the same lock order everywhere
CREATE OR REPLACE FUNCTION inventory_lines(p_items jsonb) RETURNS TABLE (slug text, qty integer)
LANGUAGE sql IMMUTABLE AS $$
  SELECT t.value->>'slug' AS slug, SUM(GREATEST(1, COALESCE((t.value->>'qty')::int, 1)))::int AS qty
  FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) AS t(value)
  WHERE COALESCE(t.value->>'slug', '') <> ''
  GROUP BY 1 ORDER BY 1
$$;

DROP FUNCTION IF EXISTS reserve_wallet_stock(jsonb);
CREATE OR REPLACE FUNCTION reserve_wallet_stock(
  p_items jsonb, p_reason text DEFAULT 'order', p_order_ref text DEFAULT NULL, p_actor text DEFAULT NULL, p_note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r         record;
  v_stock   int;
  v_after   int;
  shortfall jsonb := '[]'::jsonb;
BEGIN
  PERFORM set_config('lr.stock_logged', '1', true);
  FOR r IN SELECT * FROM inventory_lines(p_items) LOOP
    SELECT stock INTO v_stock FROM wallet_inventory WHERE slug = r.slug FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;                -- not tracked: sold without a cap, as before
    IF v_stock < r.qty THEN
      shortfall := shortfall || jsonb_build_object('slug', r.slug, 'available', v_stock, 'requested', r.qty);
    END IF;
  END LOOP;
  IF jsonb_array_length(shortfall) > 0 THEN
    PERFORM set_config('lr.stock_logged', '', true);
    RETURN jsonb_build_object('ok', false, 'shortfall', shortfall);
  END IF;
  FOR r IN SELECT * FROM inventory_lines(p_items) LOOP
    UPDATE wallet_inventory SET stock = stock - r.qty, updated_at = now() WHERE slug = r.slug RETURNING stock INTO v_after;
    IF FOUND THEN
      INSERT INTO inventory_movements (slug, delta, stock_before, stock_after, reason, order_ref, actor, note)
      VALUES (r.slug, -r.qty, v_after + r.qty, v_after, COALESCE(p_reason, 'order'), p_order_ref, p_actor, p_note);
    END IF;
  END LOOP;
  PERFORM set_config('lr.stock_logged', '', true);
  RETURN jsonb_build_object('ok', true);
END $$;

DROP FUNCTION IF EXISTS restock_wallet_stock(jsonb);
CREATE OR REPLACE FUNCTION restock_wallet_stock(
  p_items jsonb, p_reason text DEFAULT 'restock', p_order_ref text DEFAULT NULL, p_actor text DEFAULT NULL, p_note text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r       record;
  v_after int;
BEGIN
  PERFORM set_config('lr.stock_logged', '1', true);
  FOR r IN SELECT * FROM inventory_lines(p_items) LOOP
    UPDATE wallet_inventory SET stock = stock + r.qty, updated_at = now() WHERE slug = r.slug RETURNING stock INTO v_after;
    IF FOUND THEN
      INSERT INTO inventory_movements (slug, delta, stock_before, stock_after, reason, order_ref, actor, note)
      VALUES (r.slug, r.qty, v_after - r.qty, v_after, COALESCE(p_reason, 'restock'), p_order_ref, p_actor, p_note);
    END IF;
  END LOOP;
  PERFORM set_config('lr.stock_logged', '', true);
END $$;

CREATE OR REPLACE FUNCTION inventory_note(
  p_items jsonb, p_reason text, p_order_ref text DEFAULT NULL, p_actor text DEFAULT NULL, p_note text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO inventory_movements (slug, delta, stock_before, stock_after, reason, order_ref, actor, note)
  SELECT l.slug, 0, w.stock, w.stock, p_reason, p_order_ref, p_actor,
         COALESCE(p_note, '') || CASE WHEN l.qty > 1 THEN ' ×' || l.qty ELSE '' END
  FROM inventory_lines(p_items) l LEFT JOIN wallet_inventory w ON w.slug = l.slug;
END $$;

-- Units of one product held by orders that have NOT left the warehouse: new / confirmed / pending_payment. An order split in parcels
-- counts only its parcels still waiting (status pending); a line taken at 0 in a hand-made order (stock_reserved false /
-- stock_reserved_qty) counts only what it really took. Plus units reserved in the last 5 minutes by an order not saved yet.
CREATE OR REPLACE FUNCTION inventory_reserved(p_slug text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH open_orders AS (
    SELECT o.id, o.items FROM orders o WHERE o.status::text IN ('new', 'confirmed', 'pending_payment')
  ),
  lines AS (
    -- orders with parcels: the waiting parcels' lines
    SELECT it.value AS line FROM open_orders o
      JOIN order_shipments s ON s.order_id = o.id AND s.status = 'pending'
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.items, '[]'::jsonb)) AS it(value)
    UNION ALL
    -- orders without parcels: the order's lines
    SELECT it.value FROM open_orders o
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(o.items, '[]'::jsonb)) AS it(value)
      WHERE NOT EXISTS (SELECT 1 FROM order_shipments s WHERE s.order_id = o.id)
  ),
  held AS (
    SELECT COALESCE(SUM(
      CASE
        WHEN line ? 'stock_reserved_qty' AND line->>'stock_reserved_qty' IS NOT NULL
          THEN LEAST(GREATEST(1, COALESCE((line->>'quantity')::int, (line->>'qty')::int, 1)), GREATEST(0, (line->>'stock_reserved_qty')::int))
        WHEN line->>'stock_reserved' = 'false' THEN 0
        ELSE GREATEST(1, COALESCE((line->>'quantity')::int, (line->>'qty')::int, 1))
      END), 0)::int AS n
    FROM lines WHERE line->>'slug' = p_slug
  ),
  in_flight AS (
    SELECT COALESCE(SUM(GREATEST(0, -net)), 0)::int AS n FROM (
      SELECT m.order_ref, SUM(m.delta) AS net FROM inventory_movements m
      WHERE m.slug = p_slug AND m.order_ref IS NOT NULL AND m.created_at > now() - interval '5 minutes'
        AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.order_ref = m.order_ref)
      GROUP BY m.order_ref
    ) x
  )
  SELECT (SELECT n FROM held) + (SELECT n FROM in_flight)
$$;

CREATE OR REPLACE FUNCTION inventory_set_count(p_slug text, p_counted int, p_actor text DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_before   int;
  v_reserved int;
  v_after    int;
BEGIN
  IF p_counted IS NULL OR p_counted < 0 THEN RAISE EXCEPTION 'counted must be >= 0'; END IF;
  INSERT INTO wallet_inventory (slug, stock) VALUES (p_slug, 0) ON CONFLICT (slug) DO NOTHING;
  -- the product's row lock first: a checkout reserving this product waits until the count is written (and the other way round)
  SELECT stock INTO v_before FROM wallet_inventory WHERE slug = p_slug FOR UPDATE;
  v_reserved := inventory_reserved(p_slug);
  v_after := GREATEST(p_counted - v_reserved, 0);
  PERFORM set_config('lr.stock_logged', '1', true);
  UPDATE wallet_inventory SET stock = v_after, counted = p_counted, counted_at = now(), counted_by = p_actor, updated_at = now()
    WHERE slug = p_slug;
  INSERT INTO inventory_movements (slug, delta, stock_before, stock_after, reason, actor, counted, reserved, note)
  VALUES (p_slug, v_after - v_before, v_before, v_after, 'count', p_actor, p_counted, v_reserved, p_note);
  PERFORM set_config('lr.stock_logged', '', true);
  RETURN jsonb_build_object('slug', p_slug, 'counted', p_counted, 'reserved', v_reserved, 'before', v_before, 'after', v_after,
                            'short', GREATEST(v_reserved - p_counted, 0));
END $$;

-- Only the server (and the signed-in panel, as the old functions) may run them; never the public key.
REVOKE ALL ON FUNCTION reserve_wallet_stock(jsonb, text, text, text, text) FROM public, anon;
REVOKE ALL ON FUNCTION restock_wallet_stock(jsonb, text, text, text, text) FROM public, anon;
REVOKE ALL ON FUNCTION inventory_note(jsonb, text, text, text, text)        FROM public, anon;
REVOKE ALL ON FUNCTION inventory_set_count(text, int, text, text)            FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION inventory_reserved(text)                              FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_wallet_stock(jsonb, text, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION restock_wallet_stock(jsonb, text, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION inventory_note(jsonb, text, text, text, text)        TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION inventory_set_count(text, int, text, text)            TO service_role;
GRANT EXECUTE ON FUNCTION inventory_reserved(text)                              TO service_role;

COMMIT;

-- Check: the functions and who may run them
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can, has_function_privilege('service_role', p.oid, 'EXECUTE') AS server_can
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('reserve_wallet_stock', 'restock_wallet_stock', 'inventory_note', 'inventory_set_count', 'inventory_reserved')
ORDER BY 1;
