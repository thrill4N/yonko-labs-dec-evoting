-- Registry (Supabase Project A): the election-wide open/closed switch.
-- Same table as yonko-evoting-backend/sql/registry.sql. Safe to run more than once.
create table if not exists election_state (
  id        smallint primary key default 1 check (id = 1),
  status    text not null default 'not_open' check (status in ('not_open', 'open', 'closed')),
  opened_at timestamptz,
  closed_at timestamptz
);
insert into election_state (id) values (1) on conflict (id) do nothing;

-- Same lockdown as the other tables: no public Data API access.
alter table election_state enable row level security;
revoke all on table election_state from anon, authenticated;
