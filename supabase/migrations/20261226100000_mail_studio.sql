-- Mail Studio: saved campaigns, a paced send queue and delivery tracking.
-- Adds only mail_studio_* objects. Existing mail tables and functions are not altered.
begin;

create table public.mail_studio_campaigns (
 id uuid primary key default gen_random_uuid(),
 app_type text not null check (app_type in ('enrollment','jain_certificate','stipend_payslip')),
 owner uuid not null default auth.uid() references auth.users(id),
 name text not null check (length(name) between 1 and 200),
 subject text not null check (length(subject) between 1 and 300),
 body text not null check (length(body) between 1 and 20000),
 status text not null default 'preparing' check (status in ('preparing','running','paused','stopped','completed')),
 pause_reason text,
 expected integer not null check (expected between 1 and 100000),
 created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz
);
create index mail_studio_campaigns_app on public.mail_studio_campaigns(app_type, created_at desc);

create table public.mail_studio_recipients (
 id bigint generated always as identity primary key,
 campaign_id uuid not null references public.mail_studio_campaigns(id) on delete cascade,
 row_no integer not null,
 identifier text not null, student_name text not null, email text not null,
 fields jsonb not null default '{}', file_name text not null default '',
 document_path text, sha256 text, size_bytes integer not null default 0,
 status text not null check (status in ('held','queued','sending','sent','delayed','delivered','bounced','complained','failed','unknown','cancelled')),
 detail text, provider_id text,
 round integer not null default 1, attempts integer not null default 0, ambiguous boolean not null default false,
 first_attempt_at timestamptz, next_attempt_at timestamptz not null default now(), lease_until timestamptz,
 sent_at timestamptz, delivered_at timestamptz, updated_at timestamptz not null default now(),
 unique (campaign_id, row_no)
);
create index mail_studio_recipients_status on public.mail_studio_recipients(campaign_id, status);
create index mail_studio_recipients_identifier on public.mail_studio_recipients(identifier);
create index mail_studio_recipients_changed on public.mail_studio_recipients(campaign_id, updated_at, id);
create index mail_studio_recipients_due on public.mail_studio_recipients(next_attempt_at, id) where status in ('queued','sending');
-- One letter per student in a campaign; held rows may repeat an identifier.
create unique index mail_studio_recipients_once on public.mail_studio_recipients(campaign_id, identifier) where status <> 'held';

create table public.mail_studio_events (
 id text primary key, recipient_id bigint references public.mail_studio_recipients(id) on delete cascade,
 type text not null, occurred_at timestamptz not null, detail text, created_at timestamptz not null default now()
);
create index mail_studio_events_recipient on public.mail_studio_events(recipient_id);

create table public.mail_studio_suppressions (
 email text primary key, reason text not null, created_at timestamptz not null default now()
);
create table public.mail_studio_worker (
 id integer primary key check (id = 1), holder uuid, expires_at timestamptz not null default 'epoch',
 last_pump_at timestamptz, last_event_at timestamptz
);
insert into public.mail_studio_worker(id) values (1);

create function public.mail_studio_is_operator(p_app text) returns boolean
language sql stable security definer set search_path='' as $$
 select case p_app
  when 'enrollment' then exists(select 1 from public.enrollment_mail_operators o where o.user_id::text = auth.uid()::text)
  when 'jain_certificate' then exists(select 1 from public.distribution_mail_operators o where o.user_id::text = auth.uid()::text and o.app = 'jain')
  when 'stipend_payslip' then exists(select 1 from public.distribution_mail_operators o where o.user_id::text = auth.uid()::text and o.app = 'stipend')
  else false end
$$;
create function public.mail_studio_my_apps() returns text[]
language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(a), '{}') from unnest(array['enrollment','jain_certificate','stipend_payslip']) a where public.mail_studio_is_operator(a)
$$;

alter table public.mail_studio_campaigns enable row level security;
alter table public.mail_studio_recipients enable row level security;
alter table public.mail_studio_events enable row level security;
alter table public.mail_studio_suppressions enable row level security;
alter table public.mail_studio_worker enable row level security;
revoke all on public.mail_studio_campaigns, public.mail_studio_recipients, public.mail_studio_events, public.mail_studio_suppressions, public.mail_studio_worker from public, anon, authenticated;
grant select on public.mail_studio_campaigns, public.mail_studio_recipients to authenticated;
grant select, insert, update, delete on public.mail_studio_campaigns, public.mail_studio_recipients, public.mail_studio_events, public.mail_studio_suppressions, public.mail_studio_worker to service_role;
create policy mail_studio_campaigns_read on public.mail_studio_campaigns for select to authenticated using (public.mail_studio_is_operator(app_type));
create policy mail_studio_recipients_read on public.mail_studio_recipients for select to authenticated
 using (exists (select 1 from public.mail_studio_campaigns c where c.id = campaign_id));

