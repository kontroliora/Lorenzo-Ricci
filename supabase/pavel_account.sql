-- ============================================================================
-- Акаунтът на Павел в админ панела (owner, 03.12.2026). Role 'employee': every order of both groups on Поръчки (calls,
-- confirm, Не вдига, Отказва, labels / tracking); "За пращане днес" shows the Княжево group only (only the owner switches groups);
-- Инвентар read-only (changes are owner-only). NOT the owner's pages (Оборот, Финанси, ROAS / реклами, Трафик,
-- Партньор, Пратки / Пазач, Ревюта, Waitlist) and NOT "маркирай като фалшива". From now on every action of his is written
-- with HIS e-mail, so the history shows him, not the owner.
--
-- STEP 1 (Supabase Dashboard, not SQL): Authentication -> Users -> "Add user" -> "Create new user"
--          Email: <PAVEL_EMAIL> · Password: the one you give him in person · tick "Auto Confirm User".
--          ("Create new user", NOT "Send invitation": no e-mail goes to him.)
-- STEP 2: replace <PAVEL_EMAIL> below (2 places) with the same e-mail, then run this in SQL Editor.
-- STEP 3: he signs in at https://www.lorenzo-ricci.com/lr-panel-v8m3q/login with that e-mail + password. Stop using the owner login
--          (sodolos3) on his devices: sign it out there.
-- ============================================================================

INSERT INTO admin_users (user_id, role, ship_group)
SELECT id, 'employee', NULL FROM auth.users WHERE lower(email) = lower('<PAVEL_EMAIL>')
ON CONFLICT (user_id) DO UPDATE SET role = 'employee', ship_group = NULL;

-- check: must show one row  <his e-mail> | employee | (null)
SELECT u.email, a.role, a.ship_group FROM admin_users a JOIN auth.users u ON u.id = a.user_id ORDER BY a.role, u.email;
