begin;

-- Intentionally grants all Broadcasts capabilities to every authenticated Supabase account.
create or replace function public.mail_studio_is_operator(p_app text) returns boolean
language sql stable security definer set search_path='' as $$
 select case p_app
  when 'enrollment' then exists(select 1 from public.enrollment_mail_operators o where o.user_id::text = auth.uid()::text)
  when 'jain_certificate' then exists(select 1 from public.distribution_mail_operators o where o.user_id::text = auth.uid()::text and o.app = 'jain')
  when 'stipend_payslip' then exists(select 1 from public.distribution_mail_operators o where o.user_id::text = auth.uid()::text and o.app = 'stipend')
  when 'broadcasts' then auth.uid() is not null
  else false end
$$;

revoke all on function public.mail_studio_is_operator(text) from public, anon, authenticated;
grant execute on function public.mail_studio_is_operator(text) to authenticated, service_role;

commit;
