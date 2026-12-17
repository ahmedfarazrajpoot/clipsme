begin;

create function public.submit_clipsme_export(
  target_workspace uuid, target_project uuid, source_asset uuid, request_key text,
  clip_start_ms bigint, clip_end_ms bigint, clip_title text, ratio text, focus_x real
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  existing public.jobs;
  draft public.clips;
  clip_settings jsonb := jsonb_build_object('ratio', ratio, 'focus_x', focus_x);
begin
  if coalesce(clipsme_private.workspace_role(target_workspace), '') not in ('owner', 'editor') then
    raise exception 'Workspace edit permission is required' using errcode = '42501';
  end if;
  if request_key is null or request_key !~ '^[a-zA-Z0-9_-]{1,128}$'
    or ratio is null or ratio not in ('9:16','16:9','1:1') or focus_x is null or focus_x not between 0 and 1 then
    raise exception 'Invalid export options' using errcode = '22023';
  end if;

  perform 1 from public.workspaces where id = target_workspace for no key update;
  select * into existing from public.jobs
    where workspace_id = target_workspace and project_id = target_project and idempotency_key = request_key;
  if found then
    select * into draft from public.clips where (workspace_id, project_id, id) =
      (target_workspace, target_project, existing.clip_id);
    if not found or existing.kind <> 'export' or draft.source_id is distinct from source_asset
      or draft.start_ms is distinct from clip_start_ms or draft.end_ms is distinct from clip_end_ms
      or draft.title is distinct from clip_title or draft.settings is distinct from clip_settings then
      raise exception 'This request key belongs to a different job' using errcode = '23505';
    end if;
    return existing.id;
  end if;

  insert into public.clips(workspace_id, project_id, source_id, start_ms, end_ms, title, settings)
    values (target_workspace, target_project, source_asset, clip_start_ms, clip_end_ms, clip_title, clip_settings)
    returning * into draft;
  return public.request_clipsme_export(target_workspace, target_project, draft.id, request_key);
end;
$$;

revoke all on function public.submit_clipsme_export(uuid, uuid, uuid, text, bigint, bigint, text, text, real)
  from public, anon;
grant execute on function public.submit_clipsme_export(uuid, uuid, uuid, text, bigint, bigint, text, text, real)
  to authenticated;

commit;
