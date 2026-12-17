begin;

create schema if not exists clipsme_private;
revoke all on schema clipsme_private from public;
grant usage on schema clipsme_private to authenticated;

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  created_at timestamptz not null default now()
);

create table public.workspace_memberships (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  primary key (workspace_id, user_id)
);
create index workspace_memberships_user_idx on public.workspace_memberships(user_id);

create table public.projects (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (workspace_id, id)
);

create table public.media_assets (
  workspace_id uuid not null,
  project_id uuid not null,
  id uuid not null default gen_random_uuid(),
  object_key text generated always as (workspace_id::text || '/' || project_id::text || '/' || id::text) stored,
  byte_size bigint check (byte_size between 1 and 157286400),
  duration_ms bigint check (duration_ms between 1 and 10800000),
  status text not null default 'pending' check (status in ('pending', 'ready', 'failed')),
  expires_at timestamptz,
  primary key (workspace_id, project_id, id),
  unique (object_key),
  foreign key (workspace_id, project_id) references public.projects(workspace_id, id) on delete cascade
);

create table public.clips (
  workspace_id uuid not null,
  project_id uuid not null,
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  output_id uuid,
  start_ms bigint not null check (start_ms >= 0),
  end_ms bigint not null check (end_ms > start_ms and end_ms - start_ms <= 900000),
  title text not null check (char_length(title) between 1 and 250),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  primary key (workspace_id, project_id, id),
  foreign key (workspace_id, project_id, source_id) references public.media_assets(workspace_id, project_id, id) on delete cascade,
  foreign key (workspace_id, project_id, output_id) references public.media_assets(workspace_id, project_id, id) on delete set null (output_id)
);

create table public.transcripts (
  workspace_id uuid not null,
  project_id uuid not null,
  source_id uuid not null,
  language text not null check (char_length(language) between 1 and 35),
  cues jsonb not null check (jsonb_typeof(cues) = 'array'),
  primary key (workspace_id, project_id, source_id, language),
  foreign key (workspace_id, project_id, source_id) references public.media_assets(workspace_id, project_id, id) on delete cascade
);

create table public.jobs (
  workspace_id uuid not null,
  project_id uuid not null,
  id uuid not null default gen_random_uuid(),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 128),
  kind text not null check (kind in ('probe', 'transcribe', 'export', 'delete_asset')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  progress smallint not null default 0 check (progress between 0 and 100),
  failure_code text,
  attempts integer not null default 0 check (attempts >= 0),
  ready_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (workspace_id, project_id, id),
  unique (workspace_id, project_id, idempotency_key),
  foreign key (workspace_id, project_id) references public.projects(workspace_id, id) on delete cascade
);
create index jobs_queued_idx on public.jobs(ready_at, created_at) where status = 'queued';

create table public.workspace_audit_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  event text not null check (char_length(event) between 1 and 120),
  created_at timestamptz not null default now()
);
create index workspace_audit_log_workspace_idx on public.workspace_audit_log(workspace_id, created_at);

create function clipsme_private.workspace_role(target uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select m.role from public.workspace_memberships as m
  join auth.users as u on u.id = m.user_id
  where m.workspace_id = target and m.user_id = (select auth.uid())
    and u.email_confirmed_at is not null
$$;
revoke all on function clipsme_private.workspace_role(uuid) from public;
grant execute on function clipsme_private.workspace_role(uuid) to authenticated;

create function public.create_clipsme_workspace(workspace_name text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  workspace uuid;
begin
  if not exists (select 1 from auth.users where id = caller and email_confirmed_at is not null) then
    raise exception 'A verified account is required' using errcode = '42501';
  end if;
  insert into public.workspaces(name) values (trim(workspace_name)) returning id into workspace;
  insert into public.workspace_memberships(workspace_id, user_id, role) values (workspace, caller, 'owner');
  insert into public.workspace_audit_log(workspace_id, actor_id, event) values (workspace, caller, 'workspace.created');
  return workspace;
end;
$$;
revoke all on function public.create_clipsme_workspace(text) from public, anon;
grant execute on function public.create_clipsme_workspace(text) to authenticated;

alter table public.workspaces enable row level security;
revoke all on public.workspaces from anon, authenticated;
grant select on public.workspaces to authenticated;
create policy workspace_read on public.workspaces for select to authenticated
  using (clipsme_private.workspace_role(id) is not null);

do $$
declare
  table_name text;
begin
  foreach table_name in array array['workspace_memberships','projects','media_assets','clips','transcripts','jobs','workspace_audit_log']
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from anon, authenticated', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
    if table_name = 'workspace_audit_log' then
      execute format('create policy workspace_read on public.%I for select to authenticated using (clipsme_private.workspace_role(workspace_id) = ''owner'')', table_name);
    else
      execute format('create policy workspace_read on public.%I for select to authenticated using (clipsme_private.workspace_role(workspace_id) is not null)', table_name);
    end if;
  end loop;
end
$$;

grant insert (workspace_id, name), update (name) on public.projects to authenticated;
create policy project_create on public.projects for insert to authenticated
  with check (clipsme_private.workspace_role(workspace_id) in ('owner', 'editor'));
create policy project_rename on public.projects for update to authenticated
  using (clipsme_private.workspace_role(workspace_id) in ('owner', 'editor'))
  with check (clipsme_private.workspace_role(workspace_id) in ('owner', 'editor'));

grant select, insert, update, delete on public.workspaces, public.workspace_memberships,
  public.projects, public.media_assets, public.clips, public.transcripts,
  public.jobs, public.workspace_audit_log to service_role;
grant usage on sequence public.workspace_audit_log_id_seq to service_role;

insert into storage.buckets(id, name, public, file_size_limit)
  values ('clipsme-media', 'clipsme-media', false, 157286400)
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create policy clipsme_media_read on storage.objects for select to authenticated
  using (bucket_id = 'clipsme-media' and exists (
    select 1 from public.media_assets as asset
    where asset.object_key = storage.objects.name and asset.status = 'ready'
      and (asset.expires_at is null or asset.expires_at > now())
  ));

commit;
