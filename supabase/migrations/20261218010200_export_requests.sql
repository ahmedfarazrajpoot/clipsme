begin;

alter table public.jobs add column clip_id uuid;
alter table public.jobs add constraint job_clip_scope
  foreign key (workspace_id, project_id, clip_id) references public.clips(workspace_id, project_id, id);
grant select (clip_id) on public.jobs to authenticated;

create function public.request_clipsme_export(
  target_workspace uuid, target_project uuid, target_clip uuid, request_key text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  existing public.jobs;
  queued_job uuid;
begin
  if coalesce(clipsme_private.workspace_role(target_workspace), '') not in ('owner', 'editor') then
    raise exception 'Workspace edit permission is required' using errcode = '42501';
  end if;

  if request_key is null or request_key !~ '^[a-zA-Z0-9_-]{1,128}$' then
    raise exception 'Invalid request key' using errcode = '22023';
  end if;

  -- Serialize quota checks and idempotency decisions for this workspace.
  perform 1 from public.workspaces where id = target_workspace for no key update;

  select * into existing from public.jobs
    where workspace_id = target_workspace and project_id = target_project and idempotency_key = request_key;
  if found then
    if existing.kind <> 'export' or existing.clip_id is distinct from target_clip then
      raise exception 'This request key belongs to a different job' using errcode = '23505';
    end if;
    return existing.id;
  end if;

  if not exists (
    select 1 from public.clips c
    join public.media_assets a on (a.workspace_id, a.project_id, a.id) = (c.workspace_id, c.project_id, c.source_id)
    where (c.workspace_id, c.project_id, c.id) = (target_workspace, target_project, target_clip)
      and a.status = 'ready' and (a.expires_at is null or a.expires_at > now())
  ) then
    raise exception 'A clip with a ready source in this project is required' using errcode = '22023';
  end if;

  if (select count(*) from public.jobs where workspace_id = target_workspace and status in ('queued', 'running')) >= 20 then
    raise exception 'Workspace job limit reached' using errcode = '54000';
  end if;

  insert into public.jobs(workspace_id, project_id, clip_id, idempotency_key, kind)
    values (target_workspace, target_project, target_clip, request_key, 'export')
    returning id into queued_job;
  return queued_job;
end;
$$;

revoke all on function public.request_clipsme_export(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.request_clipsme_export(uuid, uuid, uuid, text) to authenticated;

commit;
