-- Picklr Media Hub — Ideas: a brain-dump space where you talk to Claude and it
-- sorts, connects, prioritizes and plans your ideas.
--
--   section.ideas  can open Ideas (their own ideas + ideas shared with the team)
--   ideas.ai       can use Claude on the Ideas page (calls the ideas-ai function)
-- Media teams + managers get both by default; team members don't.
--
-- Ideas are PRIVATE to the person who wrote them unless they share them with
-- the team (visibility = 'team'). Only the owner edits an idea (the admin can
-- tidy shared ones). Each person's chat with Claude is private to them.

create table public.ideas (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  title        text not null check (length(title) between 1 and 200),
  body         text not null default '' check (length(body) <= 20000),
  category     text check (length(category) <= 40),
  tags         text[] not null default '{}',
  status       text not null default 'Spark'
                 check (status in ('Spark', 'Exploring', 'Planned', 'Doing', 'Done', 'Parked')),
  priority     text check (priority in ('Now', 'Next', 'Later', 'Someday')),
  impact       smallint check (impact between 1 and 5),
  effort       smallint check (effort between 1 and 5),
  pillar       text references public.pillars (name) on update cascade,
  target_date  date,
  next_steps   jsonb not null default '[]' check (jsonb_typeof(next_steps) = 'array'),
  plan         text not null default '' check (length(plan) <= 20000),
  visibility   text not null default 'private' check (visibility in ('private', 'team')),
  request_id   uuid references public.requests (id) on delete set null,
  archived     boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index ideas_owner_idx on public.ideas (owner_id, updated_at desc);
create index ideas_team_idx on public.ideas (visibility) where visibility = 'team';

-- Connections between ideas ("these two belong together", "this unlocks that")
create table public.idea_links (
  a_id        uuid not null references public.ideas (id) on delete cascade,
  b_id        uuid not null references public.ideas (id) on delete cascade,
  reason      text check (length(reason) <= 300),
  created_by  uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  primary key (a_id, b_id),
  check (a_id < b_id)            -- one row per pair, stored in a fixed order
);
create index idea_links_b_idx on public.idea_links (b_id);

-- Each person's brain-dump chat with Claude (private to them)
create table public.idea_messages (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  role        text not null check (role in ('user', 'assistant')),
  body        text not null check (length(body) <= 30000),
  actions     jsonb not null default '[]' check (jsonb_typeof(actions) = 'array'),
  created_at  timestamptz not null default now()
);
create index idea_messages_user_idx on public.idea_messages (user_id, created_at desc);

-- Owner and timestamps can't be faked or changed
create or replace function public.ideas_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.owner_id := coalesce(auth.uid(), new.owner_id);
    new.created_at := now();
  else
    new.owner_id := old.owner_id;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger ideas_before_write before insert or update on public.ideas
  for each row execute function public.ideas_before_write();

-- Only sharing shows up in the admin's activity log (private ideas stay private)
create or replace function public.log_idea_sharing() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.visibility = 'team' and (tg_op = 'INSERT' or old.visibility = 'private') then
    perform log_activity('idea.shared', 'idea', new.id::text, format('Idea "%s" shared with the team', new.title));
  end if;
  return new;
end $$;
create trigger ideas_log_sharing after insert or update of visibility on public.ideas
  for each row execute function public.log_idea_sharing();

create or replace function public.can_see_idea(iid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from ideas i where i.id = iid and is_active() and has_perm('section.ideas')
    and (i.owner_id = auth.uid() or i.visibility = 'team'));
$$;

alter table public.ideas         enable row level security;
alter table public.idea_links    enable row level security;
alter table public.idea_messages enable row level security;

create policy "read ideas" on public.ideas for select to authenticated
  using (public.is_active() and has_perm('section.ideas') and (owner_id = auth.uid() or visibility = 'team'));
create policy "add ideas" on public.ideas for insert to authenticated
  with check (public.is_active() and has_perm('section.ideas'));
create policy "edit ideas" on public.ideas for update to authenticated
  using (public.is_active() and has_perm('section.ideas') and (owner_id = auth.uid() or (public.is_admin() and visibility = 'team')))
  with check (has_perm('section.ideas'));
create policy "delete ideas" on public.ideas for delete to authenticated
  using (owner_id = auth.uid() or (public.is_admin() and visibility = 'team'));

-- Links: visible when you can see both ideas; you can connect any two you can
-- see as long as one of them is yours
create policy "read idea links" on public.idea_links for select to authenticated
  using (public.can_see_idea(a_id) and public.can_see_idea(b_id));
create policy "add idea links" on public.idea_links for insert to authenticated
  with check (public.can_see_idea(a_id) and public.can_see_idea(b_id)
    and exists (select 1 from public.ideas i where i.id in (a_id, b_id) and i.owner_id = auth.uid()));
create policy "remove idea links" on public.idea_links for delete to authenticated
  using (created_by = auth.uid() or public.is_admin()
    or exists (select 1 from public.ideas i where i.id in (a_id, b_id) and i.owner_id = auth.uid()));

create policy "read my idea chat" on public.idea_messages for select to authenticated
  using (user_id = auth.uid());
create policy "write my idea chat" on public.idea_messages for insert to authenticated
  with check (user_id = auth.uid() and public.is_active() and has_perm('section.ideas'));
create policy "clear my idea chat" on public.idea_messages for delete to authenticated
  using (user_id = auth.uid());

grant select, insert, update, delete on public.ideas to authenticated;
grant select, insert, delete on public.idea_links to authenticated;
grant select, insert, delete on public.idea_messages to authenticated;

-- Default access
update public.role_presets set permissions = permissions || array['section.ideas', 'ideas.ai']
  where role in ('admin', 'manager', 'strategy', 'execution');
update public.role_presets set permissions = permissions || array['section.ideas']
  where role = 'claude';
update public.profiles set permissions = permissions || array['section.ideas', 'ideas.ai']
  where role in ('admin', 'manager', 'strategy', 'execution') and not 'section.ideas' = any (permissions);
update public.profiles set permissions = permissions || array['section.ideas']
  where role = 'claude' and not 'section.ideas' = any (permissions);
