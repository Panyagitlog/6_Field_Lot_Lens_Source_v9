ALTER TABLE public.lotlens_user_access
  ADD COLUMN IF NOT EXISTS announcement_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS announcement_title TEXT,
  ADD COLUMN IF NOT EXISTS announcement_body TEXT,
  ADD COLUMN IF NOT EXISTS announcement_animation TEXT NOT NULL DEFAULT 'new-year';

COMMENT ON COLUMN public.lotlens_user_access.announcement_enabled IS 'Whether the Superadmin announcement is shown to this user';
COMMENT ON COLUMN public.lotlens_user_access.announcement_title IS 'Short announcement heading shown on the user home screen';
COMMENT ON COLUMN public.lotlens_user_access.announcement_body IS 'Announcement message shown below the heading';

GRANT SELECT (announcement_enabled, announcement_title, announcement_body, announcement_animation)
  ON public.lotlens_user_access TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON public.lotlens_user_access FROM anon, authenticated;

CREATE OR REPLACE VIEW public.lotlens_admin_directory
WITH (security_invoker = true) AS
SELECT
  COALESCE(u.auth_user_id, a.auth_user_id) AS auth_user_id,
  u.name,
  u.employee_code,
  u.email,
  u.status,
  a.role,
  a.is_active,
  a.allowed_apps,
  a.surprise_apps,
  a.announcement_enabled,
  a.announcement_title,
  a.announcement_body,
  a.announcement_animation
FROM public.users u
FULL JOIN public.lotlens_user_access a
  ON a.auth_user_id = u.auth_user_id;

REVOKE ALL ON public.lotlens_admin_directory FROM public, anon, authenticated;
GRANT SELECT ON public.lotlens_admin_directory TO service_role;
