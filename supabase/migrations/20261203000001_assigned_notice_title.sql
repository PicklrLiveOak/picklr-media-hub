-- Picklr Media Hub — "You're assigned to <request name>" instead of "#N"
--   The headline (and the push) now names the request; the number moves to the
--   second line. Old assignment notices are rewritten the same way.

create or replace function public.on_request_assigned() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select number, title into r from requests where id = new.request_id;
  perform notify_users(array[new.user_id], 'request.assigned',
    format('You''re assigned to %s', coalesce(nullif(trim(r.title), ''), '#' || r.number)),
    format('Request #%s', r.number), format('/r/%s', r.number));
  insert into chat_members (chat_id, user_id, last_read_at)
    select c.id, new.user_id, '-infinity' from chats c where c.request_id = new.request_id
    on conflict do nothing;
  return new;
end $$;

update public.notifications n
set title = format('You''re assigned to %s', coalesce(nullif(trim(r.title), ''), '#' || r.number)),
    body  = format('Request #%s', r.number)
from public.requests r
where n.kind = 'request.assigned' and n.link = format('/r/%s', r.number);
