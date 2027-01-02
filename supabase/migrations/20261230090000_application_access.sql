-- NULL preserves unrestricted access; an empty list allows login only.
alter table public.lotlens_user_access add column if not exists allowed_apps text[];
-- Clients read their own entitlement, but only the admin edge function writes it.
revoke insert, update, delete on public.lotlens_user_access from public, anon, authenticated;
grant select (allowed_apps) on public.lotlens_user_access to authenticated;
