-- ============================================================================
-- Oltrix Education LMS - 08: original / MRP price for offer display
--   * courses.compare_at_price_paise (optional) is the struck-through
--     original price. When it is higher than price_paise, the catalogue,
--     course page and paywall show "<s>Rs. 1,999</s> 95% OFF" beside Rs. 99.
--   * Advanced Excel gets Rs. 1,999 (199900 paise) as its original price.
-- ============================================================================

alter table public.courses
  add column if not exists compare_at_price_paise integer;

alter table public.courses
  drop constraint if exists courses_compare_price_check;

alter table public.courses
  add constraint courses_compare_price_check
  check (compare_at_price_paise is null or (compare_at_price_paise > 0 and compare_at_price_paise <= 100000000));

update public.courses
set compare_at_price_paise = 199900
where slug = 'advanced-excel'
  and compare_at_price_paise is null;

-- ---------------------------------------------------------------------------
-- Refreshed RPCs (public catalogue, course detail, learning paywall)
-- ---------------------------------------------------------------------------

create or replace function public.get_public_courses()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(row_data order by sort_order, created_at), '[]'::jsonb)
  from (
    select
      c.sort_order,
      c.created_at,
      jsonb_build_object(
        'id', c.id,
        'slug', c.slug,
        'title', c.title,
        'short_description', c.short_description,
        'description', c.description,
        'thumbnail_url', c.thumbnail_url,
        'price_paise', c.price_paise,
        'compare_at_price_paise', c.compare_at_price_paise,
        'currency', c.currency,
        'duration_label', c.duration_label,
        'level', c.level,
        'chapter_count', (
          select count(*)::int from public.chapters ch
          where ch.course_id = c.id and ch.is_published and not ch.is_intro
        ),
        'lesson_count', (
          select count(*)::int
          from public.lessons l
          join public.chapters ch on ch.id = l.chapter_id and ch.is_published and not ch.is_intro
          where l.course_id = c.id and l.is_published
        ),
        'total_duration_seconds', (
          select coalesce(sum(l.duration_seconds), 0)::int
          from public.lessons l
          join public.chapters ch on ch.id = l.chapter_id and ch.is_published and not ch.is_intro
          where l.course_id = c.id and l.is_published
        ),
        'enrolled', exists (
          select 1 from public.course_enrolments e
          where e.course_id = c.id and e.user_id = auth.uid()
        )
      ) as row_data
    from public.courses c
    where c.is_published
  ) s;
$$;

create or replace function public.get_public_course(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id,
    'slug', c.slug,
    'title', c.title,
    'short_description', c.short_description,
    'description', c.description,
    'thumbnail_url', c.thumbnail_url,
    'price_paise', c.price_paise,
    'compare_at_price_paise', c.compare_at_price_paise,
    'currency', c.currency,
    'duration_label', c.duration_label,
    'level', c.level,
    'chapter_count', (
      select count(*)::int from public.chapters ch
      where ch.course_id = c.id and ch.is_published and not ch.is_intro
    ),
    'lesson_count', (
      select count(*)::int
      from public.lessons l
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published and not ch.is_intro
      where l.course_id = c.id and l.is_published
    ),
    'total_duration_seconds', (
      select coalesce(sum(l.duration_seconds), 0)::int
      from public.lessons l
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published and not ch.is_intro
      where l.course_id = c.id and l.is_published
    ),
    'enrolled', exists (
      select 1 from public.course_enrolments e
      where e.course_id = c.id and e.user_id = auth.uid()
    ),
    'chapters', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ch.id,
        'title', ch.title,
        'description', ch.description,
        'position', ch.position,
        'is_intro', ch.is_intro,
        'lessons', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', l.id,
            'title', l.title,
            'description', l.description,
            'position', l.position,
            'duration_seconds', l.duration_seconds
          ) order by l.position, l.created_at)
          from public.lessons l
          where l.chapter_id = ch.id and l.is_published
        ), '[]'::jsonb)
      ) order by ch.position, ch.created_at)
      from public.chapters ch
      where ch.course_id = c.id and ch.is_published
    ), '[]'::jsonb)
  )
  from public.courses c
  where c.slug = p_slug and c.is_published;
