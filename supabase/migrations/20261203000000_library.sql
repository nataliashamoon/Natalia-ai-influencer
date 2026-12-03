-- Library: every piece of content a user makes, saved to their account.
--
-- Rows hold metadata (and, for Shorts projects, the project JSON: transcript,
-- clips, captions). Media lives in the private `library` Storage bucket under
-- <user id>/…, so each user can only ever reach their own files.
-- Influencers themselves stay in public.influencers; only their generated
-- photos/videos get rows here (kind = 'influencer_media').

create table if not exists public.library_items (
  user_id       uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id            text        not null,               -- stable client id, e.g. short:<pid>, clip:<pid>:<cid>
  kind          text        not null check (kind in ('short', 'clip', 'ugc', 'dub', 'thumbnail', 'influencer_media')),
  parent_id     text,                                -- clip/dub/thumbnail → short:<pid>
  influencer_id text,
  title         text        not null default '',
  media_type    text        check (media_type in ('video', 'image')),
  media_path    text,                                -- object name in the `library` bucket
  media_bytes   bigint      not null default 0,
  poster_path   text,
  source_url    text,                                -- where it came from (e.g. Higgsfield CDN)
  sig           text,                                -- what was uploaded (render key, source URL…), to skip re-uploads
  status        text        not null default 'ok'    -- ok | pending | local_only | too_large | over_quota | copy_failed
                check (status in ('ok', 'pending', 'local_only', 'too_large', 'over_quota', 'copy_failed')),
  data          jsonb       not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz,                         -- tombstone so a re-import doesn't bring it back
  primary key (user_id, id)
);

create index if not exists library_items_recent on public.library_items (user_id, updated_at desc) where deleted_at is null;
create index if not exists library_items_parent on public.library_items (user_id, parent_id) where parent_id is not null;

alter table public.library_items enable row level security;

drop policy if exists "library_items_select_own" on public.library_items;
drop policy if exists "library_items_insert_own" on public.library_items;
drop policy if exists "library_items_update_own" on public.library_items;
drop policy if exists "library_items_delete_own" on public.library_items;
create policy "library_items_select_own" on public.library_items for select to authenticated using ((select auth.uid()) = user_id);
create policy "library_items_insert_own" on public.library_items for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "library_items_update_own" on public.library_items for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "library_items_delete_own" on public.library_items for delete to authenticated using ((select auth.uid()) = user_id);

-- Private bucket. 50 MB is the Free plan's per-file ceiling; raise it (and
-- VITE_LIBRARY_MAX_FILE_MB) on Pro if source videos should sync too.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('library', 'library', false, 52428800, array['video/*', 'image/*'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Objects must sit under the caller's own user-id folder.
drop policy if exists "library_objects_select_own" on storage.objects;
drop policy if exists "library_objects_insert_own" on storage.objects;
drop policy if exists "library_objects_update_own" on storage.objects;
drop policy if exists "library_objects_delete_own" on storage.objects;
create policy "library_objects_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "library_objects_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "library_objects_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "library_objects_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'library' and (storage.foldername(name))[1] = (select auth.uid())::text);
