begin;

create table public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null check (char_length(email) between 3 and 254),
  role text not null check (role in ('editor', 'viewer')),
  token_hash bytea not null unique,
  created_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz
);
create index workspace_invitations_workspace_idx on public.workspace_invitations(workspace_id, expires_at);

create table public.clip_reviews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  project_id uuid not null,
  clip_id uuid not null,
  reviewer_id uuid references auth.users(id) on delete set null,
  decision text not null check (decision in ('comment', 'approved', 'changes_requested')),
  body text not null check (char_length(body) <= 4000 and (decision <> 'comment' or trim(body) <> '')),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, project_id, clip_id) references public.clips(workspace_id, project_id, id) on delete cascade
);
create index clip_reviews_clip_idx on public.clip_reviews(workspace_id, project_id, clip_id, created_at);

alter table public.workspace_invitations enable row level security;
alter table public.clip_reviews enable row level security;
revoke all on public.workspace_invitations, public.clip_reviews from anon, authenticated;
grant select (id, workspace_id, email, role, created_by, expires_at, accepted_by, accepted_at)
  on public.workspace_invitations to authenticated;
grant select on public.clip_reviews to authenticated;
create policy workspace_invitation_owner_read on public.workspace_invitations for select to authenticated
  using (clipsme_private.workspace_role(workspace_id) = 'owner');
create policy clip_review_member_read on public.clip_reviews for select to authenticated
  using (clipsme_private.workspace_role(workspace_id) is not null);

create function public.invite_clipsme_member(target_workspace uuid, invite_email text, member_role text default 'viewer')
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  normalized text := lower(trim(invite_email));
  token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if clipsme_private.workspace_role(target_workspace) is distinct from 'owner' then
    raise exception 'Workspace owner permission is required' using errcode = '42501';
  end if;
  if normalized is null or normalized !~ '^[^[:space:]@]+@[^[:space:]@]+$'
    or char_length(normalized) > 254 or member_role is null or member_role not in ('editor', 'viewer') then
    raise exception 'Invalid invitation' using errcode = '22023';
  end if;

  perform 1 from public.workspaces where id = target_workspace for no key update;
  if (select count(*) from public.workspace_invitations where workspace_id = target_workspace
      and accepted_at is null and expires_at > now()) >= 100 then
    raise exception 'Workspace invitation limit reached' using errcode = '54000';
  end if;
  insert into public.workspace_invitations(workspace_id, email, role, token_hash, created_by)
    values (target_workspace, normalized, member_role, sha256(convert_to(token, 'UTF8')), auth.uid());
  insert into public.workspace_audit_log(workspace_id, actor_id, event)
    values (target_workspace, auth.uid(), 'workspace.invitation_created');
  return token;
end;
$$;

create function public.accept_clipsme_invitation(invitation_token text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  verified_email text;
  invitation public.workspace_invitations;
begin
  select lower(email) into verified_email from auth.users where id = caller and email_confirmed_at is not null;
  if verified_email is null or invitation_token is null or invitation_token !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid or expired invitation' using errcode = '42501';
  end if;
  select * into invitation from public.workspace_invitations
    where token_hash = sha256(convert_to(invitation_token, 'UTF8')) and email = verified_email
      and expires_at > now()
    for update;
  if not found or (invitation.accepted_at is not null and invitation.accepted_by is distinct from caller) then
    raise exception 'Invalid or expired invitation' using errcode = '42501';
  end if;
  if invitation.accepted_at is null then
    insert into public.workspace_memberships(workspace_id, user_id, role)
      values (invitation.workspace_id, caller, invitation.role)
      on conflict (workspace_id, user_id) do nothing;
    update public.workspace_invitations set accepted_at = now(), accepted_by = caller where id = invitation.id;
    insert into public.workspace_audit_log(workspace_id, actor_id, event)
      values (invitation.workspace_id, caller, 'workspace.invitation_accepted');
  end if;
  return invitation.workspace_id;
end;
$$;

create function public.review_clipsme_clip(
  target_workspace uuid, target_project uuid, target_clip uuid, review_decision text, review_body text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  review_id uuid;
begin
  if clipsme_private.workspace_role(target_workspace) is null then
    raise exception 'Workspace membership is required' using errcode = '42501';
  end if;
  insert into public.clip_reviews(workspace_id, project_id, clip_id, reviewer_id, decision, body)
    values (target_workspace, target_project, target_clip, auth.uid(), review_decision, trim(review_body))
    returning id into review_id;
  return review_id;
end;
$$;

revoke all on function public.invite_clipsme_member(uuid, text, text),
  public.accept_clipsme_invitation(text), public.review_clipsme_clip(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.invite_clipsme_member(uuid, text, text),
  public.accept_clipsme_invitation(text), public.review_clipsme_clip(uuid, uuid, uuid, text, text) to authenticated;

commit;