$$;

create or replace function public.get_learning_course(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_course public.courses%rowtype;
  v_enrolled boolean;
  v_result jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'not_authenticated');
  end if;

  select * into v_course from public.courses where slug = p_slug;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;

  select exists (
    select 1 from public.course_enrolments e
    where e.user_id = auth.uid() and e.course_id = v_course.id
  ) into v_enrolled;

  if not v_enrolled then
    return jsonb_build_object(
      'error', 'not_enrolled',
      'course', jsonb_build_object(
        'id', v_course.id, 'slug', v_course.slug, 'title', v_course.title,
        'price_paise', v_course.price_paise,
        'compare_at_price_paise', v_course.compare_at_price_paise,
        'is_published', v_course.is_published
      )
    );
  end if;

  select jsonb_build_object(
    'course', jsonb_build_object(
      'id', v_course.id,
      'slug', v_course.slug,
      'title', v_course.title,
      'thumbnail_url', v_course.thumbnail_url,
      'duration_label', v_course.duration_label,
      'level', v_course.level,
      'is_published', v_course.is_published,
      'enrolled_at', e.created_at,
      'certificate', (
        select jsonb_build_object(
          'id', ca.id,
          'full_name', ca.full_name,
          'email', ca.email,
          'mobile', ca.mobile,
          'status', ca.status,
          'created_at', ca.created_at,
          'updated_at', ca.updated_at
        )
        from public.certificate_applications ca
        where ca.user_id = auth.uid() and ca.course_id = v_course.id
      )
    ),
    'chapters', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ch.id,
        'title', ch.title,
        'description', ch.description,
        'notes', ch.notes,
        'position', ch.position,
        'is_intro', ch.is_intro,
        'resources', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', r.id, 'title', r.title, 'file_name', r.file_name,
            'file_ext', r.file_ext, 'file_size_bytes', r.file_size_bytes
          ) order by r.created_at)
          from public.lesson_resources r
          where r.chapter_id = ch.id
        ), '[]'::jsonb),
        'lessons', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', l.id,
            'title', l.title,
            'description', l.description,
            'position', l.position,
            'duration_seconds', l.duration_seconds,
            'has_video', l.video_uid is not null,
            'resources', coalesce((
              select jsonb_agg(jsonb_build_object(
                'id', r.id, 'title', r.title, 'file_name', r.file_name,
                'file_ext', r.file_ext, 'file_size_bytes', r.file_size_bytes
              ) order by r.created_at)
              from public.lesson_resources r
              where r.lesson_id = l.id
            ), '[]'::jsonb),
            'progress', case when lp.user_id is null then null else jsonb_build_object(
              'position_seconds', lp.position_seconds,
              'duration_seconds', lp.duration_seconds,
              'completed', lp.completed,
              'completed_at', lp.completed_at,
              'opened_at', lp.opened_at,
              'updated_at', lp.updated_at
            ) end
          ) order by l.position, l.created_at)
          from public.lessons l
          left join public.lesson_progress lp
            on lp.lesson_id = l.id and lp.user_id = auth.uid()
          where l.chapter_id = ch.id and l.is_published
        ), '[]'::jsonb)
      ) order by ch.position, ch.created_at)
      from public.chapters ch
      where ch.course_id = v_course.id and ch.is_published
    ), '[]'::jsonb)
  ) into v_result
  from public.course_enrolments e
  where e.user_id = auth.uid() and e.course_id = v_course.id;

  return v_result;
end;
$$;

revoke all on function public.get_public_courses() from public;
revoke all on function public.get_public_course(text) from public;
revoke all on function public.get_learning_course(text) from public;

grant execute on function public.get_public_courses() to anon, authenticated;
grant execute on function public.get_public_course(text) to anon, authenticated;
grant execute on function public.get_learning_course(text) to authenticated;
