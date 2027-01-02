begin;

alter table public.mail_studio_campaigns
 drop constraint mail_studio_campaigns_app_type_check;
alter table public.mail_studio_campaigns
 add constraint mail_studio_campaigns_app_type_check
 check (app_type in ('enrollment','jain_certificate','stipend_payslip','broadcasts'));
alter table public.mail_studio_campaigns
 add column consent_attested_by uuid references auth.users(id),
 add column consent_attested_at timestamptz;
alter table public.mail_studio_recipients
 add column marketing_consent_at timestamptz;

create table public.mail_studio_broadcast_operators (
 user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.mail_studio_broadcast_operators enable row level security;
revoke all on public.mail_studio_broadcast_operators from public, anon, authenticated;
grant select, insert, delete on public.mail_studio_broadcast_operators to service_role;

create table public.mail_studio_broadcast_suppressions (
 email text primary key,
 unsubscribed_at timestamptz not null default now(),
 source_recipient bigint
);
alter table public.mail_studio_broadcast_suppressions enable row level security;
revoke all on public.mail_studio_broadcast_suppressions from public, anon, authenticated;
grant select, insert, update, delete on public.mail_studio_broadcast_suppressions to service_role;

create or replace function public.mail_studio_is_operator(p_app text) returns boolean
language sql stable security definer set search_path='' as $$
 select case p_app
  when 'enrollment' then exists(select 1 from public.enrollment_mail_operators o where o.user_id::text = auth.uid()::text)
  when 'jain_certificate' then exists(select 1 from public.distribution_mail_operators o where o.user_id::text = auth.uid()::text and o.app = 'jain')
  when 'stipend_payslip' then exists(select 1 from public.distribution_mail_operators o where o.user_id::text = auth.uid()::text and o.app = 'stipend')
  when 'broadcasts' then exists(select 1 from public.mail_studio_broadcast_operators o where o.user_id = auth.uid())
  else false end
$$;

create or replace function public.mail_studio_my_apps() returns text[]
language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(a), '{}')
 from unnest(array['enrollment','jain_certificate','stipend_payslip','broadcasts']) a
 where public.mail_studio_is_operator(a)
$$;

