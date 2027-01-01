-- ============================================================================
-- Oltrix Education LMS - 02: table privileges, Row Level Security, storage
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Lock down default Supabase privileges, then grant only what is needed.
--    (RLS policies below decide which ROWS those privileges can touch.)
-- ---------------------------------------------------------------------------
revoke all on table public.profiles          from anon, authenticated;
revoke all on table public.admin_roles       from anon, authenticated;
revoke all on table public.courses           from anon, authenticated;
revoke all on table public.chapters          from anon, authenticated;
revoke all on table public.lessons           from anon, authenticated;
revoke all on table public.lesson_resources  from anon, authenticated;
revoke all on table public.payments          from anon, authenticated;
revoke all on table public.course_enrolments from anon, authenticated;
revoke all on table public.lesson_progress   from anon, authenticated;
revoke all on table public.payment_events    from anon, authenticated;

-- profiles: read own, update own name only (email is not updatable by students)
grant select on table public.profiles to authenticated;
grant update (full_name) on table public.profiles to authenticated;

-- admin_roles: a user may only check whether they themselves are an admin
grant select on table public.admin_roles to authenticated;

-- courses / chapters / lessons / resources: admins write, students read published
grant select, insert, update, delete on table public.courses          to authenticated;
grant select, insert, update, delete on table public.chapters         to authenticated;
grant select, insert, update, delete on table public.lessons          to authenticated;
grant select, insert, update, delete on table public.lesson_resources to authenticated;

-- enrolments: read own, admins manage (manual enrol / revoke)
grant select, insert, update, delete on table public.course_enrolments to authenticated;

-- payments: read only (own rows for students, all rows for admins).
-- Writes happen ONLY through the SECURITY DEFINER functions / edge functions.
grant select on table public.payments to authenticated;

-- progress: students insert/update their own rows for courses they are enrolled in
grant select, insert, update on table public.lesson_progress to authenticated;

-- payment_events: no privileges for anon/authenticated at all.

-- ---------------------------------------------------------------------------
-- 2. Enable RLS on every table
-- ---------------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.admin_roles       enable row level security;
alter table public.courses           enable row level security;
alter table public.chapters          enable row level security;
alter table public.lessons           enable row level security;
alter table public.lesson_resources  enable row level security;
alter table public.payments          enable row level security;
alter table public.course_enrolments enable row level security;
alter table public.lesson_progress   enable row level security;
alter table public.payment_events    enable row level security;

-- ---------------------------------------------------------------------------
-- 3. profiles
-- ---------------------------------------------------------------------------
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 4. admin_roles
-- ---------------------------------------------------------------------------
create policy "admin_roles_select_own"
  on public.admin_roles for select
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 5. courses
-- ---------------------------------------------------------------------------
create policy "courses_select_published_or_owned"
  on public.courses for select
  to authenticated
  using (
    is_published
    or public.has_course_access(id)
    or (select public.is_admin())
  );

create policy "courses_admin_insert"
  on public.courses for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "courses_admin_update"
  on public.courses for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "courses_admin_delete"
  on public.courses for delete
  to authenticated
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 6. chapters
-- ---------------------------------------------------------------------------
create policy "chapters_select_enrolled_or_admin"
  on public.chapters for select
  to authenticated
  using (
    (select public.is_admin())
    or (is_published and public.has_course_access(course_id))
  );

create policy "chapters_admin_insert"
  on public.chapters for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "chapters_admin_update"
  on public.chapters for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "chapters_admin_delete"
  on public.chapters for delete
  to authenticated
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 7. lessons
-- ---------------------------------------------------------------------------
create policy "lessons_select_enrolled_or_admin"
  on public.lessons for select
  to authenticated
  using (
    (select public.is_admin())
    or (is_published and public.has_course_access(course_id))
  );

