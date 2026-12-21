-- CinexBridge is additive, disabled until explicitly activated; only the service role can use these tables.
create table if not exists public.cinexbridge_clients (
  id text primary key, label text not null, redirects text[] not null,
  created_at timestamptz not null default now()
);
create table if not exists public.cinexbridge_codes (
  code_hash text primary key, user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null references public.cinexbridge_clients(id) on delete cascade,
  redirect_uri text not null, challenge text not null, expires_at timestamptz not null,
  consumed_at timestamptz
);
create table if not exists public.cinexbridge_connections (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  client_id text references public.cinexbridge_clients(id) on delete cascade,
  label text not null, token_hash text not null unique, refresh_hash text unique,
  expires_at timestamptz not null, refresh_expires_at timestamptz, revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cinexbridge_connections_owner on public.cinexbridge_connections(user_id);
create table if not exists public.cinexbridge_imports (
  user_id uuid not null references auth.users(id) on delete cascade, import_key text not null,
  payload_hash text not null, result jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
  primary key (user_id, import_key)
);
create table if not exists public.cinexbridge_revisions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  revision_key text not null, notes text not null, created_at timestamptz not null default now(),
  unique(user_id, project_id, revision_key)
);
create table if not exists public.cinexbridge_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade unique,
  status text not null default 'queued' check(status in ('queued','running','prepared','failed','waiting_credits')),
  attempts integer not null default 0, lease_token uuid, lease_until timestamptz,
  next_attempt_at timestamptz not null default now(), last_error text,
  created_at timestamptz not null default now()
);
create index if not exists cinexbridge_jobs_ready on public.cinexbridge_jobs(status,next_attempt_at);
do $$
declare t text;
begin
 foreach t in array array['cinexbridge_clients','cinexbridge_codes','cinexbridge_connections','cinexbridge_imports','cinexbridge_revisions','cinexbridge_jobs'] loop
   execute format('alter table public.%I enable row level security', t);
   execute format('revoke all on table public.%I from anon, authenticated, public', t);
   execute format('grant select, insert, update, delete on table public.%I to service_role', t);
 end loop;
end $$;

