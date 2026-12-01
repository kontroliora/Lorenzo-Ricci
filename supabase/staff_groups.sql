-- ============================================================================
-- Коко и Деивид в админ панела (owner, 02.12.2026). Safe to run more than once. PRODUCTION project: check the ref first.
--
-- admin_users.ship_group = whose orders a fulfillment user works on (lib/staff-scope.ts):
--   'koko'           -> Коко   (Княжево 1164): every order with a parcel of his, MIXED orders included (he calls those)
--   'womens_jewelry' -> Деивид (Ракитово 4640): the orders that are ONLY the new women's collection
-- Both see only Поръчки + За пращане днес, each cut to his group on the server.
-- ============================================================================

-- 1) the column (+ the role 'fulfillment' in the role check, in case the table still has the old owner/employee check)
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS ship_group text;
ALTER TABLE admin_users DROP CONSTRAINT IF EXISTS admin_users_ship_group_check;
ALTER TABLE admin_users ADD CONSTRAINT admin_users_ship_group_check CHECK (ship_group IS NULL OR ship_group IN ('koko', 'womens_jewelry'));
ALTER TABLE admin_users DROP CONSTRAINT IF EXISTS admin_users_role_check;
ALTER TABLE admin_users ADD CONSTRAINT admin_users_role_check CHECK (role IN ('owner', 'employee', 'fulfillment'));

-- 2) Коко = the fulfillment user there is today
UPDATE admin_users SET ship_group = 'koko' WHERE role = 'fulfillment' AND ship_group IS NULL;

-- check: one row per admin, with his group
SELECT u.email, a.role, a.ship_group FROM admin_users a JOIN auth.users u ON u.id = a.user_id ORDER BY a.role, u.email;
