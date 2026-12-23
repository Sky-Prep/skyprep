-- Keep large profile and chat images out of hot list payloads. The full data
-- URLs remain available for the owner/editor, but cards use small thumbnails
-- and plain https URLs only.

alter table public.profiles
  add column if not exists avatar_thumb text not null default '',
  add column if not exists cover_thumb text not null default '';

alter table public.profiles
  add column if not exists avatar_card text generated always as (
    coalesce(nullif(avatar_thumb, ''), case when avatar_url ~* '^https?://' then avatar_url else '' end)
  ) stored,
  add column if not exists cover_card text generated always as (
    coalesce(nullif(cover_thumb, ''), case when cover_url ~* '^https?://' then cover_url else '' end)
  ) stored;

alter table public.conversations
  add column if not exists photo_thumb text not null default '';

alter table public.conversations
  add column if not exists photo_card text generated always as (
    coalesce(nullif(photo_thumb, ''), case when photo ~* '^https?://' then photo else '' end)
  ) stored,
  add column if not exists theme_public jsonb generated always as (
    coalesce(theme, '{}'::jsonb) - 'photo' - 'photoThumb'
  ) stored;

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
    p.avatar_card,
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

notify pgrst, 'reload schema';
