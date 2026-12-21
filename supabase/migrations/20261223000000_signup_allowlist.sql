-- SkyPrep is a two-person study app, so public sign-up is a privacy hole:
-- anyone could create an account and probe the user directory. Seed the
-- allowlist from the accounts that already exist, then reject new emails until
-- the owner adds them explicitly.

create schema if not exists private;

create table if not exists private.allowed_emails (
  email text primary key,
  created_at timestamptz not null default now()
);

insert into private.allowed_emails (email)
select distinct lower(email)
from auth.users
where email is not null
on conflict (email) do nothing;

create or replace function private.enforce_allowed_signup()
returns trigger
language plpgsql
security definer
set search_path = private, public
as $$
begin
  if new.email is null
     or not exists (
       select 1 from private.allowed_emails a
       where a.email = lower(new.email)
     ) then
    raise exception 'SkyPrep is invite-only. Ask the owner to add your email first.';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_allowed_signup on auth.users;
create trigger enforce_allowed_signup
  before insert on auth.users
  for each row execute function private.enforce_allowed_signup();

revoke all on schema private from public, anon, authenticated;
revoke all on private.allowed_emails from public, anon, authenticated;
revoke all on function private.enforce_allowed_signup() from public, anon, authenticated;

notify pgrst, 'reload schema';
