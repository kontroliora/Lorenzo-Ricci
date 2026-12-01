-- ============================================================================
-- Акаунтът на Деивид в админ панела (owner, 02.12.2026). Run AFTER supabase/staff_groups.sql and AFTER the deploy.
--
-- STEP 1 (Supabase Dashboard, not SQL): Authentication -> Users -> "Add user" -> "Create new user"
--          Email: dejvidvisev99@gmail.com · Password: the one you give him in person · tick "Auto Confirm User".
--          ("Create new user", NOT "Send invitation": no e-mail goes to him.)
-- STEP 2: run this. It gives that user the panel role: Поръчки + За пращане днес, his group only.
--
-- From that moment: his old /partner sign-in sends him to /lr-panel-v8m3q/login, and the "Отвори поръчката" button of his e-mails
-- opens the panel (lib/partner/main-panel.ts). Keep his row in the ПАРТНЬОР tab switched ON: his order / cancel e-mails and his bell
-- still go to the partners on that list.
-- ============================================================================

INSERT INTO admin_users (user_id, role, ship_group)
SELECT id, 'fulfillment', 'womens_jewelry' FROM auth.users WHERE lower(email) = 'dejvidvisev99@gmail.com'
ON CONFLICT (user_id) DO UPDATE SET role = 'fulfillment', ship_group = 'womens_jewelry';

-- check: must show one row  dejvidvisev99@gmail.com | fulfillment | womens_jewelry
SELECT u.email, a.role, a.ship_group FROM admin_users a JOIN auth.users u ON u.id = a.user_id WHERE lower(u.email) = 'dejvidvisev99@gmail.com';
