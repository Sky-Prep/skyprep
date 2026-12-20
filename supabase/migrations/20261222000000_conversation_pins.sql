-- Per-user conversation pins. Pinned chats stay above the newest-first list.
alter table public.conversation_members
  add column if not exists pinned_at timestamptz;
