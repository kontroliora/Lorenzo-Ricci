-- ============================================================================
-- Пратки на поръчка (owner, 01.12.2026). Safe to run more than once. Project: xefgrsgijjrmctzezosg (PRODUCTION) - check the ref.
--
-- An order is shipped as ONE or TWO parcels (lib/shipment-split.ts):
--   ship_group 'partner'     = Деивид, Еконт Ракитово 4640: the lines of the NEW women's collection (gifts of it included)
--   ship_group 'fulfillment' = Коко,   Еконт Княжево 1164: everything else (watches, leather, cardholders, the old jewellery line)
-- A mixed order = two rows. Each parcel has its own lines, its own cash-on-delivery amount (the €5 delivery is on Коко's), its own
-- Econt label, tracking number, status and dates. The ORDER becomes 'shipped' only when every parcel of it is shipped (the app does it).
--
-- Back-fill: every existing order that has left the "to do" stage (shipped / completed / returned / cancelled / labelled) gets ONE
-- parcel that copies what the order already has, so nothing that happened is re-split. Open orders (new / confirmed, no label yet)
-- get no row here: the app creates their parcel(s) - one, or two when mixed - the first time it needs them (ensureShipments).
-- Nothing on `orders` is changed or dropped: every screen that reads orders keeps working.
-- ============================================================================

CREATE TABLE IF NOT EXISTS order_shipments (
  id                      bigserial PRIMARY KEY,
  order_id                bigint      NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  ship_group              text        NOT NULL CHECK (ship_group IN ('partner','fulfillment')),
  items                   jsonb       NOT NULL DEFAULT '[]'::jsonb,   -- this parcel's lines (a copy of the order's lines)
  goods_amount            numeric(10,2) NOT NULL DEFAULT 0,            -- value of its lines after their discounts
  shipping_amount         numeric(10,2) NOT NULL DEFAULT 0,            -- the delivery fee it carries (€5 on Коко's parcel, 0 on the other)
  cod_amount              numeric(10,2) NOT NULL DEFAULT 0,            -- to collect on delivery (0 when paid by card)
  mixed                   boolean     NOT NULL DEFAULT false,          -- the order has a second parcel
  status                  text        NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending','shipped','delivered','cancelled','returning','returned','restocked')),
  return_kind             text,                                         -- 'uncollected' | 'refused' | ... (per parcel)
  econt_shipment_number   text,
  econt_label_pdf_url     text,
  econt_label_status      text        NOT NULL DEFAULT 'none'
                          CHECK (econt_label_status IN ('none','pending','created','error','cancelled')),
  econt_label_error       text,
  econt_label_created_at  timestamptz,
  econt_label_account     text,
  tracking_number         text,
  printed_at              timestamptz,                                  -- its label went into a printed PDF ("Принтирай")
  handed_over_at          timestamptz,                                  -- "Пакетирано и предадено"
  shipped_at              timestamptz,                                  -- Econt accepted it (or handed over)
  delivered_at            timestamptz,
  ship_email_sent_at      timestamptz,                                  -- Email 1 (приета от Еконт), per parcel
  uncollected_email_sent_at timestamptz,                                -- Email 2 (непотърсена), per parcel
  restocked_at            timestamptz,                                  -- its lines went back to stock (cancel / return of THIS parcel)
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, ship_group)
);
-- (re-run on a table made by an earlier draft of this file)
ALTER TABLE order_shipments ADD COLUMN IF NOT EXISTS printed_at timestamptz;
CREATE INDEX IF NOT EXISTS order_shipments_order_idx  ON order_shipments (order_id);
CREATE INDEX IF NOT EXISTS order_shipments_group_idx  ON order_shipments (ship_group, status);
CREATE INDEX IF NOT EXISTS order_shipments_label_idx  ON order_shipments (econt_label_status);
CREATE UNIQUE INDEX IF NOT EXISTS order_shipments_awb_uq ON order_shipments (econt_shipment_number) WHERE econt_shipment_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS order_shipments_tracking_idx ON order_shipments (tracking_number) WHERE tracking_number IS NOT NULL;

-- Only the server (service role, after its role check) reads / writes it; the browser never does.
ALTER TABLE order_shipments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON order_shipments FROM anon, authenticated;

CREATE OR REPLACE FUNCTION order_shipments_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END; $$;
DROP TRIGGER IF EXISTS trg_order_shipments_touch ON order_shipments;
CREATE TRIGGER trg_order_shipments_touch BEFORE UPDATE ON order_shipments FOR EACH ROW EXECUTE FUNCTION order_shipments_touch();

-- History: a parcel's label / status change is a row in order_status_log with WHO (lr_actor_uid(): the admin of x-lr-actor).
CREATE OR REPLACE FUNCTION log_order_shipment_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid   uuid := lr_actor_uid();
  v_email text := (SELECT email FROM auth.users WHERE id = v_uid);
  v_part  text := CASE NEW.ship_group WHEN 'partner' THEN 'пратка Деивид' ELSE 'пратка Коко' END;
  v_text  text;
