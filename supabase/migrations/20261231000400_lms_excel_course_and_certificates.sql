-- ============================================================================
-- Oltrix Education LMS - 04: the real 9-chapter Advanced Excel course
--   * chapter notes + an intro ("Introduction") chapter flag
--   * progress "opened_at" (opened/started tracking for sequential unlocking)
--   * practice workbook resource rows (files are uploaded to the private
--     course-materials bucket at the paths below)
--   * certificate_applications (end-of-course certificate requests)
--   * refreshed public/learning RPCs
--   * numeric Vimeo ids accepted in lessons.video_uid
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Schema additions
-- ---------------------------------------------------------------------------
alter table public.chapters
  add column if not exists notes text not null default ''
    check (char_length(notes) <= 20000);

alter table public.chapters
  add column if not exists is_intro boolean not null default false;

alter table public.lesson_progress
  add column if not exists opened_at timestamptz;

-- Vimeo video ids are numeric (e.g. 987654321), not 16+ char alphanumerics.
alter table public.lessons drop constraint if exists lessons_video_uid_check;
alter table public.lessons
  add constraint lessons_video_uid_check
  check (video_uid is null or video_uid ~ '^[0-9]{1,15}$');

-- ---------------------------------------------------------------------------
-- 2. Certificate applications (one per student + course)
-- ---------------------------------------------------------------------------
create table if not exists public.certificate_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 2 and 120),
  email text not null check (char_length(email) between 5 and 254),
  mobile text not null check (char_length(mobile) between 7 and 20),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'rejected')),
  admin_note text not null default '' check (char_length(admin_note) <= 1000),
  email_sent boolean not null default false,
  email_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, course_id)
);

create index if not exists certificate_applications_course_idx
  on public.certificate_applications (course_id, created_at desc);
create index if not exists certificate_applications_status_idx
  on public.certificate_applications (status, created_at desc);

drop trigger if exists certificate_applications_set_updated_at on public.certificate_applications;
create trigger certificate_applications_set_updated_at
  before update on public.certificate_applications
  for each row execute function public.set_updated_at();

revoke all on table public.certificate_applications from anon, authenticated;
grant select on table public.certificate_applications to authenticated;
grant update (status, admin_note) on table public.certificate_applications to authenticated;

alter table public.certificate_applications enable row level security;

drop policy if exists "certificates_select_own_or_admin" on public.certificate_applications;
create policy "certificates_select_own_or_admin"
  on public.certificate_applications for select
  to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "certificates_admin_update" on public.certificate_applications;
create policy "certificates_admin_update"
  on public.certificate_applications for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- 3. Refreshed RPCs
-- ---------------------------------------------------------------------------

-- Public catalogue: published courses with content counts (intro excluded from
-- the chapter count; its lesson still counts as a lesson).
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
          join public.chapters ch on ch.id = l.chapter_id and ch.is_published
          where l.course_id = c.id and l.is_published
        ),
        'total_duration_seconds', (
          select coalesce(sum(l.duration_seconds), 0)::int
          from public.lessons l
          join public.chapters ch on ch.id = l.chapter_id and ch.is_published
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

-- Public course detail page: metadata + outline (titles only, no notes/videos).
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
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published
      where l.course_id = c.id and l.is_published
    ),
    'total_duration_seconds', (
      select coalesce(sum(l.duration_seconds), 0)::int
      from public.lessons l
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published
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

-- Student dashboard: every enrolled course with live progress stats. Intro
-- chapters and their lessons are not counted towards course progress.
create or replace function public.get_my_learning()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(row_data order by last_activity desc), '[]'::jsonb)
  from (
    select
      coalesce(pc.last_accessed_at, e.created_at) as last_activity,
      jsonb_build_object(
        'course_id', c.id,
        'slug', c.slug,
        'title', c.title,
        'thumbnail_url', c.thumbnail_url,
        'duration_label', c.duration_label,
        'level', c.level,
        'is_published', c.is_published,
        'enrolled_at', e.created_at,
        'source', e.source,
        'total_lessons', coalesce(lc.total, 0),
        'completed_lessons', coalesce(pc.completed, 0),
        'in_progress_lessons', coalesce(pc.in_progress, 0),
        'progress_pct', case
          when coalesce(lc.total, 0) = 0 then 0
          else round(100.0 * coalesce(pc.completed, 0) / lc.total)::int
        end,
        'last_accessed_at', pc.last_accessed_at,
        'last_lesson_id', pc.last_lesson_id,
        'last_lesson_title', ll.title
      ) as row_data
    from public.course_enrolments e
    join public.courses c on c.id = e.course_id
    left join lateral (
      select count(*)::int as total
      from public.lessons l
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published and not ch.is_intro
      where l.course_id = c.id and l.is_published
    ) lc on true
    left join lateral (
      select
        count(*) filter (where lp.completed)::int as completed,
        count(*) filter (where not lp.completed and (lp.opened_at is not null or lp.position_seconds > 0))::int as in_progress,
        max(lp.updated_at) as last_accessed_at,
        (array_agg(lp.lesson_id order by lp.updated_at desc))[1] as last_lesson_id
      from public.lesson_progress lp
      join public.lessons l on l.id = lp.lesson_id and l.is_published
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published and not ch.is_intro
      where lp.user_id = auth.uid() and lp.course_id = c.id
    ) pc on true
    left join lateral (
      select l.title from public.lessons l where l.id = pc.last_lesson_id
    ) ll on true
    where e.user_id = auth.uid()
  ) s;
