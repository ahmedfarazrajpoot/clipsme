-- Minimal Supabase role and schema fixture for tests on disposable PostgreSQL.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to authenticated;
create schema storage;
create table storage.buckets(id text primary key, name text not null, public boolean, file_size_limit bigint);
create table storage.objects(bucket_id text not null, name text not null, primary key(bucket_id, name));
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select on storage.objects to authenticated;