BEGIN
  IF NEW.econt_label_status IS DISTINCT FROM OLD.econt_label_status AND NEW.econt_label_status <> 'pending' THEN
    v_text := CASE NEW.econt_label_status
      WHEN 'created'   THEN 'създадена № ' || COALESCE(NEW.econt_shipment_number, '')
      WHEN 'error'     THEN 'грешка: ' || left(COALESCE(NEW.econt_label_error, ''), 300)
      WHEN 'cancelled' THEN 'анулирана № ' || COALESCE(OLD.econt_shipment_number, NEW.econt_shipment_number, '')
      ELSE NEW.econt_label_status END;
    INSERT INTO order_status_log (order_id, old_status, new_status, changed_by, changed_by_email, change_number)
    VALUES (NEW.order_id, 'товарителница · ' || v_part, v_text, v_uid, v_email, (SELECT COUNT(*) + 1 FROM order_status_log WHERE order_id = NEW.order_id));
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO order_status_log (order_id, old_status, new_status, changed_by, changed_by_email, change_number)
    VALUES (NEW.order_id, v_part, OLD.status || ' → ' || NEW.status, v_uid, v_email, (SELECT COUNT(*) + 1 FROM order_status_log WHERE order_id = NEW.order_id));
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_log_order_shipment ON order_shipments;
CREATE TRIGGER trg_log_order_shipment AFTER UPDATE ON order_shipments FOR EACH ROW EXECUTE FUNCTION log_order_shipment_change();

-- ---------- Коко's new-order e-mail (lib/koko/email.ts, env KOKO_NOTIFY_EMAIL): the ONE "already told Коко" flag ----------
-- notifyKoko claims it (NULL -> now) before sending, so an order gets at most one e-mail to him. The column is new (nothing in main
-- has it); existing orders are marked as already told, so running this never re-sends anything.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'koko_email_sent_at') THEN
    ALTER TABLE orders ADD COLUMN koko_email_sent_at timestamptz;
    UPDATE orders SET koko_email_sent_at = now();
  END IF;
END $$;

-- ---------- back-fill: ONE parcel per order that is past the "to do" stage ----------
-- Group: 'partner' when every line is of the new collection (same rule as the app; the slugs come from the order lines),
-- else 'fulfillment'. Amounts: the whole order (cod 0 when paid by card).
WITH coll AS (SELECT unnest(ARRAY[
  -- NEW_COLLECTION_SLUGS (lib/new-collection.ts) at the time of writing; the app is the source of truth for new orders
  'necklace-verdis-gold', 'necklace-verdis-silver', 'bracelet-verdis-gold', 'bracelet-verdis-silver', 'necklace-noctis-gold', 'necklace-noctis-silver', 'bracelet-noctis-gold', 'bracelet-noctis-silver', 'necklace-lumen-gold', 'necklace-lumen-silver', 'bracelet-lumen-gold', 'bracelet-lumen-silver', 'bracelet-linea-gold', 'bracelet-linea-silver', 'bracelet-solaris-gold', 'bracelet-solaris-silver', 'bracelet-spira-gold', 'bracelet-spira-silver'
]) AS slug)
INSERT INTO order_shipments (order_id, ship_group, items, goods_amount, shipping_amount, cod_amount, mixed, status, return_kind,
  econt_shipment_number, econt_label_pdf_url, econt_label_status, econt_label_error, econt_label_created_at, econt_label_account,
  tracking_number, shipped_at, restocked_at)
SELECT o.id,
  CASE WHEN jsonb_array_length(COALESCE(o.items, '[]'::jsonb)) > 0
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(o.items) l WHERE NOT ((l->>'slug') IN (SELECT slug FROM coll)))
        AND COALESCE(o.source_site, 'lorenzo-ricci') <> 'chronobg'
       THEN 'partner' ELSE 'fulfillment' END,
  COALESCE(o.items, '[]'::jsonb),
  GREATEST(0, COALESCE(o.total, 0) - COALESCE(o.shipping_cost, 0)),
  COALESCE(o.shipping_cost, 0),
  CASE WHEN o.payment_method = 'card' AND o.payment_status IN ('paid','refunded','partially_refunded') THEN 0 ELSE COALESCE(o.total, 0) END,
  false,
  CASE
    WHEN o.status = 'cancelled' THEN 'cancelled'
    WHEN o.status IN ('returning') THEN 'returning'
    WHEN o.status IN ('returned') THEN 'returned'
    WHEN o.status IN ('restocked') THEN 'restocked'
    WHEN o.status = 'completed' THEN 'delivered'
    WHEN o.status = 'shipped' THEN 'shipped'
    ELSE 'pending' END,
  o.return_kind,
  o.econt_shipment_number, o.econt_label_pdf_url, COALESCE(o.econt_label_status, 'none'), o.econt_label_error, o.econt_label_created_at, o.econt_label_account,
  o.tracking_number,
  CASE WHEN o.status IN ('shipped','completed','returning','returned','restocked') THEN COALESCE(o.shipped_at, o.updated_at) END,
  o.restocked_at
FROM orders o
WHERE (o.status IN ('shipped','completed','returning','returned','restocked','cancelled')
       OR COALESCE(o.econt_label_status, 'none') <> 'none'
       OR o.tracking_number IS NOT NULL)
  AND o.status <> 'pending_payment'
ON CONFLICT (order_id, ship_group) DO NOTHING;

-- ---------- check ------------------------------------------------------------
SELECT ship_group, status, count(*) FROM order_shipments GROUP BY 1, 2 ORDER BY 1, 2;
