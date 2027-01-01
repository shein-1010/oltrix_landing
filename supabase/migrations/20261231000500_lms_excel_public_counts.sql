-- ============================================================================
-- Oltrix Education LMS - 05: public catalogue counts exclude the Introduction
-- item so the public cards/detail show "9 chapters - 9 lessons - 8h 45m".
-- ============================================================================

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

revoke all on function public.get_public_courses() from public;
revoke all on function public.get_public_course(text) from public;
grant execute on function public.get_public_courses() to anon, authenticated;
grant execute on function public.get_public_course(text) to anon, authenticated;
