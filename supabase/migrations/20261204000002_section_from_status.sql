-- Section (Strategy / Execution) is now always derived from status.
--
-- Migration 008 added requests_section_sync, but it only ran on "update of
-- status", so changing section on its own (the old dropdown on the request
-- page) could leave a request In Production in the Strategy queue. The column
-- stays because RLS (sees_stage), approve_request, the queues and the MCP
-- tools read it; it just can't be set by hand any more.
--
--   New, In Strategy                                   → Strategy
--   Ready for Execution, In Production, Scheduled, Posted → Execution
--   On Hold                                            → keeps the section it had

create or replace function public.sync_request_section() returns trigger
language plpgsql as $$
begin
  if new.status in ('New', 'In Strategy') then
    new.section := 'Strategy';
  elsif new.status in ('Ready for Execution', 'In Production', 'Scheduled', 'Posted') then
    new.section := 'Execution';
  elsif tg_op = 'UPDATE' then
    new.section := old.section;               -- On Hold: stay where it was
  else
    new.section := coalesce(new.section, 'Strategy'); -- created straight into On Hold
  end if;
  return new;
end $$;

-- Run on every insert and update (not just status changes), so a direct write
-- to section is always overridden. Name sorts after requests_guard* so the
-- permission guards still see what the caller actually sent.
drop trigger if exists requests_section_sync on public.requests;
create trigger requests_section_sync before insert or update on public.requests
  for each row execute function public.sync_request_section();

-- One-time backfill of rows that drifted. requests_log is paused so this
-- doesn't write a "details edited" line into every request's activity.
alter table public.requests disable trigger requests_log;
update public.requests set section = case
    when status in ('New', 'In Strategy') then 'Strategy'
    else 'Execution' end
  where status <> 'On Hold'
    and section is distinct from case when status in ('New', 'In Strategy') then 'Strategy' else 'Execution' end;
alter table public.requests enable trigger requests_log;
