-- Department grouping and a persistent single Discord recruitment directory message.
alter table public.recruitment_opportunities
  add column if not exists service text not null default 'MPS';

update public.recruitment_opportunities
set service = case
  when lower(coalesce(title,'')) like '%fire%' or lower(coalesce(title,'')) like '%firefighter%' or lower(coalesce(title,'')) like '%fire investigation%' then 'LFB'
  when lower(coalesce(title,'')) like '%ambulance%' or lower(coalesce(title,'')) like '%paramedic%' or lower(coalesce(title,'')) like '%hart%' or lower(coalesce(title,'')) like '%emergency responder%' or lower(coalesce(title,'')) like '%medical technician%' then 'LAS'
  else 'MPS'
end
where service is null or service not in ('MPS','LFB','LAS');

alter table public.recruitment_opportunities
  drop constraint if exists recruitment_opportunities_service_check;
alter table public.recruitment_opportunities
  add constraint recruitment_opportunities_service_check check (service in ('MPS','LFB','LAS'));

create table if not exists public.lcfms_bot_messages (
  message_key text primary key,
  message_id text not null,
  channel_id text not null,
  updated_at timestamptz not null default now()
);

alter table public.lcfms_bot_messages enable row level security;
revoke all on public.lcfms_bot_messages from anon, authenticated;
grant all on public.lcfms_bot_messages to service_role;
