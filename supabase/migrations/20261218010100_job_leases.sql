begin;

alter table public.jobs
  add column lease_id uuid,
  add column lease_until timestamptz,
  add column max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  add constraint job_lease_matches_status check (
    (status = 'running' and lease_id is not null and lease_until is not null)
    or (status <> 'running' and lease_id is null and lease_until is null)
  );

revoke select on public.jobs from authenticated;
grant select (workspace_id, project_id, id, idempotency_key, kind, status, progress,
  failure_code, attempts, max_attempts, ready_at, created_at) on public.jobs to authenticated;

create index jobs_expired_lease_idx on public.jobs(lease_until) where status = 'running';

create function public.claim_clipsme_job(lease_seconds integer default 60, job_kind text default null)
returns setof public.jobs
language plpgsql set search_path = ''
as $$
begin
  if lease_seconds is null or lease_seconds not between 15 and 900 then
    raise exception 'Invalid lease duration' using errcode = '22023';
  end if;

  update public.jobs
    set status = 'failed', failure_code = 'lease_expired', lease_id = null, lease_until = null
    where status = 'running' and lease_until <= now() and attempts >= max_attempts;

  return query
  with next_job as (
    select j.workspace_id, j.project_id, j.id
    from public.jobs j
    where j.attempts < j.max_attempts
      and (job_kind is null or j.kind = job_kind)
      and ((j.status = 'queued' and j.ready_at <= now()) or (j.status = 'running' and j.lease_until <= now()))
    order by j.ready_at, j.created_at, j.id
    limit 1 for update skip locked
  )
  update public.jobs j
    set status = 'running', attempts = j.attempts + 1, progress = 0, failure_code = null,
      lease_id = gen_random_uuid(), lease_until = now() + make_interval(secs => lease_seconds)
    from next_job n
    where (j.workspace_id, j.project_id, j.id) = (n.workspace_id, n.project_id, n.id)
    returning j.*;
end;
$$;

create function public.update_clipsme_job(
  job_workspace uuid, job_project uuid, job_id uuid, job_lease uuid,
  outcome text, percent_done integer default 0, error_code text default null
)
returns boolean
language plpgsql set search_path = ''
as $$
begin
  if outcome is null or outcome not in ('running', 'retry', 'succeeded', 'failed')
    or percent_done is null or percent_done not between 0 and 100
    or (error_code is not null and error_code !~ '^[a-z0-9_]{1,64}$') then
    raise exception 'Invalid job update' using errcode = '22023';
  end if;

  update public.jobs j
    set status = case when outcome <> 'retry' then outcome when attempts < max_attempts then 'queued' else 'failed' end,
      progress = case when outcome = 'succeeded' then 100 when outcome = 'retry' then 0 else greatest(progress, percent_done) end,
      failure_code = case when outcome in ('retry', 'failed') then error_code end,
      ready_at = case when outcome = 'retry' then now() + make_interval(secs => least(300, 5 * (2 ^ attempts)::integer)) else ready_at end,
      lease_id = case when outcome = 'running' then lease_id end,
      lease_until = case when outcome = 'running' then now() + interval '60 seconds' end
    where (j.workspace_id, j.project_id, j.id) = (job_workspace, job_project, job_id)
      and j.status = 'running' and j.lease_id = job_lease and j.lease_until > now();
  return found;
end;
$$;

create function public.cancel_clipsme_job(job_workspace uuid, job_project uuid, job_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(clipsme_private.workspace_role(job_workspace), '') not in ('owner', 'editor') then
    return false;
  end if;
  update public.jobs j set status = 'cancelled', lease_id = null, lease_until = null
    where (j.workspace_id, j.project_id, j.id) = (job_workspace, job_project, job_id)
      and j.status in ('queued', 'running');
  if not found then
    return false;
  end if;
  insert into public.workspace_audit_log(workspace_id, actor_id, event)
    values (job_workspace, auth.uid(), 'job.cancelled');
  return true;
end;
$$;

revoke all on function public.claim_clipsme_job(integer, text),
  public.update_clipsme_job(uuid, uuid, uuid, uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.claim_clipsme_job(integer, text),
  public.update_clipsme_job(uuid, uuid, uuid, uuid, text, integer, text) to service_role;
revoke all on function public.cancel_clipsme_job(uuid, uuid, uuid) from public, anon;
grant execute on function public.cancel_clipsme_job(uuid, uuid, uuid) to authenticated;

commit;
