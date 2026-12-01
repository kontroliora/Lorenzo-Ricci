-- ============================================================================
-- Abandoned carts, 02.12.2026: who phoned which cart and what came of it (audit log, like order_status_log for orders).
-- ADDITIVE ONLY: one NEW table, its trigger, its policies. No existing table, column, constraint or policy is changed or dropped.
-- Safe to run more than once. Supabase project xefgrsgijjrmctzezosg (PRODUCTION): Dashboard -> SQL Editor -> paste -> Run.
-- Needs (already live): cart_sessions, admin_users, is_owner(), lr_actor_uid() (rls_lockdown_1_actor.sql).
--
-- "Грешен номер" is stored on the cart as call_state 'declined' (the cart leaves the list the same way); the log keeps 'wrong_number'.
-- Who may do what:
--   * Коко / admins (Supabase users): INSERT only rows with their own user id, never UPDATE / DELETE.
--   * Read: only the owner (is_owner()).
--   * The app writes through the server with the service role (project rule since the RLS lockdown, 09.11.2026), which Postgres
--     does not hold to RLS; for that path the trigger below sets by_uid from lr_actor_uid() (the signed-in admin's id that
--     lib/supabase/admin-db.ts sends), so a panel row can never name someone else. Деивид has no Supabase user: his rows come only
--     from the server after the partner-cookie check and only for carts on his own list (by_uid null, by_who 'партньор').
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.cart_call_log (
  id         bigserial   PRIMARY KEY,
  cart_id    bigint      NOT NULL REFERENCES public.cart_sessions(id) ON DELETE CASCADE,   -- cart_sessions.id is bigint in production
  outcome    text        NOT NULL CHECK (outcome IN ('will_order', 'declined', 'no_answer', 'wrong_number')),
  by_who     text        NOT NULL,                 -- the admin's e-mail, or 'партньор'
  by_uid     uuid,                                 -- the Supabase user (set by the trigger), null for the partner
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cart_call_log_cart_idx ON public.cart_call_log (cart_id, created_at DESC);

-- by_uid / created_at always come from the database, never from the request.
CREATE OR REPLACE FUNCTION public.cart_call_log_stamp() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.by_uid := public.lr_actor_uid();
  NEW.created_at := now();
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'cart_call_log_stamp_trg') THEN
    CREATE TRIGGER cart_call_log_stamp_trg BEFORE INSERT ON public.cart_call_log
      FOR EACH ROW EXECUTE FUNCTION public.cart_call_log_stamp();
  END IF;
END $$;

ALTER TABLE public.cart_call_log ENABLE ROW LEVEL SECURITY;   -- the new table only

-- Logins: insert own rows, owner reads. Nobody else, nothing else (no UPDATE / DELETE policy = never).
REVOKE ALL ON public.cart_call_log FROM anon, authenticated;
GRANT INSERT, SELECT ON public.cart_call_log TO authenticated;
GRANT USAGE ON SEQUENCE public.cart_call_log_id_seq TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cart_call_log' AND policyname = 'cart_call_log_insert_own') THEN
    CREATE POLICY cart_call_log_insert_own ON public.cart_call_log FOR INSERT TO authenticated
      WITH CHECK (by_uid = public.lr_actor_uid() AND EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = public.lr_actor_uid()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cart_call_log' AND policyname = 'cart_call_log_owner_read') THEN
    CREATE POLICY cart_call_log_owner_read ON public.cart_call_log FOR SELECT TO authenticated USING (public.is_owner());
  END IF;
END $$;

-- the API (PostgREST) sees the new table at once
NOTIFY pgrst, 'reload schema';

-- check: table, trigger, 2 policies (expected 1 / 1 / 2)
SELECT (SELECT count(*) FROM information_schema.tables WHERE table_name = 'cart_call_log') AS log_table,
       (SELECT count(*) FROM pg_trigger WHERE tgname = 'cart_call_log_stamp_trg') AS stamp_trigger,
       (SELECT count(*) FROM pg_policies WHERE tablename = 'cart_call_log') AS policies;
