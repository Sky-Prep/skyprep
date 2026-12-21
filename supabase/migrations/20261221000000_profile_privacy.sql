-- Keep profile rows private: self, study buddies, and people connected through
-- a visible story. Exact-email lookup stays available through a narrow RPC so
-- the add-a-buddy flow still works without exposing the whole profile table.

create or replace function public.can_view_profile(target_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select target_id = auth.uid()
    or public.shares_conversation_with(target_id)
    or exists (
      select 1
      from public.stories s
      where s.owner_id = target_id
        and public.can_view_story(s.id)
    )
    or exists (
      select 1
      from public.story_views v
      join public.stories s on s.id = v.story_id
      where v.user_id = target_id
        and s.owner_id = auth.uid()
    )
    or exists (
      select 1
      from public.story_reactions r
      join public.stories s on s.id = r.story_id
      where r.user_id = target_id
        and s.owner_id = auth.uid()
    );
$$;

revoke all on function public.can_view_profile(uuid) from public, anon;
grant execute on function public.can_view_profile(uuid) to authenticated;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles
  for select to authenticated using (public.can_view_profile(id));

-- Exact email lookup for adding a study buddy. Returns only the fields needed
-- to render a result and start a conversation; email is never returned.
create or replace function public.find_buddy_by_email(search_email text)
returns table (
  id uuid,
  name text,
  avatar_url text,
  accent text,
  buddy_code text,
  public_jwk jsonb,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.name,
    p.avatar_url,
    p.accent,
    p.buddy_code,
    p.public_jwk,
    p.created_at
  from auth.users u
  join public.profiles p on p.id = u.id
  where lower(u.email) = lower(btrim(search_email))
    and p.id <> auth.uid()
    and not (
      lower(coalesce(u.email, '')) like 'skyprep.test%'
      or lower(coalesce(u.email, '')) like 'skyprep_test%'
      or lower(coalesce(p.name, '')) like '%skyprep test%'
    )
  limit 1;
$$;

revoke all on function public.find_buddy_by_email(text) from public, anon;
grant execute on function public.find_buddy_by_email(text) to authenticated;


-- The email address lives only in auth.users. Keeping a duplicate here made it
-- readable through profile rows and realtime payloads.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_code text;
begin
  v_name := coalesce(
    nullif(new.raw_user_meta_data->>'name', ''),
    nullif(new.raw_user_meta_data->>'full_name', ''),
    split_part(coalesce(new.email, 'friend'), '@', 1)
  );
  loop
    v_code := 'SKY' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from public.profiles where buddy_code = v_code);
  end loop;
  insert into public.profiles (id, name, avatar_url, buddy_code)
  values (
    new.id,
    left(v_name, 80),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture', ''),
    v_code
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- Keep the legacy column for migration compatibility, but never store an email
-- in it again. Email lookups use auth.users through the RPC above.
create or replace function public.clear_profile_email()
returns trigger
language plpgsql
as $$
begin
  new.email := null;
  return new;
end;
$$;

drop trigger if exists profiles_clear_email on public.profiles;
create trigger profiles_clear_email
  before insert or update of email on public.profiles
  for each row execute function public.clear_profile_email();

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.clear_profile_email() from public, anon, authenticated;

update public.profiles set email = null where email is not null;

-- Email visibility is now decided by the server, not by a client toggle.
alter table public.profiles alter column show_email set default false;

notify pgrst, 'reload schema';
