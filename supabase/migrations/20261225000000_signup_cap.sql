-- Open registration again, but stop after a configurable number of accounts.
-- The advisory lock makes the count-and-insert atomic so two simultaneous
-- sign-ups cannot both take the last slot.

drop trigger if exists enforce_allowed_signup on auth.users;
drop function if exists private.enforce_allowed_signup();
drop table if exists private.allowed_emails;

create table if not exists private.signup_settings (
  singleton boolean primary key default true check (singleton),
  max_accounts integer not null default 10 check (max_accounts between 1 and 100)
);

insert into private.signup_settings (singleton, max_accounts)
values (true, 10)
on conflict (singleton) do nothing;

create or replace function private.enforce_signup_cap()
returns trigger
language plpgsql
security definer
set search_path = private, public
as $$
declare
  cap integer;
begin
  perform pg_advisory_xact_lock(hashtext('skyprep.signup.cap')::bigint);
  select max_accounts into cap from private.signup_settings where singleton;
  if cap is null then
    cap := 10;
  end if;
  if (select count(*) from auth.users) >= cap then
    raise exception 'SkyPrep is full. The study group is limited to % accounts.', cap;
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_signup_cap on auth.users;
create trigger enforce_signup_cap
  before insert on auth.users
  for each row execute function private.enforce_signup_cap();

revoke all on schema private from public, anon, authenticated;
revoke all on private.signup_settings from public, anon, authenticated;
revoke all on function private.enforce_signup_cap() from public, anon, authenticated;

notify pgrst, 'reload schema';