create policy "lessons_admin_insert"
  on public.lessons for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "lessons_admin_update"
  on public.lessons for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "lessons_admin_delete"
  on public.lessons for delete
  to authenticated
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 8. lesson_resources
-- ---------------------------------------------------------------------------
create policy "resources_select_enrolled_or_admin"
  on public.lesson_resources for select
  to authenticated
  using (
    (select public.is_admin())
    or (
      public.has_course_access(course_id)
      and (
        (lesson_id is not null and exists (
          select 1 from public.lessons l
          where l.id = lesson_id and l.is_published
        ))
        or
        (chapter_id is not null and exists (
          select 1 from public.chapters ch
          where ch.id = chapter_id and ch.is_published
        ))
      )
    )
  );

create policy "resources_admin_insert"
  on public.lesson_resources for insert
  to authenticated
  with check ((select public.is_admin()));

create policy "resources_admin_update"
  on public.lesson_resources for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "resources_admin_delete"
  on public.lesson_resources for delete
  to authenticated
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 9. course_enrolments
-- ---------------------------------------------------------------------------
create policy "enrolments_select_own_or_admin"
  on public.course_enrolments for select
  to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Only admins can create manual enrolments, and only with source = 'admin'.
-- Paid enrolments are created exclusively by confirm_course_payment().
create policy "enrolments_admin_insert"
  on public.course_enrolments for insert
  to authenticated
  with check ((select public.is_admin()) and source = 'admin');

create policy "enrolments_admin_update"
  on public.course_enrolments for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "enrolments_admin_delete"
  on public.course_enrolments for delete
  to authenticated
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 10. payments (SELECT only; no INSERT/UPDATE/DELETE grants or policies)
-- ---------------------------------------------------------------------------
create policy "payments_select_own_or_admin"
  on public.payments for select
  to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 11. lesson_progress
-- ---------------------------------------------------------------------------
create policy "progress_select_own_or_admin"
  on public.lesson_progress for select
  to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "progress_insert_own_enrolled"
  on public.lesson_progress for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and public.has_course_access(course_id)
    and exists (
      select 1
      from public.lessons l
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published
      where l.id = lesson_id
        and l.course_id = lesson_progress.course_id
        and l.is_published
    )
  );

create policy "progress_update_own_enrolled"
  on public.lesson_progress for update
  to authenticated
  using (user_id = (select auth.uid()) and public.has_course_access(course_id))
  with check (
    user_id = (select auth.uid())
    and public.has_course_access(course_id)
    and exists (
      select 1
      from public.lessons l
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published
      where l.id = lesson_id
        and l.course_id = lesson_progress.course_id
        and l.is_published
    )
  );

-- ---------------------------------------------------------------------------
-- 12. payment_events - RLS on, no policies => only service_role can touch it.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 13. Storage buckets + policies
--     course-thumbnails : public read images for course cards
--     course-materials  : private files, downloadable only via signed URLs
--                         issued by the resource-download edge function
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('course-thumbnails', 'course-thumbnails', true, 3145728,
   array['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  ('course-materials', 'course-materials', false, 26214400, null)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Thumbnails: anyone may read; only admins may write.
create policy "thumbnails_public_read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'course-thumbnails');

create policy "thumbnails_admin_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'course-thumbnails' and (select public.is_admin()));

create policy "thumbnails_admin_update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'course-thumbnails' and (select public.is_admin()))
  with check (bucket_id = 'course-thumbnails' and (select public.is_admin()));

create policy "thumbnails_admin_delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'course-thumbnails' and (select public.is_admin()));

-- Materials: private. Only admins can list/upload/replace/delete directly.
-- Students download through short-lived signed URLs from the edge function.
create policy "materials_admin_select"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'course-materials' and (select public.is_admin()));

create policy "materials_admin_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'course-materials' and (select public.is_admin()));

create policy "materials_admin_update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'course-materials' and (select public.is_admin()))
  with check (bucket_id = 'course-materials' and (select public.is_admin()));

create policy "materials_admin_delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'course-materials' and (select public.is_admin()));
