begin;
alter table public.lotlens_user_access add column if not exists allowed_apps text[];
create or replace view public.lotlens_admin_directory with (security_invoker=true) as
select coalesce(u.auth_user_id,a.auth_user_id) as auth_user_id,
       u.name, u.employee_code, u.email, u.status,
       a.role, a.is_active, a.allowed_apps
from public.users u full join public.lotlens_user_access a
  on a.auth_user_id = u.auth_user_id;
revoke all on public.lotlens_admin_directory from public, anon, authenticated;
grant select on public.lotlens_admin_directory to service_role;
commit;
