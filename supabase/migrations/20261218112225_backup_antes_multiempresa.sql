create schema if not exists backup_20261218;
revoke all on schema backup_20261218 from public, anon, authenticated;
do $b$
declare t text;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
    execute format('create table backup_20261218.%I as table public.%I', t, t);
  end loop;
  execute 'create table backup_20261218.storage_objects as select id, bucket_id, name, owner, metadata, created_at from storage.objects';
  execute 'create table backup_20261218.auth_users as select id, email, created_at from auth.users';
end $b$;