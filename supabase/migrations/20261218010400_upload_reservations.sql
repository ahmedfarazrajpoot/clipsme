begin;

create index media_assets_workspace_idx on public.media_assets(workspace_id, expires_at);

create function public.reserve_clipsme_upload(target_workspace uuid, target_project uuid, asset_bytes bigint)
returns public.media_assets
language plpgsql security definer set search_path = ''
as $$
declare
  reserved public.media_assets;
begin
  if coalesce(clipsme_private.workspace_role(target_workspace), '') not in ('owner', 'editor') then
    raise exception 'Workspace edit permission is required' using errcode = '42501';
  end if;
  if asset_bytes is null or asset_bytes not between 1 and 157286400 then
    raise exception 'Upload size is outside the allowed range' using errcode = '22023';
  end if;

  perform 1 from public.workspaces where id = target_workspace for no key update;
  if (select coalesce(sum(byte_size), 0) from public.media_assets
      where workspace_id = target_workspace and status in ('pending', 'ready')
        and (expires_at is null or expires_at > now())) + asset_bytes > 3221225472 then
    raise exception 'Workspace storage quota reached' using errcode = '54000';
  end if;

  insert into public.media_assets(workspace_id, project_id, byte_size, expires_at)
    values (target_workspace, target_project, asset_bytes, now() + interval '2 hours')
    returning * into reserved;
  return reserved;
end;
$$;

create function public.complete_clipsme_upload(target_workspace uuid, target_project uuid, target_asset uuid, observed_bytes bigint)
returns boolean
language plpgsql set search_path = ''
as $$
begin
  update public.media_assets
    set status = 'ready', expires_at = null
    where (workspace_id, project_id, id) = (target_workspace, target_project, target_asset)
      and byte_size = observed_bytes and status = 'pending' and expires_at > now();
  return found;
end;
$$;

create function public.can_edit_clipsme_workspace(target_workspace uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(clipsme_private.workspace_role(target_workspace) in ('owner', 'editor'), false)
$$;

revoke all on function public.reserve_clipsme_upload(uuid, uuid, bigint),
  public.can_edit_clipsme_workspace(uuid) from public, anon;
grant execute on function public.reserve_clipsme_upload(uuid, uuid, bigint),
  public.can_edit_clipsme_workspace(uuid) to authenticated;
revoke all on function public.complete_clipsme_upload(uuid, uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.complete_clipsme_upload(uuid, uuid, uuid, bigint) to service_role;

commit;
