-- Story media paths are owner/story/file. The old storage policy only checked
-- that the owner had *some* visible story, so a buddy could read a selected
-- story's file after viewing a different, broader story. Match the exact file.

create or replace function public.can_view_story_media(object_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.stories s
    join public.files f on f.id = s.file_id
    where f.bucket = 'story-media'
      and f.path = object_name
      and public.can_view_story(s.id)
  );
$$;

revoke all on function public.can_view_story_media(text) from public, anon;
grant execute on function public.can_view_story_media(text) to authenticated;

drop policy if exists story_media_read on storage.objects;
create policy story_media_read on storage.objects
  for select to authenticated using (
    bucket_id = 'story-media'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.can_view_story_media(name)
    )
  );

notify pgrst, 'reload schema';