$$;

-- Learning interface: full curriculum + chapter notes + personal progress +
-- existing certificate application. Enrolment is checked inside the function.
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
        'price_paise', v_course.price_paise, 'is_published', v_course.is_published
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
revoke all on function public.get_my_learning() from public;
revoke all on function public.get_learning_course(text) from public;

grant execute on function public.get_public_courses() to anon, authenticated;
grant execute on function public.get_public_course(text) to anon, authenticated;
grant execute on function public.get_my_learning() to authenticated;
grant execute on function public.get_learning_course(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Replace the placeholder seed with the real course (from the course PDF)
-- ---------------------------------------------------------------------------
delete from public.chapters
where course_id = 'a0000000-0000-4000-8000-000000000001'
  and id in (
    'a1000000-0000-4000-8000-000000000001',
    'a1000000-0000-4000-8000-000000000002',
    'a1000000-0000-4000-8000-000000000003'
  );

update public.courses
set
  title = 'Advanced Excel',
  short_description = 'Excel for Data Analytics - a 9-chapter video course covering formulas, lookups, PivotTables, Power Query, DAX and dashboards. Includes 9 practice workbooks and chapter notes.',
  description = E'Advanced Excel (Excel for Data Analytics) is a complete, practical 9-chapter video course. It starts with the Excel interface and clean data entry, then builds your skills in formulas, logical, text and date functions, lookups and dynamic arrays, data cleaning, PivotTables, What-If analysis, Power Query, Power Pivot, DAX and interactive dashboards.\n\nEach chapter includes chapter notes summarised from the course material and a downloadable practice workbook (9 workbooks in total). Chapters unlock in order: complete each chapter to open the next one.\n\nPay once (Rs. 99) and learn at your own pace, on any device. Your progress is saved automatically. Complete all 9 chapters and apply for your course certificate - it is emailed to you within 3 days.',
  duration_label = '8h 45m',
  level = 'All levels',
  price_paise = 9900,
  is_published = true
where id = 'a0000000-0000-4000-8000-000000000001';

insert into public.chapters (id, course_id, title, description, notes, position, is_published, is_intro)
values
  (
    'a1000000-0000-4000-8000-000000000100',
    'a0000000-0000-4000-8000-000000000001',
    'Introduction',
    'Start here. A 2-minute welcome to the course, how it is organised and how to get the most from the chapter videos, notes and practice workbooks.',
    $notes$## Welcome to Advanced Excel
- This 9-chapter course takes you from Excel basics to interactive dashboards.
- Chapters unlock in order - complete each chapter to open the next one.
- Every chapter has chapter notes and a practice workbook you can download and keep.

## How to learn
- Watch the chapter video, read the notes and practise in Excel with the workbook.
- Mark each chapter as completed when you finish it to unlock the next chapter.
- Complete all 9 chapters to apply for your certificate (emailed within 3 days).

## Course roadmap
- Chapters 1-3: foundations - interface, formulas, logic, text and dates.
- Chapters 4-5: lookups and advanced formulas (SUMIFS, FILTER, SORT, UNIQUE, LET).
- Chapters 6-7: cleaning, sorting, filtering, PivotTables and What-If analysis.
- Chapters 8-9: Power Query, Power Pivot, DAX and interactive dashboards.$notes$,
    0, true, true
  ),
  (
    'a1000000-0000-4000-8000-000000000101',
    'a0000000-0000-4000-8000-000000000001',
    'Chapter 1: Excel Basics, Interface, Formatting & Data Handling',
    'Get comfortable with Excel and learn to enter, format and tidy data - interface, AutoFill, number formats, rows and columns, Flash Fill, Text to Columns, Remove Duplicates and Data Validation.',
    $notes$## What you will learn
- Find your way around the Excel interface
- Enter data and use AutoFill and series
- Format numbers, dates, text and tables
- Manage rows, columns, sheets and print setup
- Use Flash Fill, Text to Columns, Remove Duplicates and Data Validation

## Topics & shortcuts
- **Workbook, worksheet, cell** - File = workbook, tab = worksheet, cell = column + row (B5). Move fast with Ctrl+Arrow, Ctrl+Home and Ctrl+End.
- **Ribbon and Formula Bar** - Ctrl+F1 collapses the ribbon. Type A1:D10 in the Name Box to select a range.
- **AutoFill and Flash Fill** - Drag the fill handle for series like Jan to Dec. Ctrl+E fills a pattern such as split names.
- **Number formats** - Ctrl+1 opens Format Cells. Dates are stored as serial numbers; formatting never changes the value.
- **Rows, columns and views** - Ctrl++ / Ctrl+- insert and delete rows; View > Freeze Panes keeps headers visible while scrolling.
- **Data handling tools** - Text to Columns, Remove Duplicates (back up first), Data Validation lists and Ctrl+T Tables.

## Key takeaways
- Use Ctrl+Arrow, Ctrl+Shift+Arrow and Ctrl+E to work faster.
- Avoid merged cells in datasets; use Center Across Selection instead.
- Always back up before Remove Duplicates or Replace All.

## Interview practice
1. What is the difference between a workbook, a worksheet and a cell?
2. Why should merged cells be avoided in a dataset?
3. What is the difference between Freeze Panes and Split?$notes$,
    1, true, false
  ),
  (
    'a1000000-0000-4000-8000-000000000102',
    'a0000000-0000-4000-8000-000000000001',
    'Chapter 2: Basic Formulas, Cell References & Essential Functions',
    'Build reliable formulas and learn the functions every analyst uses daily - operators, order of operations, relative and absolute references, SUM, AVERAGE, COUNT, ROUND, names and error auditing.',
    $notes$## What you will learn
- Write formulas with operators and the correct order of operations
- Use relative, absolute and mixed references
- Use SUM, AVERAGE, MIN, MAX, COUNT, ROUND and more
- Name ranges and link sheets
- Find and fix formula errors

## Topics & shortcuts
- **Formula basics** - Every formula starts with =. Click cells instead of typing numbers; use & to join text and Alt+= for AutoSum.
- **Order of operations** - Brackets first, then negation, exponents, multiply/divide, add/subtract: =(10+5)*2 gives 30.
- **Cell references** - Relative (A1), absolute ($A$1) and mixed ($A1 or A$1). Press F4 inside a formula to cycle the reference types.
- **Essential functions** - SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTBLANK, ROUND, MOD, LARGE, SMALL and SUMPRODUCT.
- **Names and cross-sheet references** - Formulas > Define Name gives a range a readable name; =SUM(Jan:Mar!B2) sums across sheets.
- **Errors and auditing** - #DIV/0!, #VALUE!, #REF!, #NAME? and #N/A; use Trace Precedents, Evaluate Formula and F2 to debug.

## Key takeaways
- Click cells instead of typing numbers.
- COUNT counts numbers; COUNTA counts non-empty cells.
- Formatting does not change values; ROUND does.
- Keep inputs like rates and targets in their own cells.

## Interview practice
1. Explain relative, absolute and mixed references.
2. What is the difference between COUNT, COUNTA and COUNTBLANK?
3. What is a circular reference?$notes$,
    2, true, false
  ),
  (
    'a1000000-0000-4000-8000-000000000103',
    'a0000000-0000-4000-8000-000000000001',
    'Chapter 3: Logical, Text & Date Functions',
    'Make Excel decide, clean text and calculate with dates - IF, nested IF, IFS, AND, OR, IFERROR, TRIM, LEFT, MID, FIND, TEXT, TODAY, DATEDIF, EDATE, EOMONTH and NETWORKDAYS.',
    $notes$## What you will learn
- Use IF, nested IF, IFS, AND, OR, NOT and IFERROR
- Clean and split text with TRIM, LEFT, MID, FIND and more
- Join and format text with &, TEXTJOIN and TEXT
- Calculate with TODAY, DATEDIF, EDATE, EOMONTH and NETWORKDAYS
- Combine functions into real-world formulas

## Topics & shortcuts
- **Logical functions** - =IF(H5+I5>=50,"Pass","Fail"); IFS handles several tests in order; wrap formulas in IFERROR to hide errors.
- **Text cleaning** - TRIM removes extra spaces, PROPER fixes capitalisation, and FIND is case-sensitive while SEARCH is not.
- **Extract and join** - LEFT, RIGHT, MID, LEN, SUBSTITUTE, TEXTJOIN and & build names, codes and messages.
- **TEXT** - Keep number and date formats inside sentences: =TEXT(E5,"dd mmm yyyy").
- **Date functions** - Dates are serial numbers (1 day = 1). Use TODAY, DATE, YEAR, MONTH, DAY, DATEDIF, EDATE, EOMONTH, WEEKDAY and NETWORKDAYS.
- **Inputs on a settings sheet** - Keep pass marks, fees and holiday lists in cells so formulas stay easy to change.

## Key takeaways
- Test the highest band first in nested IFs.
- Use IFS or lookups instead of long nested IFs.
- TRIM before PROPER; FIND is case-sensitive.
- DATEDIF is hidden but works - the start date must be earlier.

## Interview practice
1. What is the difference between IF and IFS?
2. What is the difference between FIND and SEARCH?
3. How does Excel store dates and times?$notes$,
    3, true, false
  ),
  (
    'a1000000-0000-4000-8000-000000000104',
    'a0000000-0000-4000-8000-000000000001',
    'Chapter 4: Lookup Functions: VLOOKUP, XLOOKUP & INDEX-MATCH',
    'Pull the right data from another table in seconds - VLOOKUP exact and approximate matches, XLOOKUP, INDEX-MATCH, two-way lookups and fixing #N/A errors.',
    $notes$## What you will learn
- Use VLOOKUP for exact and approximate matches
- Use XLOOKUP for left lookups, multiple results and missing values
- Combine INDEX and MATCH, including two-way lookups
- Fix #N/A errors
- Choose the right lookup for the job

## Topics & shortcuts
- **VLOOKUP** - =VLOOKUP("P003",A5:D12,2,FALSE). Use FALSE or 0 for exact matches; TRUE needs ascending sorted data.
- **XLOOKUP** - =XLOOKUP("P003",ID,Name,"Unknown product"). Exact by default; match_mode -1/1 finds next smaller/larger; search_mode -1 searches from the last row.
- **INDEX + MATCH** - =INDEX(C5:C12,MATCH("P005",A5:A12,0)) works in every Excel version and can look to the left.
- **Two-way lookup** - Combine INDEX with two MATCH functions to look up by row and column (zone and weight band).
- **#N/A fixes** - Trailing spaces, numbers stored as text, spelling and wrong ranges are the usual causes. TRIM and COUNTIF help diagnose them.

## Key takeaways
- Use FALSE or 0 for exact matches; approximate match needs ascending data.
- TRIM fixes many #N/A errors.
- Prefer XLOOKUP or INDEX-MATCH to typed column numbers.
- Use IFNA so real errors stay visible.

## Interview practice
1. What are the limitations of VLOOKUP?
2. What do match_mode and search_mode do in XLOOKUP?
3. How do INDEX and MATCH work together?$notes$,
    4, true, false
  ),
  (
    'a1000000-0000-4000-8000-000000000105',
    'a0000000-0000-4000-8000-000000000001',
    'Chapter 5: Advanced Formulas: SUMIFS, COUNTIFS, FILTER, SORT, UNIQUE, LET',
    'Summarise and reshape data with conditional functions and dynamic arrays - SUMIFS, COUNTIFS, AVERAGEIFS, MAXIFS/MINIFS, criteria tricks, FILTER, SORT, SORTBY, UNIQUE, SEQUENCE and LET.',
    $notes$## What you will learn
- Total, count and average with several conditions
- Use operators, wildcards and dates as criteria
- Extract rows with FILTER and order them with SORT and SORTBY
- List distinct values with UNIQUE
- Make long formulas readable with LET and SEQUENCE

## Topics & shortcuts
- **SUMIFS and COUNTIFS** - SUMIFS puts the sum range first: =SUMIFS(Revenue,Region,"North"). COUNTIFS counts rows that meet every condition.
- **More conditional functions** - AVERAGEIFS, MAXIFS and MINIFS follow the same pattern. Build a Region x Category grid with mixed references.
- **Criteria cheat sheet** - Quotes around operators (">=100"), join cells with & (">="&Inputs!B6), wildcards * and ?, not equal <>.
- **FILTER** - =FILTER(tblSales,tblSales[Region]="North"). Multiply conditions for AND; add them for OR.
- **SORT, SORTBY, UNIQUE** - Sort by a column index or another range; UNIQUE lists distinct values and spills into the grid.
- **LET and SEQUENCE** - Name calculations once inside a formula: =LET(t,SUM(Revenue),Revenue/t). Leave room for spill ranges.

## Key takeaways
- SUMIFS puts the sum range first and all ranges must be the same size.
- Operators go inside quotes; join cells with &.
- Leave room for spill ranges or you will see #SPILL!.
- Dynamic arrays need Excel 2021 or Microsoft 365.

## Interview practice
1. What is the difference between SUMIF and SUMIFS?
2. How do you apply AND and OR conditions in FILTER?
3. What is LET and why use it?$notes$,
    5, true, false
  ),
  (
    'a1000000-0000-4000-8000-000000000106',
    'a0000000-0000-4000-8000-000000000001',
    'Chapter 6: Data Cleaning, Sorting, Filtering & Conditional Formatting',
    'Turn messy data into clean, sorted and highlighted data - TRIM, Remove Duplicates, blanks, multi-level sorting, AutoFilter, Advanced Filter, SUBTOTAL and conditional formatting rules.',
    $notes$## What you will learn
- Clean spaces, case, duplicates, blanks, text dates and text numbers
- Sort by one or many columns, custom lists and colours
- Filter with text, number and date filters plus Advanced Filter
- Count visible rows with SUBTOTAL
- Highlight data with conditional formatting

## Topics & shortcuts
- **Cleaning toolkit** - Back up first! TRIM/CLEAN, Go To Special > Blanks, Remove Duplicates, PROPER and Find & Replace fix most messy data.
- **Fix types** - Use Text to Columns, DATE() and VALUE or multiply by 1 to turn text numbers and dates into real values.
- **Sorting** - Data > Sort > Add Level for multi-level sorts, custom lists like High/Medium/Low, and sorting by cell colour. Always sort the whole table.
- **Filtering** - Ctrl+Shift+L toggles AutoFilter; filter by text, number, date or Top 10. Advanced Filter copies results using a criteria range.
- **SUBTOTAL** - =SUBTOTAL(103,range) counts visible rows and 109 sums visible rows - it follows the filter while SUM does not.
- **Conditional formatting** - Highlight rules, data bars, colour scales, icon sets with thresholds, and formula rules such as =$J5="Dropped" for a whole row.

## Key takeaways
- Back up before cleaning and use Go To Special for blanks.
- Sort the whole table, never one column.
- SUBTOTAL follows the filter; SUM does not.
- Use number thresholds in icon sets.

## Interview practice
1. How do you remove duplicates safely?
2. What is the use of SUBTOTAL?
3. How do you highlight an entire row based on one column?$notes$,
    6, true, false
  ),
  (
    'a1000000-0000-4000-8000-000000000107',
    'a0000000-0000-4000-8000-000000000001',
    'Chapter 7: PivotTables, Pivot Charts & What-If Analysis',
    'Summarise thousands of rows in seconds and test business scenarios - PivotTables, grouping, Show Values As, slicers, timelines, PivotCharts, Goal Seek, Scenario Manager, Data Tables and Forecast Sheet.',
    $notes$## What you will learn
- Build PivotTables with rows, columns, values and filters
- Group dates and numbers; use Show Values As and calculated fields
- Add slicers, timelines and PivotCharts
- Use Goal Seek and Scenario Manager
- Build Data Tables and a Forecast Sheet

## Topics & shortcuts
- **PivotTable basics** - Start from a clean Table (Ctrl+T), then Insert > PivotTable. Drag fields between Filters, Columns, Rows and Values. Refresh with Alt+F5 or Ctrl+Alt+F5 for all.
- **Grouping and calculations** - Group dates into years, quarters or months and numbers into bands. Show Values As gives % of total, running totals and differences. Add calculated fields like Profit = Revenue - Cost.
- **Slicers, timelines and charts** - Slicers filter many Pivots via Report Connections; timelines filter by date; PivotCharts stay linked to the Pivot.
- **Goal Seek** - Find the price needed for a target profit (Data > What-If Analysis > Goal Seek). It changes only one input.
- **Scenario Manager** - Store Best, Base and Worst cases and produce a summary sheet.
- **Data Tables and Forecast** - One- and two-variable Data Tables show results for many inputs; Forecast Sheet projects a trend with a confidence interval.

## Key takeaways
- Refresh Pivots after changing the source and use Tables so Pivots grow.
- Calculated fields work on totals.
- Goal Seek changes one input only.
- Show Best, Base and Worst cases in Scenario Manager.

## Interview practice
1. What is the pivot cache?
2. What is the difference between a slicer and a filter?
3. Explain Goal Seek and Scenario Manager.$notes$,
    7, true, false
  ),
  (
    'a1000000-0000-4000-8000-000000000108',
    'a0000000-0000-4000-8000-000000000001',
    'Chapter 8: Power Query, Power Pivot & Introduction to DAX',
    'Automate data preparation and build a data model with measures - Power Query import and transforms, merge, append, unpivot, group, Power Pivot relationships and basic DAX including SUM, DIVIDE, CALCULATE and time intelligence.',
    $notes$## What you will learn
- Import and clean data with Power Query and refresh it with one click
- Merge, append, unpivot and group data
- Load a Data Model and create relationships
- Understand calculated columns versus measures
- Write basic DAX: SUM, DIVIDE, CALCULATE and time intelligence

## Topics & shortcuts
- **Power Query basics** - Data > Get Data (Table, CSV, folder, web, database). Every transform is recorded in Applied Steps and repeats on refresh.
- **Transform data** - Set data types early, remove/keep columns, split, trim, replace values and add custom or conditional columns.
- **Combine and reshape** - Unpivot columns to rows, Group By with count/sum, Merge Queries (join) and Append Queries (stack). Left Outer keeps every row of the first table.
- **Load options** - Close & Load To a worksheet, Connection only, or the Data Model.
- **Power Pivot and the Data Model** - Build a star schema (fact table in the centre), create one-to-many relationships in Diagram View and mark a Calendar table as a Date Table.
- **DAX measures** - Column vs measure: calculated columns are stored per row; measures react to filters. Try SUM, COUNTROWS, DISTINCTCOUNT, DIVIDE, SUMX/RELATED, CALCULATE, ALL, TOTALYTD and SAMEPERIODLASTYEAR.

## Key takeaways
- Power Query records every step and repeats it on refresh.
- Set data types early.
- Measures respond to filters; calculated columns are stored.
- Time intelligence needs a continuous Calendar table.

## Interview practice
1. What is the difference between Merge and Append?
2. Explain calculated column versus measure.
3. What does CALCULATE do?$notes$,
    8, true, false
  ),
  (
    'a1000000-0000-4000-8000-000000000109',
    'a0000000-0000-4000-8000-000000000001',
    'Chapter 9: Interactive Excel Dashboards & Data Visualization',
    'Combine everything into a clean, interactive dashboard - planning KPIs, preparing data, KPI cards and dynamic titles, choosing the right charts, slicers, layout, protection and PDF export.',
    $notes$## What you will learn
- Plan a dashboard around KPIs and questions
- Prepare data with Tables, helper columns and PivotTables
- Build KPI cards and dynamic titles with formulas
- Choose and format the right charts
- Add slicers, selectors, layout, protection and PDF export

## Topics & shortcuts
- **Plan first** - Write 3 questions the dashboard must answer, pick 3-5 KPIs, and lay it out on one screen with KPIs at the top and charts below.
- **Data prep and KPI cards** - Put Profit, Margin % and Achievement % helper columns in a Table, keep calculations off the dashboard, and use SUMIFS/AVERAGEIFS with a region selector.
- **Dynamic titles and formats** - Join text with & and TEXT(); use custom number formats such as millions and thousands.
- **Chart chooser** - Line for trends, column/bar for comparison, doughnut/pie for 5 or fewer parts, combo charts for actual vs target, sparklines for in-cell trends.
- **Interactivity and design** - Connect slicers and timelines to every Pivot, align cards cleanly, name objects in the Selection Pane and add Alt Text.
- **Protect, print, test** - Protect the sheet while allowing slicers, set print area/landscape/PDF, then test every selector, Refresh All and cross-check totals.

## Key takeaways
- Start with the question, not the chart.
- Keep it to one screen and state the finding in chart titles.
- Use one main colour and a single highlight.
- Test every selector and cross-check totals.

## Interview practice
1. What makes a good dashboard?
2. How can one slicer control several PivotTables?
3. How do you protect a dashboard but keep it interactive?$notes$,
    9, true, false
  )
on conflict (id) do update set
  title = excluded.title,
  description = excluded.description,
  notes = excluded.notes,
  position = excluded.position,
  is_published = excluded.is_published,
  is_intro = excluded.is_intro;

insert into public.lessons (id, course_id, chapter_id, title, description, position, is_published, duration_seconds)
values
  ('b1000000-0000-4000-8000-000000000100', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000100',
   'Course introduction', 'A 2-minute welcome to Advanced Excel: what the 9 chapters cover, how chapters unlock in order, and how to use the chapter notes and practice workbooks.', 1, true, 120),
  ('b1000000-0000-4000-8000-000000000101', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000101',
   'Excel Basics, Interface, Formatting & Data Handling', 'Interface tour, entering data and AutoFill, number formats, rows/columns/sheets and data handling tools such as Flash Fill, Text to Columns, Remove Duplicates and Data Validation.', 1, true, 2700),
  ('b1000000-0000-4000-8000-000000000102', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000102',
   'Basic Formulas, Cell References & Essential Functions', 'Formula basics and order of operations, relative/absolute/mixed references, SUM, AVERAGE, COUNT, ROUND and other essential functions, named ranges and formula errors.', 1, true, 2700),
  ('b1000000-0000-4000-8000-000000000103', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000103',
   'Logical, Text & Date Functions', 'IF, nested IF, IFS, AND/OR, IFERROR, text cleaning and extraction functions, joining and TEXT formatting, plus date calculations with TODAY, DATEDIF, EDATE, EOMONTH and NETWORKDAYS.', 1, true, 3600),
  ('b1000000-0000-4000-8000-000000000104', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000104',
   'Lookup Functions: VLOOKUP, XLOOKUP & INDEX-MATCH', 'VLOOKUP exact and approximate matches, XLOOKUP, INDEX-MATCH including left and two-way lookups, and practical fixes for #N/A errors.', 1, true, 3600),
  ('b1000000-0000-4000-8000-000000000105', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000105',
   'Advanced Formulas: SUMIFS, COUNTIFS, FILTER, SORT, UNIQUE, LET', 'Conditional aggregation with SUMIFS, COUNTIFS, AVERAGEIFS and MAXIFS/MINIFS, criteria tricks, dynamic arrays with FILTER, SORT, SORTBY, UNIQUE and SEQUENCE, and readable formulas with LET.', 1, true, 3600),
  ('b1000000-0000-4000-8000-000000000106', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000106',
   'Data Cleaning, Sorting, Filtering & Conditional Formatting', 'A safe cleaning workflow, TRIM and text fixes, blanks and duplicates, multi-level and custom sorting, AutoFilter and Advanced Filter, SUBTOTAL and conditional formatting rules.', 1, true, 2700),
  ('b1000000-0000-4000-8000-000000000107', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000107',
   'PivotTables, Pivot Charts & What-If Analysis', 'Building PivotTables, grouping, Show Values As and calculated fields, slicers, timelines and PivotCharts, plus Goal Seek, Scenario Manager, Data Tables and Forecast Sheet.', 1, true, 3600),
  ('b1000000-0000-4000-8000-000000000108', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000108',
   'Power Query, Power Pivot & Introduction to DAX', 'Importing and transforming data in Power Query, merging, appending, unpivoting and grouping, loading a Data Model with relationships, and writing basic DAX measures and time intelligence.', 1, true, 4500),
  ('b1000000-0000-4000-8000-000000000109', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000109',
   'Interactive Excel Dashboards & Data Visualization', 'Planning a dashboard around KPIs, preparing data and helper columns, KPI cards and dynamic titles, choosing the right charts, adding slicers and selectors, layout, protection and PDF export.', 1, true, 4500)
on conflict (id) do update set
  chapter_id = excluded.chapter_id,
  title = excluded.title,
  description = excluded.description,
  position = excluded.position,
  is_published = excluded.is_published,
  duration_seconds = excluded.duration_seconds;

-- One practice workbook per chapter (uploaded to the private course-materials
-- bucket at the exact file_path below).
insert into public.lesson_resources (
  id, course_id, chapter_id, lesson_id, title, file_name, file_path,
  storage_provider, file_ext, file_size_bytes
)
values
  ('d1000000-0000-4000-8000-000000000101', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000101', null,
   'Chapter 1 practice workbook', 'Oltrix_Excel_Module_1_Practice.xlsx',
   'courses/a0000000-0000-4000-8000-000000000001/chapter/a1000000-0000-4000-8000-000000000101/Oltrix_Excel_Module_1_Practice.xlsx',
   'supabase', 'xlsx', 17570),
  ('d1000000-0000-4000-8000-000000000102', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000102', null,
   'Chapter 2 practice workbook', 'Oltrix_Excel_Module_2_Practice.xlsx',
   'courses/a0000000-0000-4000-8000-000000000001/chapter/a1000000-0000-4000-8000-000000000102/Oltrix_Excel_Module_2_Practice.xlsx',
   'supabase', 'xlsx', 16380),
  ('d1000000-0000-4000-8000-000000000103', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000103', null,
   'Chapter 3 practice workbook', 'Oltrix_Excel_Module_3_Practice.xlsx',
   'courses/a0000000-0000-4000-8000-000000000001/chapter/a1000000-0000-4000-8000-000000000103/Oltrix_Excel_Module_3_Practice.xlsx',
   'supabase', 'xlsx', 17119),
  ('d1000000-0000-4000-8000-000000000104', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000104', null,
   'Chapter 4 practice workbook', 'Oltrix_Excel_Module_4_Practice.xlsx',
   'courses/a0000000-0000-4000-8000-000000000001/chapter/a1000000-0000-4000-8000-000000000104/Oltrix_Excel_Module_4_Practice.xlsx',
   'supabase', 'xlsx', 17031),
  ('d1000000-0000-4000-8000-000000000105', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000105', null,
   'Chapter 5 practice workbook', 'Oltrix_Excel_Module_5_Practice.xlsx',
   'courses/a0000000-0000-4000-8000-000000000001/chapter/a1000000-0000-4000-8000-000000000105/Oltrix_Excel_Module_5_Practice.xlsx',
   'supabase', 'xlsx', 17269),
  ('d1000000-0000-4000-8000-000000000106', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000106', null,
   'Chapter 6 practice workbook', 'Oltrix_Excel_Module_6_Practice.xlsx',
   'courses/a0000000-0000-4000-8000-000000000001/chapter/a1000000-0000-4000-8000-000000000106/Oltrix_Excel_Module_6_Practice.xlsx',
   'supabase', 'xlsx', 17969),
  ('d1000000-0000-4000-8000-000000000107', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000107', null,
   'Chapter 7 practice workbook', 'Oltrix_Excel_Module_7_Practice.xlsx',
   'courses/a0000000-0000-4000-8000-000000000001/chapter/a1000000-0000-4000-8000-000000000107/Oltrix_Excel_Module_7_Practice.xlsx',
   'supabase', 'xlsx', 18714),
  ('d1000000-0000-4000-8000-000000000108', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000108', null,
   'Chapter 8 practice workbook', 'Oltrix_Excel_Module_8_Practice.xlsx',
   'courses/a0000000-0000-4000-8000-000000000001/chapter/a1000000-0000-4000-8000-000000000108/Oltrix_Excel_Module_8_Practice.xlsx',
   'supabase', 'xlsx', 18873),
  ('d1000000-0000-4000-8000-000000000109', 'a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000109', null,
   'Chapter 9 practice workbook', 'Oltrix_Excel_Module_9_Practice.xlsx',
   'courses/a0000000-0000-4000-8000-000000000001/chapter/a1000000-0000-4000-8000-000000000109/Oltrix_Excel_Module_9_Practice.xlsx',
   'supabase', 'xlsx', 18239)
on conflict (id) do update set
  chapter_id = excluded.chapter_id,
  lesson_id = excluded.lesson_id,
  title = excluded.title,
  file_name = excluded.file_name,
  file_path = excluded.file_path,
  storage_provider = excluded.storage_provider,
  file_ext = excluded.file_ext,
  file_size_bytes = excluded.file_size_bytes;