create or replace function public.mail_studio_create(p_app text, p_name text, p_subject text, p_body text, p_expected integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare v uuid;
begin
 if p_app = 'broadcasts' then raise exception 'Use the consent confirmation to create a Broadcasts campaign.'; end if;
 if not public.mail_studio_is_operator(p_app) then raise exception 'Your staff account is not authorized for this application.'; end if;
 insert into public.mail_studio_campaigns(app_type, owner, name, subject, body, expected)
 values (p_app, auth.uid(), p_name, p_subject, p_body, p_expected) returning id into v;
 return v;
end $$;

create or replace function public.mail_studio_fix(p_recipient bigint, p_email text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.mail_studio_recipients; c public.mail_studio_campaigns; v text := lower(trim(p_email));
begin
 select * into r from public.mail_studio_recipients where id=p_recipient;
 c := public.mail_studio_own(r.campaign_id);
 select * into r from public.mail_studio_recipients where id=p_recipient for update;
 if r.status not in ('bounced','failed') or c.status not in ('running','paused','completed') then raise exception 'Only bounced or failed letters can be corrected.'; end if;
 if c.app_type='broadcasts' and v<>lower(r.email) then raise exception 'A marketing address cannot be changed without new opt-in.'; end if;
 if v !~ '^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$' then raise exception 'Enter a valid email address.'; end if;
 if exists(select 1 from public.mail_studio_suppressions where email=v) then raise exception 'That address bounced before. Enter a different one.'; end if;
 if c.app_type='broadcasts' and exists(select 1 from public.mail_studio_broadcast_suppressions where email=v) then raise exception 'That address has unsubscribed.'; end if;
 if exists(select 1 from public.mail_studio_recipients where campaign_id=r.campaign_id and id<>r.id and lower(email)=v and status not in ('held','bounced','failed','cancelled')) then raise exception 'Another student in this campaign already uses that email address.'; end if;
 update public.mail_studio_recipients set email=v, status='queued', round=round+1, attempts=0, ambiguous=false, provider_id=null,
  detail='Corrected from '||r.email, first_attempt_at=null, next_attempt_at=now(), sent_at=null, delivered_at=null, updated_at=clock_timestamp() where id=r.id;
 if c.status='completed' then update public.mail_studio_campaigns set status='running', finished_at=null where id=c.id; end if;
end $$;

create function public.mail_studio_broadcast_create(
 p_name text, p_subject text, p_body text, p_expected integer, p_consent_attested boolean
) returns uuid
language plpgsql security definer set search_path='' as $$
declare v uuid;
begin
 if not public.mail_studio_is_operator('broadcasts') then raise exception 'Your staff account is not authorized for Broadcasts.'; end if;
 if p_consent_attested is distinct from true then raise exception 'Confirm that every recipient opted in before creating this campaign.'; end if;
 insert into public.mail_studio_campaigns(app_type, owner, name, subject, body, expected, consent_attested_by, consent_attested_at)
 values ('broadcasts', auth.uid(), p_name, p_subject, p_body, p_expected, auth.uid(), now())
 returning id into v;
 return v;
end $$;

create or replace function public.mail_studio_add(p_campaign uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare c public.mail_studio_campaigns; n integer;
begin
 c := public.mail_studio_own(p_campaign);
 if c.app_type = 'broadcasts' then raise exception 'Use the Broadcasts audience importer.'; end if;
 if c.status <> 'preparing' then raise exception 'This campaign has already started.'; end if;
 if jsonb_array_length(p_rows) > 500 then raise exception 'Too many rows in one request.'; end if;
 if exists (select 1 from jsonb_array_elements(p_rows) r where not coalesce((r->>'held')::boolean, false) and (
   coalesce(r->>'document_path','') not like c.owner::text || '/' || c.id::text || '/%' or coalesce(r->>'sha256','') !~ '^[a-f0-9]{64}$'
   or coalesce(r->>'email','') !~ '^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$' or coalesce(r->>'identifier','') = '')) then
  raise exception 'A row is missing its PDF, fingerprint or email.';
 end if;
 insert into public.mail_studio_recipients(campaign_id,row_no,identifier,student_name,email,fields,file_name,document_path,sha256,size_bytes,status,detail)
 select c.id,(r->>'row_no')::integer,coalesce(r->>'identifier',''),coalesce(r->>'student_name',''),coalesce(r->>'email',''),coalesce(r->'fields','{}'),
  coalesce(r->>'file_name',''),r->>'document_path',r->>'sha256',coalesce((r->>'size_bytes')::integer,0),
  case when coalesce((r->>'held')::boolean,false) or s.email is not null then 'held' else 'queued' end,
  coalesce(r->>'detail', s.reason)
 from jsonb_array_elements(p_rows) r left join public.mail_studio_suppressions s on s.email = lower(r->>'email')
 on conflict (campaign_id,row_no) do nothing;
 get diagnostics n = row_count;
 return n;
end $$;

create function public.mail_studio_broadcast_add(p_campaign uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare c public.mail_studio_campaigns; n integer;
begin
 c := public.mail_studio_own(p_campaign);
 if c.app_type <> 'broadcasts' then raise exception 'This is not a Broadcasts campaign.'; end if;
 if c.status <> 'preparing' then raise exception 'This campaign has already started.'; end if;
 if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Too many rows in one request.'; end if;
 if exists (select 1 from jsonb_array_elements(p_rows) r where coalesce(r->>'row_no','') !~ '^[1-9][0-9]*$') then
  raise exception 'Every contact needs a valid row number.';
 end if;
 with source as (
  select r.value as item from jsonb_array_elements(p_rows) r
 ), normalized as (
  select (item->>'row_no')::integer as row_no,
   lower(trim(coalesce(item->>'email',''))) as email,
   coalesce(nullif(trim(item->>'name'),''), trim(coalesce(item->>'email',''))) as student_name,
   case when jsonb_typeof(item->'fields') = 'object' then item->'fields' else '{}'::jsonb end as fields,
   case when coalesce(item->>'consented_at','') = '' then null else (item->>'consented_at')::timestamptz end as consented_at
  from source
 ), numbered as (
  select normalized.*, row_number() over(partition by email order by row_no) as duplicate_no
  from normalized
 )
 insert into public.mail_studio_recipients(
  campaign_id,row_no,identifier,student_name,email,fields,file_name,document_path,sha256,size_bytes,status,detail,marketing_consent_at
 )
 select c.id,x.row_no,coalesce(nullif(x.email,''),'invalid-row-'||x.row_no),x.student_name,x.email,x.fields,'',null,null,0,
  case when x.consented_at is null
        or x.consented_at > now()
        or x.email !~ '^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$'
        or x.duplicate_no > 1
        or exists(select 1 from public.mail_studio_recipients old where old.campaign_id=c.id and lower(old.email)=x.email and old.status<>'held')
        or exists(select 1 from public.mail_studio_suppressions s0 where s0.email=x.email)
        or exists(select 1 from public.mail_studio_broadcast_suppressions s where s.email=x.email)
       then 'held' else 'queued' end,
  case when x.consented_at is null then 'No recorded opt-in date'
       when x.consented_at > now() then 'Opt-in date is in the future'
       when x.email !~ '^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$' then 'Invalid email address'
       when x.duplicate_no > 1 or exists(select 1 from public.mail_studio_recipients old where old.campaign_id=c.id and lower(old.email)=x.email and old.status<>'held') then 'Duplicate address in this campaign'
       when exists(select 1 from public.mail_studio_suppressions s0 where s0.email=x.email) then 'Previously bounced or complained'
       when exists(select 1 from public.mail_studio_broadcast_suppressions s where s.email=x.email) then 'Previously unsubscribed'
       else null end,
  x.consented_at
 from numbered x
 on conflict (campaign_id,row_no) do nothing;
 get diagnostics n = row_count;
 return n;
end $$;

create function public.mail_studio_broadcast_cancel_suppressed() returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 update public.mail_studio_recipients r set status='cancelled', detail='Address is suppressed', updated_at=clock_timestamp()
 from public.mail_studio_campaigns c
 where c.id=r.campaign_id and c.app_type='broadcasts' and r.status='queued'
  and (
   exists(select 1 from public.mail_studio_broadcast_suppressions s where s.email=lower(r.email))
   or exists(select 1 from public.mail_studio_suppressions s0 where s0.email=lower(r.email))
  );
 get diagnostics n = row_count;
 return n;
end $$;

create function public.mail_studio_broadcast_can_send(p_recipient bigint) returns boolean
language plpgsql security definer set search_path='' as $$
declare allowed boolean; campaign_status text;
begin
 select c.status into campaign_status
 from public.mail_studio_recipients r join public.mail_studio_campaigns c on c.id=r.campaign_id
 where r.id=p_recipient and r.status='sending' and c.app_type='broadcasts';
 if campaign_status is null then return false; end if;
 if campaign_status is distinct from 'running' then
  update public.mail_studio_recipients set
   status=case when campaign_status='stopped' then 'cancelled' else 'queued' end,
   attempts=case when campaign_status='stopped' then attempts else greatest(0,attempts-1) end,
   detail=case when campaign_status='stopped' then 'Campaign stopped before sending' else 'Campaign paused before sending' end,
   lease_until=null, updated_at=clock_timestamp()
  where id=p_recipient and status='sending';
  return false;
 end if;
 select exists(
  select 1 from public.mail_studio_recipients r
  join public.mail_studio_campaigns c on c.id=r.campaign_id
  where r.id=p_recipient and r.status='sending' and c.app_type='broadcasts'
   and r.marketing_consent_at is not null and r.marketing_consent_at<=now()
   and c.consent_attested_by is not null and c.consent_attested_at is not null
   and not exists(select 1 from public.mail_studio_suppressions s0 where s0.email=lower(r.email))
   and not exists(select 1 from public.mail_studio_broadcast_suppressions s where s.email=lower(r.email))
 ) into allowed;
 if not allowed then
  update public.mail_studio_recipients r set status='cancelled', detail='Address is suppressed or consent is not valid', updated_at=clock_timestamp()
  from public.mail_studio_campaigns c
  where r.id=p_recipient and r.status='sending' and r.campaign_id=c.id and c.app_type='broadcasts';
 end if;
 return allowed;
end
$$;

create function public.mail_studio_broadcast_unsubscribe(p_recipient bigint) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_email text;
begin
 select lower(r.email) into v_email
 from public.mail_studio_recipients r join public.mail_studio_campaigns c on c.id=r.campaign_id
 where r.id=p_recipient and c.app_type='broadcasts';
 if v_email is null then return false; end if;
 insert into public.mail_studio_broadcast_suppressions(email,source_recipient)
 values (v_email,p_recipient) on conflict (email) do nothing;
 update public.mail_studio_recipients r set status='cancelled', detail='Unsubscribed before sending', updated_at=clock_timestamp()
 from public.mail_studio_campaigns c
 where c.id=r.campaign_id and c.app_type='broadcasts' and lower(r.email)=v_email and r.status='queued';
 return true;
end $$;

create function public.mail_studio_halt_campaign(p_recipient bigint, p_reason text) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.mail_studio_campaigns c set status='paused', pause_reason=left(p_reason,500)
 from public.mail_studio_recipients r
 where r.id=p_recipient and r.campaign_id=c.id and c.app_type='broadcasts' and c.status='running';
end;
$$;

do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'mail\_studio\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  execute format('grant execute on function %s to service_role', f.sig);
  if f.proname in ('mail_studio_is_operator','mail_studio_my_apps','mail_studio_create','mail_studio_add','mail_studio_control','mail_studio_fix','mail_studio_suppressed','mail_studio_already','mail_studio_unsuppress','mail_studio_summaries','mail_studio_broadcast_create','mail_studio_broadcast_add') then
   execute format('grant execute on function %s to authenticated', f.sig);
  end if;
 end loop;
end $$;

commit;
