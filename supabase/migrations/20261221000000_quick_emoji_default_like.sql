-- Default the one-tap quick reaction to a like instead of a heart.
alter table public.conversations
  alter column quick_emoji set default '👍';

create table if not exists public.skyprep_migration_state (
  name text primary key,
  applied_at timestamptz not null default now()
);
alter table public.skyprep_migration_state enable row level security;

do $$
begin
  if not exists (
    select 1 from public.skyprep_migration_state
    where name = 'quick_emoji_default_like_20261221'
  ) then
    update public.conversations
      set quick_emoji = '👍'
      where quick_emoji = '❤️';

    insert into public.skyprep_migration_state(name)
      values ('quick_emoji_default_like_20261221');
  end if;
end $$;