-- ---------- Operator actions ----------
create function public.mail_studio_create(p_app text, p_name text, p_subject text, p_body text, p_expected integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare v uuid;
begin
 if not public.mail_studio_is_operator(p_app) then raise exception 'Your staff account is not authorized for this application.'; end if;
 insert into public.mail_studio_campaigns(app_type, owner, name, subject, body, expected)
 values (p_app, auth.uid(), p_name, p_subject, p_body, p_expected) returning id into v;
 return v;
end $$;

-- Locks the campaign and proves the caller may change it.
create function public.mail_studio_own(p_campaign uuid) returns public.mail_studio_campaigns
language plpgsql security definer set search_path='' as $$
declare c public.mail_studio_campaigns;
begin
 select * into c from public.mail_studio_campaigns where id = p_campaign for update;
 if c.id is null or not public.mail_studio_is_operator(c.app_type) then raise exception 'Campaign not found.'; end if;
 return c;
end $$;

-- Safe to repeat: rows already saved are skipped.
create function public.mail_studio_add(p_campaign uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare c public.mail_studio_campaigns; n integer;
begin
 c := public.mail_studio_own(p_campaign);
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

create function public.mail_studio_control(p_campaign uuid, p_action text) returns text
language plpgsql security definer set search_path='' as $$
declare c public.mail_studio_campaigns; n integer;
begin
 c := public.mail_studio_own(p_campaign);
 if p_action = 'start' and c.status = 'preparing' then
  select count(*) into n from public.mail_studio_recipients where campaign_id = c.id;
  if n <> c.expected then raise exception 'Only % of % rows are saved. Continue the upload before starting.', n, c.expected; end if;
  update public.mail_studio_campaigns set status='running', started_at=now() where id=c.id;
 elsif p_action = 'pause' and c.status = 'running' then
  update public.mail_studio_campaigns set status='paused', pause_reason='Paused by staff' where id=c.id;
 elsif p_action = 'resume' and c.status = 'paused' then
  update public.mail_studio_campaigns set status='running', pause_reason=null where id=c.id;
 elsif p_action = 'stop' and c.status in ('preparing','running','paused') then
  -- A row whose last attempt had no clear answer may already have been sent.
  update public.mail_studio_recipients set status = case when ambiguous then 'unknown' else 'cancelled' end,
   detail = case when ambiguous then 'Stopped after an attempt with no clear answer; it may have been sent' else 'Stopped before sending' end, updated_at=clock_timestamp()
   where campaign_id=c.id and status='queued';
  update public.mail_studio_campaigns set status='stopped', pause_reason=null, finished_at=now() where id=c.id;
 elsif p_action = 'retry_failed' and c.status in ('running','paused','completed') then
  update public.mail_studio_recipients set status='queued', round=round+1, attempts=0, ambiguous=false, provider_id=null, detail=null,
   first_attempt_at=null, next_attempt_at=now(), updated_at=clock_timestamp() where campaign_id=c.id and status='failed';
  get diagnostics n = row_count;
  if n > 0 and c.status='completed' then update public.mail_studio_campaigns set status='running', finished_at=null where id=c.id; end if;
 else raise exception 'This campaign is % and cannot do that.', c.status;
 end if;
 return (select status from public.mail_studio_campaigns where id=c.id);
end $$;

-- Correct a wrong address after a bounce or failure and send that one letter again.
create function public.mail_studio_fix(p_recipient bigint, p_email text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.mail_studio_recipients; c public.mail_studio_campaigns; v text := lower(trim(p_email));
begin
 select * into r from public.mail_studio_recipients where id=p_recipient;
 c := public.mail_studio_own(r.campaign_id);
 select * into r from public.mail_studio_recipients where id=p_recipient for update;
 if r.status not in ('bounced','failed') or c.status not in ('running','paused','completed') then raise exception 'Only bounced or failed letters can be corrected.'; end if;
 if v !~ '^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$' then raise exception 'Enter a valid email address.'; end if;
 if exists(select 1 from public.mail_studio_suppressions where email=v) then raise exception 'That address bounced before. Enter a different one.'; end if;
 if exists(select 1 from public.mail_studio_recipients where campaign_id=r.campaign_id and id<>r.id and lower(email)=v and status not in ('held','bounced','failed','cancelled')) then raise exception 'Another student in this campaign already uses that address.'; end if;
 update public.mail_studio_recipients set email=v, status='queued', round=round+1, attempts=0, ambiguous=false, provider_id=null,
  detail='Corrected from '||r.email, first_attempt_at=null, next_attempt_at=now(), sent_at=null, delivered_at=null, updated_at=clock_timestamp() where id=r.id;
 if c.status='completed' then update public.mail_studio_campaigns set status='running', finished_at=null where id=c.id; end if;
end $$;

create function public.mail_studio_suppressed(p_emails text[]) returns table(email text, reason text)
language plpgsql stable security definer set search_path='' as $$
begin
 if public.mail_studio_my_apps() = '{}' then raise exception 'Not authorized.'; end if;
 return query select s.email, s.reason from public.mail_studio_suppressions s where s.email = any(p_emails);
end $$;
-- Letters that already went out in an earlier campaign of the same application.
create function public.mail_studio_already(p_app text, p_identifiers text[]) returns table(identifier text, sent_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.mail_studio_is_operator(p_app) then raise exception 'Not authorized.'; end if;
 return query select r.identifier, max(r.sent_at) from public.mail_studio_recipients r join public.mail_studio_campaigns c on c.id=r.campaign_id
  where c.app_type=p_app and r.identifier = any(p_identifiers) and r.status in ('sent','delayed','delivered','complained','unknown') group by r.identifier;
end $$;
create function public.mail_studio_unsuppress(p_email text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if public.mail_studio_my_apps() = '{}' then raise exception 'Not authorized.'; end if;
 delete from public.mail_studio_suppressions where email = lower(p_email);
end $$;

create function public.mail_studio_summaries(p_app text, p_campaign uuid default null)
returns table(id uuid, name text, subject text, body text, status text, pause_reason text, expected integer, created_at timestamptz, started_at timestamptz, finished_at timestamptz, counts jsonb)
language sql stable security definer set search_path='' as $$
 select c.id,c.name,c.subject,c.body,c.status,c.pause_reason,c.expected,c.created_at,c.started_at,c.finished_at,
  coalesce((select jsonb_object_agg(x.status,x.n) from (select r.status,count(*) n from public.mail_studio_recipients r where r.campaign_id=c.id group by r.status) x),'{}')
 from public.mail_studio_campaigns c
 where c.app_type=p_app and public.mail_studio_is_operator(p_app) and (p_campaign is null or c.id=p_campaign)
 order by c.created_at desc limit 50
$$;

-- ---------- Worker (service role only) ----------
create function public.mail_studio_lock(p_holder uuid, p_seconds integer) returns boolean
language sql security definer set search_path='' as $$
 with got as (update public.mail_studio_worker set holder=p_holder, expires_at=now()+make_interval(secs=>p_seconds), last_pump_at=now()
  where id=1 and (expires_at<now() or holder=p_holder) returning 1) select exists(select 1 from got)
$$;
create function public.mail_studio_unlock(p_holder uuid) returns void
language sql security definer set search_path='' as $$ update public.mail_studio_worker set expires_at='epoch' where id=1 and holder=p_holder $$;

create function public.mail_studio_claim(p_limit integer)
returns table(id bigint, round integer, identifier text, student_name text, email text, fields jsonb, document_path text, sha256 text, size_bytes integer, app_type text, subject text, body text)
language plpgsql security definer set search_path='' as $$
begin
 -- The provider remembers a retry key for 24 hours. Past that, a repeat could send twice.
 update public.mail_studio_recipients r set
   status = case when r.status='sending' or r.ambiguous then 'unknown' else 'failed' end,
   detail = case when r.status='sending' or r.ambiguous then 'No clear answer from the mail provider; it may have been sent' else coalesce(r.detail,'Gave up after several attempts') end,
   updated_at=clock_timestamp()
  from public.mail_studio_campaigns c where c.id=r.campaign_id and (
   (r.status='sending' and r.lease_until<now() and (c.status='stopped' or r.attempts>=6 or r.first_attempt_at<now()-interval '23 hours'))
   or (r.status='queued' and (r.attempts>=6 or (r.ambiguous and r.first_attempt_at<now()-interval '23 hours'))));
 return query
 with due as (
  select r.id from public.mail_studio_recipients r join public.mail_studio_campaigns c on c.id=r.campaign_id
  where c.status='running' and ((r.status='queued' and r.next_attempt_at<=now()) or (r.status='sending' and r.lease_until<now()))
  order by r.next_attempt_at, r.id limit p_limit for update of r skip locked)
 update public.mail_studio_recipients r set ambiguous = r.ambiguous or r.status='sending', status='sending', attempts=r.attempts+1,
  first_attempt_at=coalesce(r.first_attempt_at,now()), lease_until=now()+interval '2 minutes', updated_at=clock_timestamp()
 from due, public.mail_studio_campaigns c where r.id=due.id and c.id=r.campaign_id
 returning r.id,r.round,r.identifier,r.student_name,r.email,r.fields,r.document_path,r.sha256,r.size_bytes,c.app_type,c.subject,c.body;
end $$;

-- p_outcome: sent, failed, unknown, retry (counts as an attempt) or defer (does not).
create function public.mail_studio_finish(p_id bigint, p_round integer, p_outcome text, p_provider text default null, p_detail text default null, p_wait integer default 0, p_ambiguous boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare v_stopped boolean;
begin
 select c.status='stopped' into v_stopped from public.mail_studio_campaigns c join public.mail_studio_recipients r on r.campaign_id=c.id where r.id=p_id;
 if p_outcome='sent' then
  -- A delivery event can arrive before this answer; never move the letter backwards.
  update public.mail_studio_recipients set provider_id=p_provider, sent_at=coalesce(sent_at,now()), detail=case when status in ('sending','queued','unknown','cancelled') then null else detail end,
   status=case when status in ('sending','queued','unknown','cancelled') then 'sent' else status end, updated_at=clock_timestamp() where id=p_id and round=p_round;
 elsif p_outcome in ('failed','unknown') then
  update public.mail_studio_recipients set status=p_outcome, detail=left(p_detail,500), updated_at=clock_timestamp() where id=p_id and round=p_round and status='sending';
 elsif p_outcome in ('retry','defer') then
  update public.mail_studio_recipients set
   status=case when not v_stopped then 'queued' when ambiguous or p_ambiguous then 'unknown' else 'cancelled' end,
   attempts=attempts-case when p_outcome='defer' then 1 else 0 end, ambiguous=ambiguous or p_ambiguous, detail=left(p_detail,500),
   next_attempt_at=now()+make_interval(secs=>p_wait), updated_at=clock_timestamp() where id=p_id and round=p_round and status='sending';
 else raise exception 'Unknown outcome'; end if;
end $$;

create function public.mail_studio_halt(p_reason text) returns void
language sql security definer set search_path='' as $$ update public.mail_studio_campaigns set status='paused', pause_reason=left(p_reason,500) where status='running' $$;

-- Completes finished campaigns and reports how much is left to do.
create function public.mail_studio_settle() returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 update public.mail_studio_campaigns c set status='completed', finished_at=now() where c.status='running'
  and not exists(select 1 from public.mail_studio_recipients r where r.campaign_id=c.id and r.status in ('queued','sending'));
 select count(*) into n from public.mail_studio_recipients r join public.mail_studio_campaigns c on c.id=r.campaign_id where c.status='running' and r.status in ('queued','sending');
 return n;
end $$;

create function public.mail_studio_event(p_event text, p_type text, p_at timestamptz, p_recipient bigint, p_round integer, p_provider text, p_detail text, p_permanent boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.mail_studio_recipients; v text; have integer; want integer;
begin
 select * into r from public.mail_studio_recipients where id=p_recipient for update;
 if r.id is null then return false; end if;
 insert into public.mail_studio_events(id,recipient_id,type,occurred_at,detail) values (p_event,r.id,p_type,p_at,left(p_detail,1000)) on conflict do nothing;
 if not found then return false; end if;
 update public.mail_studio_worker set last_event_at=now() where id=1;
 v := case p_type when 'email.sent' then 'sent' when 'email.delivery_delayed' then 'delayed' when 'email.delivered' then 'delivered'
  when 'email.bounced' then 'bounced' when 'email.suppressed' then 'bounced' when 'email.failed' then 'failed' when 'email.complained' then 'complained' end;
 if v is null then return true; end if;
 -- Ignore late events from before an address was corrected and the letter sent again.
 if p_round = r.round then
  have := case r.status when 'sent' then 1 when 'delayed' then 2 when 'delivered' then 3 when 'bounced' then 4 when 'failed' then 4 when 'complained' then 4 else 0 end;
  want := case v when 'sent' then 1 when 'delayed' then 2 when 'delivered' then 3 else 4 end;
  if want > have then
   update public.mail_studio_recipients set status=v, provider_id=coalesce(provider_id,p_provider), sent_at=coalesce(sent_at,p_at),
    delivered_at=case when v='delivered' then p_at else delivered_at end, detail=case when v in ('sent','delivered') then null else left(p_detail,500) end, updated_at=clock_timestamp() where id=r.id;
  end if;
  if (v='bounced' and p_permanent) or v='complained' then
   insert into public.mail_studio_suppressions(email,reason) values (lower(r.email), case v when 'bounced' then 'Bounced before: ' else 'Marked as spam before: ' end || coalesce(left(p_detail,300),'')) on conflict (email) do nothing;
  end if;
 end if;
 return true;
end $$;

-- ---------- Who may call what ----------
do $$ declare f record; begin
 for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'mail\_studio\_%' loop
  execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  execute format('grant execute on function %s to service_role', f.sig);
  if f.proname in ('mail_studio_is_operator','mail_studio_my_apps','mail_studio_create','mail_studio_add','mail_studio_control','mail_studio_fix','mail_studio_suppressed','mail_studio_already','mail_studio_unsuppress','mail_studio_summaries') then
   execute format('grant execute on function %s to authenticated', f.sig);
  end if;
 end loop;
end $$;
commit;
