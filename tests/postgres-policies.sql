begin;
insert into auth.users values
  ('00000000-0000-0000-0000-000000000001', 'owner@example.com', now()),
  ('00000000-0000-0000-0000-000000000002', 'viewer@example.com', now()),
  ('00000000-0000-0000-0000-000000000003', 'unverified@example.com', null);

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('test.workspace_one', public.create_clipsme_workspace('Workspace one')::text, true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('test.workspace_two', public.create_clipsme_workspace('Workspace two')::text, true);
insert into public.projects(workspace_id, name) values (current_setting('test.workspace_two')::uuid, 'Second project');

do $$
begin
  if (select count(*) from public.workspaces) <> 1 then
    raise exception 'An account can see another workspace';
  end if;
  begin
    insert into public.projects(workspace_id, name) values (current_setting('test.workspace_one')::uuid, 'Foreign project');
    raise exception 'An account can create projects in another workspace';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.claim_clipsme_job(60);
    raise exception 'A client can claim a job lease';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', true);
do $$
begin
  begin
    perform public.create_clipsme_workspace('Unverified workspace');
    raise exception 'An unverified user can create a workspace';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
insert into public.projects(workspace_id, id, name) values
  (current_setting('test.workspace_one')::uuid, '00000000-0000-0000-0000-000000000010', 'First project');
insert into public.media_assets(workspace_id, project_id, status)
  values (current_setting('test.workspace_one')::uuid, '00000000-0000-0000-0000-000000000010', 'ready');
insert into storage.objects(bucket_id, name) select 'clipsme-media', object_key from public.media_assets;
insert into public.clips(workspace_id, project_id, id, source_id, start_ms, end_ms, title)
  select workspace_id, project_id, '00000000-0000-0000-0000-000000000011', id, 0, 15000, 'First clip' from public.media_assets;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
do $$
declare
  workspace uuid := current_setting('test.workspace_one')::uuid;
  project uuid := '00000000-0000-0000-0000-000000000010';
  clip uuid := '00000000-0000-0000-0000-000000000011';
  first_job uuid;
begin
  first_job := public.request_clipsme_export(workspace, project, clip, 'test-export');
  if first_job is distinct from public.request_clipsme_export(workspace, project, clip, 'test-export') then
    raise exception 'A repeated request created another export job';
  end if;
end;
$$;

set local role service_role;
do $$
declare
  job public.jobs;
  other_count bigint;
begin
  select * into strict job from public.claim_clipsme_job(60);
  select count(*) into other_count from public.claim_clipsme_job(60);
  if other_count <> 0 then
    raise exception 'Claimed the same job twice';
  end if;
  if public.update_clipsme_job(job.workspace_id, job.project_id, job.id, gen_random_uuid(), 'succeeded') then
    raise exception 'Accepted an update from an invalid lease';
  end if;
  if not public.update_clipsme_job(job.workspace_id, job.project_id, job.id, job.lease_id, 'running', 25) then
    raise exception 'Refused an update from the active lease';
  end if;
  perform set_config('test.job_id', job.id::text, true);
  perform set_config('test.job_lease', job.lease_id::text, true);
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
do $$
begin
  if exists (select 1 from storage.objects) then
    raise exception 'A user can see another workspace''s media';
  end if;
  if public.cancel_clipsme_job(current_setting('test.workspace_one')::uuid,
      '00000000-0000-0000-0000-000000000010', current_setting('test.job_id')::uuid) then
    raise exception 'A user can cancel another workspace''s job';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
do $$
begin
  if (select count(*) from storage.objects) <> 1 then
    raise exception 'An owner cannot access workspace media';
  end if;
  if not public.cancel_clipsme_job(current_setting('test.workspace_one')::uuid,
      '00000000-0000-0000-0000-000000000010', current_setting('test.job_id')::uuid) then
    raise exception 'An owner cannot cancel a workspace job';
  end if;
end;
$$;

set local role service_role;
do $$
begin
  if public.update_clipsme_job(current_setting('test.workspace_one')::uuid,
      '00000000-0000-0000-0000-000000000010', current_setting('test.job_id')::uuid,
      current_setting('test.job_lease')::uuid, 'succeeded') then
    raise exception 'An expired lease can overwrite a cancelled job';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('test.reservation_id', (public.reserve_clipsme_upload(
  current_setting('test.workspace_one')::uuid, '00000000-0000-0000-0000-000000000010', 5000
)).id::text, true);
set local role service_role;
do $$
begin
  if public.complete_clipsme_upload(current_setting('test.workspace_one')::uuid,
      '00000000-0000-0000-0000-000000000010', current_setting('test.reservation_id')::uuid, 1) then
    raise exception 'Mismatched upload size was accepted';
  end if;
  if not public.complete_clipsme_upload(current_setting('test.workspace_one')::uuid,
      '00000000-0000-0000-0000-000000000010', current_setting('test.reservation_id')::uuid, 5000) then
    raise exception 'Valid reservation could not be completed';
  end if;
end;
$$;

set local role authenticated;
do $$
declare
  workspace uuid := current_setting('test.workspace_one')::uuid;
  project uuid := '00000000-0000-0000-0000-000000000010';
  source uuid := current_setting('test.reservation_id')::uuid;
  first_job uuid;
begin
  first_job := public.submit_clipsme_export(workspace, project, source, 'studio-export', 1000, 3000, 'Studio clip', '9:16', 0.5);
  if first_job is distinct from public.submit_clipsme_export(workspace, project, source, 'studio-export', 1000, 3000, 'Studio clip', '9:16', 0.5) then
    raise exception 'A repeated Studio submission created another job';
  end if;
end;
$$;
set local role service_role;
do $$
declare
  job public.jobs;
  asset uuid := gen_random_uuid();
begin
  select * into strict job from public.claim_clipsme_job(60, 'export');
  if not public.complete_clipsme_export(job.workspace_id, job.project_id, job.id, job.lease_id, asset, 32768, 15000) then
    raise exception 'The active worker could not publish the export';
  end if;
  if not exists (select 1 from public.jobs where id = job.id and status = 'succeeded' and output_id = asset) then
    raise exception 'Publishing did not atomically record job completion';
  end if;
  if public.complete_clipsme_export(job.workspace_id, job.project_id, job.id, job.lease_id, gen_random_uuid(), 32768, 15000) then
    raise exception 'One lease published an export twice';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('test.invite', public.invite_clipsme_member(
  current_setting('test.workspace_one')::uuid, 'viewer@example.com', 'viewer'), true);
do $$
begin
  begin
    perform public.accept_clipsme_invitation(current_setting('test.invite'));
    raise exception 'An invitation was transferable to another email';
  exception when insufficient_privilege then null;
  end;
end;
$$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select public.accept_clipsme_invitation(current_setting('test.invite'));
select public.accept_clipsme_invitation(current_setting('test.invite'));
do $$
begin
  if (select count(*) from public.workspaces) <> 2 then
    raise exception 'Accepting an invitation did not grant workspace visibility';
  end if;
  if exists (select 1 from public.workspace_invitations) then
    raise exception 'A viewer can read workspace invitations';
  end if;
  perform public.review_clipsme_clip(current_setting('test.workspace_one')::uuid,
    '00000000-0000-0000-0000-000000000010', '00000000-0000-0000-0000-000000000011', 'comment', 'Ready to review');
  if (select count(*) from public.clip_reviews) <> 1 then
    raise exception 'A member cannot write or read a shared clip review';
  end if;
end;
$$;

reset role;
delete from public.workspaces where id = current_setting('test.workspace_one')::uuid;
do $$
begin
  if exists (select 1 from public.jobs where workspace_id = current_setting('test.workspace_one')::uuid)
     or exists (select 1 from public.media_assets where workspace_id = current_setting('test.workspace_one')::uuid)
     or exists (select 1 from public.clip_reviews where workspace_id = current_setting('test.workspace_one')::uuid) then
    raise exception 'Deleted workspace left accessible application records';
  end if;
end;
$$;
set local role authenticated;
do $$
begin
  if exists (select 1 from storage.objects) then
    raise exception 'Workspace deletion left a readable private object';
  end if;
end;
$$;

rollback;
