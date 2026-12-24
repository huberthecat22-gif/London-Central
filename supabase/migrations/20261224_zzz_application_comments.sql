-- Reviewer comments on career applications. The applicant can read comments on their own application.
-- Safe to re-run.
create table if not exists public.recruitment_application_comments (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.recruitment_applications(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists recruitment_application_comments_app_idx
  on public.recruitment_application_comments (application_id, created_at);
alter table public.recruitment_application_comments enable row level security;
revoke all on public.recruitment_application_comments from anon;
grant select, insert on public.recruitment_application_comments to authenticated;
grant all on public.recruitment_application_comments to service_role;

drop policy if exists "Reviewers and the applicant read comments" on public.recruitment_application_comments;
create policy "Reviewers and the applicant read comments" on public.recruitment_application_comments
  for select to authenticated
  using (
    public.lcfms_can_manage_recruitment()
    or exists (select 1 from public.recruitment_applications a where a.id = application_id and a.applicant_id = auth.uid())
  );

drop policy if exists "Reviewers add comments" on public.recruitment_application_comments;
create policy "Reviewers add comments" on public.recruitment_application_comments
  for insert to authenticated
  with check (author_id = auth.uid() and public.lcfms_can_manage_recruitment());

-- Status changes by reviewers.
grant select, insert, update on public.recruitment_applications to authenticated;
drop policy if exists "Recruitment creators update application status" on public.recruitment_applications;
create policy "Recruitment creators update application status" on public.recruitment_applications
  for update to authenticated
  using (public.lcfms_can_manage_recruitment()) with check (public.lcfms_can_manage_recruitment());
drop policy if exists "Applicants and recruitment creators read applications" on public.recruitment_applications;
create policy "Applicants and recruitment creators read applications" on public.recruitment_applications
  for select to authenticated
  using (applicant_id = auth.uid() or public.lcfms_can_manage_recruitment());
