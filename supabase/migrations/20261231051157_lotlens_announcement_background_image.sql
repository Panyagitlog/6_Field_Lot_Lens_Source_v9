ALTER TABLE public.lotlens_user_access
  ADD COLUMN IF NOT EXISTS announcement_image_url TEXT;

COMMENT ON COLUMN public.lotlens_user_access.announcement_image_url
IS 'Optional HTTPS Supabase Storage image URL used behind the user announcement';

GRANT SELECT (announcement_image_url)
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
  a.announcement_animation,
  a.announcement_image_url
FROM public.users u
FULL JOIN public.lotlens_user_access a
  ON a.auth_user_id = u.auth_user_id;

REVOKE ALL ON public.lotlens_admin_directory FROM public, anon, authenticated;
GRANT SELECT ON public.lotlens_admin_directory TO service_role;
