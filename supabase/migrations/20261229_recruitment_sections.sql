-- Lets the person creating a career choose where it is listed.
-- Safe to run more than once. Existing careers are left as they are.
alter table public.recruitment_opportunities
  add column if not exists division text,
  add column if not exists category text;

alter table public.recruitment_opportunities
  drop constraint if exists recruitment_opportunities_division_check;
alter table public.recruitment_opportunities
  add constraint recruitment_opportunities_division_check
  check (division in ('Met Operations','Specialist Operations','Frontline Policing'));

alter table public.recruitment_opportunities
  drop constraint if exists recruitment_opportunities_category_check;
alter table public.recruitment_opportunities
  add constraint recruitment_opportunities_category_check
  check (category in ('command','specialist'));

notify pgrst, 'reload schema';