-- One transaction: idempotency and native project creation commit together.
create or replace function public.cinexbridge_import_series(p_user_id uuid,p_import_key text,p_hash text,p_projects jsonb,p_result jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare existing public.cinexbridge_imports%rowtype;
begin
  if jsonb_typeof(p_projects) <> 'array' or jsonb_array_length(p_projects) not between 1 and 12 then raise exception 'Invalid project count'; end if;
  insert into public.cinexbridge_imports(user_id,import_key,payload_hash) values(p_user_id,p_import_key,p_hash) on conflict do nothing;
  select * into existing from public.cinexbridge_imports where user_id=p_user_id and import_key=p_import_key for update;
  if existing.payload_hash<>p_hash then return jsonb_build_object('conflict',true); end if;
  if existing.result<>'{}'::jsonb then return existing.result; end if;
  -- No client-provided ownership, billing state, status, output, or provider fields.
  insert into public.projects(id,owner_id,lane,title,logline,visual_identity,director_plan,status)
    select r.id,p_user_id,'episode',r.title,r.logline,r.visual_identity,r.director_plan,'draft'
    from jsonb_to_recordset(p_projects) as r(id uuid,title text,logline text,visual_identity jsonb,director_plan jsonb);
  insert into public.cinexbridge_jobs(user_id,project_id)
    select p_user_id,r.id from jsonb_to_recordset(p_projects) as r(id uuid,director_plan jsonb)
    where coalesce(r.director_plan#>>'{cinexbridge,screenplay}','') <> '';
  update public.cinexbridge_imports set result=p_result where user_id=p_user_id and import_key=p_import_key;
  return p_result;
end $$;
revoke all on function public.cinexbridge_import_series(uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.cinexbridge_import_series(uuid,text,text,jsonb,jsonb) to service_role;
create unique index if not exists cinexbridge_reference_unique on public.project_assets(project_id,storage_path) where storage_path like '%/cinexbridge-%';

-- Durable, leased and bounded worker queue. Multiple cron runners are safe.
create or replace function public.cinexbridge_claim_job()
returns setof public.cinexbridge_jobs language plpgsql security invoker set search_path=public as $$
begin
  update public.cinexbridge_jobs set status='failed',last_error='Retry limit exhausted',lease_token=null,lease_until=null where status='running' and lease_until<now() and attempts>=5;
  return query update public.cinexbridge_jobs j
  set status='running', attempts=j.attempts+1, lease_token=gen_random_uuid(), lease_until=now()+interval '5 minutes'
  where j.id=(select id from public.cinexbridge_jobs
    where next_attempt_at<=now() and attempts<5
      and (status in ('queued','waiting_credits') or (status='running' and lease_until<now()))
    order by created_at for update skip locked limit 1)
  returning j.*;
end $$;
revoke all on function public.cinexbridge_claim_job() from public,anon,authenticated;
grant execute on function public.cinexbridge_claim_job() to service_role;

create or replace function public.cinexbridge_complete_job(p_job_id uuid,p_lease uuid,p_script text,p_segments jsonb)
returns boolean language plpgsql security invoker set search_path=public as $$
declare j public.cinexbridge_jobs%rowtype;
begin
  select * into j from public.cinexbridge_jobs where id=p_job_id and lease_token=p_lease and lease_until>now() and status='running' for update;
  if not found then return false; end if;
  update public.projects
  set director_plan=jsonb_set(jsonb_set(director_plan,'{cinexbridge,script_segments}',p_segments,true),'{cinexbridge,worker_status}','"prepared"'::jsonb,true)
  where id=j.project_id and owner_id=j.user_id and director_plan#>>'{cinexbridge,screenplay}'=p_script;
  if not found then
    update public.cinexbridge_jobs set status='failed',last_error='Draft changed or was removed',lease_token=null,lease_until=null where id=j.id;
    return false;
  end if;
  update public.cinexbridge_jobs set status='prepared',lease_token=null,lease_until=null,last_error=null where id=j.id;
  return true;
end $$;
revoke all on function public.cinexbridge_complete_job(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.cinexbridge_complete_job(uuid,uuid,text,jsonb) to service_role;

create table if not exists public.cinexbridge_script_versions (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 project_id uuid not null references public.projects(id) on delete cascade,
 revision_key text not null, previous_screenplay text not null, new_hash text not null, created_at timestamptz not null default now(),
 unique(user_id,project_id,revision_key)
);
alter table public.cinexbridge_script_versions enable row level security;
revoke all on public.cinexbridge_script_versions from public,anon,authenticated;
grant select,insert,update,delete on public.cinexbridge_script_versions to service_role;

-- Creators may revise an imported unplanned draft, never an existing scene,
-- locked take or in-production episode. The old text is retained privately.
create or replace function public.cinexbridge_revise_draft(p_user_id uuid,p_project_id uuid,p_revision_key text,p_previous text,p_next text,p_new_hash text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p public.projects%rowtype; v public.cinexbridge_script_versions%rowtype;
begin
  select * into p from public.projects where id=p_project_id and owner_id=p_user_id for update;
  if not found then return jsonb_build_object('error','not_found'); end if;
  select * into v from public.cinexbridge_script_versions where user_id=p_user_id and project_id=p_project_id and revision_key=p_revision_key;
  if found then
    if v.new_hash<>p_new_hash then return jsonb_build_object('error','revision_key_conflict'); end if;
    return jsonb_build_object('project_id',p_project_id,'revision_id',v.id,'status','queued');
  end if;
  if p.status<>'draft' or p.director_plan#>'{cinexbridge}' is null or exists(select 1 from public.scenes s where s.project_id=p_project_id) then
    return jsonb_build_object('error','production_locked');
  end if;
  if coalesce(p.director_plan#>>'{cinexbridge,screenplay}','')<>p_previous then return jsonb_build_object('error','stale_screenplay'); end if;
  if char_length(p_next) not between 1 and 40000 or char_length(p_revision_key) not between 1 and 128 then return jsonb_build_object('error','invalid_revision'); end if;
  insert into public.cinexbridge_script_versions(user_id,project_id,revision_key,previous_screenplay,new_hash)
    values(p_user_id,p_project_id,p_revision_key,p_previous,p_new_hash) returning * into v;
  update public.projects set director_plan=jsonb_set(
    director_plan,
    '{cinexbridge}',
    ((director_plan->'cinexbridge')-'script_segments'-'worker_status') || jsonb_build_object('screenplay',p_next,'worker_status','queued'),
    true
  ) where id=p_project_id and owner_id=p_user_id;
  insert into public.cinexbridge_jobs(user_id,project_id,status) values(p_user_id,p_project_id,'queued')
  on conflict(project_id) do update set status='queued',attempts=0,lease_token=null,lease_until=null,next_attempt_at=now(),last_error=null;
  return jsonb_build_object('project_id',p_project_id,'revision_id',v.id,'status','queued');
end $$;
revoke all on function public.cinexbridge_revise_draft(uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.cinexbridge_revise_draft(uuid,uuid,text,text,text,text) to service_role;
