begin;

alter table public.jobs add column output_id uuid;
alter table public.jobs add constraint job_output_scope
  foreign key (workspace_id, project_id, output_id) references public.media_assets(workspace_id, project_id, id)
  on delete set null (output_id);
grant select (output_id) on public.jobs to authenticated;

create function public.complete_clipsme_export(
  job_workspace uuid, job_project uuid, job_id uuid, job_lease uuid,
  asset_id uuid, asset_bytes bigint, asset_duration_ms bigint
)
returns boolean
language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.workspaces where id = job_workspace for no key update;
  perform 1 from public.jobs j
    where (j.workspace_id, j.project_id, j.id) = (job_workspace, job_project, job_id)
      and j.kind = 'export' and j.status = 'running' and j.lease_id = job_lease
      and j.lease_until > now()
    for update;
  if not found then
    return false;
  end if;
  if (select coalesce(sum(byte_size), 0) from public.media_assets
      where workspace_id = job_workspace and status in ('pending', 'ready')
        and (expires_at is null or expires_at > now())) + asset_bytes > 3221225472 then
    update public.jobs j set status = 'failed', failure_code = 'storage_quota', lease_id = null, lease_until = null
      where (j.workspace_id, j.project_id, j.id) = (job_workspace, job_project, job_id);
    return false;
  end if;

  insert into public.media_assets(workspace_id, project_id, id, byte_size, duration_ms, status)
    values (job_workspace, job_project, asset_id, asset_bytes, asset_duration_ms, 'ready');
  update public.jobs j
    set status = 'succeeded', progress = 100, output_id = asset_id, lease_id = null, lease_until = null
    where (j.workspace_id, j.project_id, j.id) = (job_workspace, job_project, job_id);
  return true;
end;
$$;

revoke all on function public.complete_clipsme_export(uuid, uuid, uuid, uuid, uuid, bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.complete_clipsme_export(uuid, uuid, uuid, uuid, uuid, bigint, bigint)
  to service_role;

commit;
