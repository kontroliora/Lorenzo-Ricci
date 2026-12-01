-- One-off (17.11.2026): three real orders of Любомир Димитров were marked "Фалшива" by mistake.
-- Put them back among the real orders AND mark them "Изпратена" WITHOUT the customer getting any e-mail.
-- Why SQL and not the panel buttons: "Върни" + "Изпрати" would leave ship_email_sent_at empty, and the 30-minute cron
-- (lib/shipment-notify.ts) then e-mails every shipped order that has a tracking number and no ship_email_sent_at.
-- Setting ship_email_sent_at and reminder_sent_at here tells both e-mails "already sent".
--
-- Stock is NOT touched: wallet_inventory was decremented when each order was placed (reserve_wallet_stock) and marking an
-- order fake never put it back, so the three watches + three cardholders are already out of stock. Check step 1 below.
--
-- Run in Supabase -> SQL Editor. Run STEP 1 first and read it, then STEP 2.

-- STEP 1 (read only): current state of the three orders + current stock of their products.
SELECT order_ref, status, excluded_from_stock, tracking_number, ship_email_sent_at, reminder_sent_at, shipped_at,
       (SELECT string_agg(i->>'slug' || ' x' || coalesce(i->>'quantity', i->>'qty', '1'), ', ') FROM jsonb_array_elements(items) i) AS items
FROM orders
WHERE order_ref IN ('LR-RU9QRN4W', 'LR-XU85A3T9', 'LR-HYA8PK6D');

SELECT slug, stock FROM wallet_inventory
WHERE slug IN ('yachting-blue', 'yachting-white', 'golden-eclipse', 'cardholder-marina', 'cardholder-topazio', 'cardholder-bianco')
ORDER BY slug;

-- STEP 2: replace the three 'PUT-ECONT-WAYBILL-HERE' texts with the real Econt waybill numbers
-- (a shipped order must have a tracking number; leave a value as it is only if STEP 1 already shows one for that order).
UPDATE orders o
SET excluded_from_stock = false,
    status              = 'shipped',
    tracking_number     = coalesce(nullif(v.awb, 'PUT-ECONT-WAYBILL-HERE'), o.tracking_number),
    shipped_at          = coalesce(o.shipped_at, now()),
    ship_email_sent_at  = coalesce(o.ship_email_sent_at, now()),
    reminder_sent_at    = coalesce(o.reminder_sent_at, now())
FROM (VALUES
  ('LR-RU9QRN4W', 'PUT-ECONT-WAYBILL-HERE'),
  ('LR-XU85A3T9', 'PUT-ECONT-WAYBILL-HERE'),
  ('LR-HYA8PK6D', 'PUT-ECONT-WAYBILL-HERE')
) AS v(ref, awb)
WHERE o.order_ref = v.ref
  AND o.excluded_from_stock = true
  AND o.status IN ('new', 'confirmed')
  AND coalesce(nullif(v.awb, 'PUT-ECONT-WAYBILL-HERE'), o.tracking_number) IS NOT NULL;

-- STEP 3 (check): all three should show shipped / false / a tracking number / both e-mail columns filled.
SELECT order_ref, status, excluded_from_stock, tracking_number, ship_email_sent_at, reminder_sent_at
FROM orders WHERE order_ref IN ('LR-RU9QRN4W', 'LR-XU85A3T9', 'LR-HYA8PK6D');
