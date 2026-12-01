-- ============================================================================
-- Ревюта: ролята fulfillment (Коко) НЕ модерира и НЕ трие (owner, 01.12.2026). Safe to run more than once.
-- Project: xefgrsgijjrmctzezosg (PRODUCTION) - check the ref. Run AFTER supabase/reviews.sql (it replaces its reviews_admin_all).
--
-- reviews.sql:57-59 let EVERY admin_users row do anything to public.reviews (FOR ALL). Now:
--   owner / employee : everything, as before (read, approve / reject, edit, delete);
--   fulfillment      : nothing (he never works on reviews; the panel hides the tab and the middleware sends him to "За пращане днес").
-- The public read / insert policies are not touched.
-- ============================================================================

DROP POLICY IF EXISTS reviews_admin_all ON public.reviews;
CREATE POLICY reviews_admin_all ON public.reviews FOR ALL TO authenticated
  USING      (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = auth.uid() AND a.role IN ('owner', 'employee')))
  WITH CHECK (EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = auth.uid() AND a.role IN ('owner', 'employee')));

-- ---------- check: expect one row, the qual naming owner / employee ----------
SELECT policyname, cmd, qual FROM pg_policies WHERE tablename = 'reviews' AND policyname = 'reviews_admin_all';
