-- ============================================================================
-- Oltrix Education LMS - 01: core schema, helper functions, triggers
-- Run order: 00100 -> 00200 -> 00300
-- ============================================================================

-- ---------------------------------------------------------------------------
-- updated_at helper
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '' check (char_length(full_name) <= 120),
  email text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Create a profile row for every new auth user.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(new.email, ''), '@', 1)), 120),
    coalesce(new.email, '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- admin_roles (allow-list of administrator accounts)
-- ---------------------------------------------------------------------------
create table public.admin_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Security helper: is the current user an administrator?
-- SECURITY DEFINER so it can read admin_roles regardless of the caller's RLS.
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_roles a where a.user_id = auth.uid()
  );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- courses
-- ---------------------------------------------------------------------------
create table public.courses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 2 and 80),
  title text not null check (char_length(title) between 1 and 140),
  short_description text not null default '' check (char_length(short_description) <= 300),
  description text not null default '',
  thumbnail_url text check (thumbnail_url is null or char_length(thumbnail_url) <= 600),
  price_paise integer not null check (price_paise >= 0 and price_paise <= 100000000),
  currency text not null default 'INR' check (currency = 'INR'),
  duration_label text not null default '' check (char_length(duration_label) <= 80),
  level text not null default 'Beginner'
    check (level in ('Beginner', 'Intermediate', 'Advanced', 'All levels')),
  is_published boolean not null default false,
  sort_order integer not null default 0,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index courses_published_idx on public.courses (is_published, sort_order, created_at);

create trigger courses_set_updated_at
  before update on public.courses
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- chapters (belong to a course)
-- ---------------------------------------------------------------------------
create table public.chapters (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '' check (char_length(description) <= 1000),
  position integer not null default 0 check (position >= 0),
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, course_id)
);

create index chapters_course_position_idx on public.chapters (course_id, position);

create trigger chapters_set_updated_at
  before update on public.chapters
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- lessons (belong to a chapter; course_id is kept consistent via composite FK)
-- ---------------------------------------------------------------------------
create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  chapter_id uuid not null,
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '' check (char_length(description) <= 5000),
  position integer not null default 0 check (position >= 0),
  is_published boolean not null default false,
  video_uid text check (video_uid is null or video_uid ~ '^[A-Za-z0-9]{16,64}$'),
  duration_seconds integer not null default 0 check (duration_seconds between 0 and 86400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lessons_chapter_fk foreign key (chapter_id, course_id)
    references public.chapters (id, course_id) on delete cascade,
  unique (id, course_id)
);

create index lessons_chapter_position_idx on public.lessons (chapter_id, position);
create index lessons_course_idx on public.lessons (course_id);

create trigger lessons_set_updated_at
  before update on public.lessons
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- lesson_resources (a file attached to exactly one chapter OR one lesson)
-- ---------------------------------------------------------------------------
create table public.lesson_resources (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  chapter_id uuid,
  lesson_id uuid,
  title text not null check (char_length(title) between 1 and 160),
  file_name text not null check (char_length(file_name) between 1 and 200),
  file_path text not null check (char_length(file_path) between 1 and 500),
  storage_provider text not null default 'supabase'
    check (storage_provider in ('supabase', 'r2')),
  file_ext text not null check (file_ext in ('pdf', 'xlsx', 'xls', 'csv', 'docx', 'pptx', 'zip')),
  file_size_bytes bigint not null default 0
    check (file_size_bytes >= 0 and file_size_bytes <= 26214400),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lesson_resources_one_target check ((lesson_id is not null) <> (chapter_id is not null)),
  constraint lesson_resources_chapter_fk foreign key (chapter_id, course_id)
    references public.chapters (id, course_id) on delete cascade,
  constraint lesson_resources_lesson_fk foreign key (lesson_id, course_id)
    references public.lessons (id, course_id) on delete cascade,
  constraint lesson_resources_ext_matches_name check (lower(file_name) like '%.' || file_ext)
);

create index lesson_resources_chapter_idx on public.lesson_resources (chapter_id);
create index lesson_resources_lesson_idx on public.lesson_resources (lesson_id);
create index lesson_resources_course_idx on public.lesson_resources (course_id);

create trigger lesson_resources_set_updated_at
  before update on public.lesson_resources
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- payments (one row per Razorpay order attempt; amount always server-side)
-- ---------------------------------------------------------------------------
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  course_id uuid not null references public.courses (id) on delete restrict,
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  razorpay_signature text,
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'created'
    check (status in ('created', 'pending', 'paid', 'failed', 'cancelled', 'refunded')),
  method text,
  failure_reason text,
  verified_via text check (verified_via in ('verify', 'webhook')),
  paid_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index payments_user_created_idx on public.payments (user_id, created_at desc);
create index payments_course_idx on public.payments (course_id);
create index payments_status_idx on public.payments (status);

create trigger payments_set_updated_at
  before update on public.payments
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- course_enrolments (the single source of truth for course access)
-- ---------------------------------------------------------------------------
create table public.course_enrolments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  source text not null default 'razorpay' check (source in ('razorpay', 'admin')),
  payment_id uuid references public.payments (id) on delete set null,
  granted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, course_id)
);

create index course_enrolments_course_idx on public.course_enrolments (course_id);
create index course_enrolments_user_idx on public.course_enrolments (user_id);

-- Does the current user have access to this course?
create or replace function public.has_course_access(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.course_enrolments e
    where e.user_id = auth.uid() and e.course_id = p_course_id
  );
$$;

revoke all on function public.has_course_access(uuid) from public;
grant execute on function public.has_course_access(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- lesson_progress (one row per student + lesson)
-- ---------------------------------------------------------------------------
create table public.lesson_progress (
  user_id uuid not null references auth.users (id) on delete cascade,
  lesson_id uuid not null references public.lessons (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  position_seconds integer not null default 0 check (position_seconds between 0 and 86400),
  duration_seconds integer not null default 0 check (duration_seconds between 0 and 86400),
  completed boolean not null default false,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, lesson_id),
  constraint lesson_progress_lesson_fk foreign key (lesson_id, course_id)
    references public.lessons (id, course_id) on delete cascade
);

create index lesson_progress_user_course_idx on public.lesson_progress (user_id, course_id);

create trigger lesson_progress_set_updated_at
  before update on public.lesson_progress
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- payment_events (webhook audit log + idempotency keys; service role only)
-- ---------------------------------------------------------------------------
create table public.payment_events (
  id bigint generated always as identity primary key,
  event_id text not null unique,
  event_type text not null,
  razorpay_order_id text,
  razorpay_payment_id text,
  outcome text not null default 'received',
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);

-- ============================================================================
-- Service-role-only functions that confirm payments and grant access.
-- Students / anon can never execute these (EXECUTE is revoked from PUBLIC).
-- ============================================================================

-- Confirm a verified payment, mark it paid and enrol the student (idempotent).
create or replace function public.confirm_course_payment(
  p_order_id text,
  p_payment_id text,
  p_amount_paise integer,
  p_currency text,
  p_method text,
  p_signature text,
  p_verified_via text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pay public.payments%rowtype;
begin
  select * into v_pay
  from public.payments
  where razorpay_order_id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'outcome', 'order_not_found');
  end if;

  if v_pay.status = 'paid' then
    if v_pay.razorpay_payment_id = p_payment_id then
      return jsonb_build_object(
        'ok', true, 'outcome', 'already_paid', 'payment_id', v_pay.id,
        'user_id', v_pay.user_id, 'course_id', v_pay.course_id
      );
    end if;
    return jsonb_build_object('ok', false, 'outcome', 'already_paid_with_other_payment');
  end if;

  -- The amount and currency must always match what we stored when the order
  -- was created from the database price. Never trust a caller-supplied amount.
  if v_pay.amount_paise <> p_amount_paise or v_pay.currency <> p_currency then
    update public.payments
       set failure_reason = 'amount_mismatch'
     where id = v_pay.id;
    return jsonb_build_object('ok', false, 'outcome', 'amount_mismatch');
  end if;

  begin
    update public.payments
       set status = 'paid',
           razorpay_payment_id = p_payment_id,
           razorpay_signature = coalesce(p_signature, razorpay_signature),
           method = coalesce(p_method, method),
           verified_via = coalesce(p_verified_via, verified_via),
           failure_reason = null,
           paid_at = coalesce(paid_at, now())
     where id = v_pay.id;
  exception when unique_violation then
    -- This Razorpay payment id is already attached to a different order.
    return jsonb_build_object('ok', false, 'outcome', 'duplicate_payment_id');
  end;

  if v_pay.user_id is not null then
    insert into public.course_enrolments (user_id, course_id, source, payment_id)
    values (v_pay.user_id, v_pay.course_id, 'razorpay', v_pay.id)
    on conflict (user_id, course_id) do nothing;
  end if;

  return jsonb_build_object(
    'ok', true, 'outcome', 'paid', 'payment_id', v_pay.id,
    'user_id', v_pay.user_id, 'course_id', v_pay.course_id
  );
end;
$$;

-- Record an authorised-but-not-yet-captured payment (no access granted).
create or replace function public.mark_course_payment_pending(
  p_order_id text,
  p_payment_id text,
  p_method text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  update public.payments
     set status = 'pending',
         razorpay_payment_id = coalesce(razorpay_payment_id, p_payment_id),
         method = coalesce(p_method, method)
   where razorpay_order_id = p_order_id
     and status in ('created', 'pending');
  get diagnostics v_rows = row_count;
  return jsonb_build_object('outcome', case when v_rows > 0 then 'pending' else 'ignored' end);
end;
$$;

-- Record a failed payment attempt. Never overwrites a paid/refunded row.
create or replace function public.mark_course_payment_failed(
  p_order_id text,
  p_payment_id text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  begin
    update public.payments
       set status = 'failed',
           razorpay_payment_id = coalesce(razorpay_payment_id, p_payment_id),
           failure_reason = left(coalesce(p_reason, 'Payment failed'), 500)
     where razorpay_order_id = p_order_id
       and status in ('created', 'pending');
  exception when unique_violation then
    update public.payments
       set status = 'failed',
           failure_reason = left(coalesce(p_reason, 'Payment failed'), 500)
     where razorpay_order_id = p_order_id
       and status in ('created', 'pending');
  end;
  get diagnostics v_rows = row_count;
  return jsonb_build_object('outcome', case when v_rows > 0 then 'failed' else 'ignored' end);
end;
$$;

-- Student closed the checkout without paying.
create or replace function public.cancel_course_payment(
  p_order_id text,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  update public.payments
     set status = 'cancelled'
   where razorpay_order_id = p_order_id
     and user_id = p_user_id
     and status in ('created', 'pending');
  get diagnostics v_rows = row_count;
  return jsonb_build_object('outcome', case when v_rows > 0 then 'cancelled' else 'unchanged' end);
end;
$$;

-- Apply a signature-verified Razorpay webhook atomically (idempotent by event id).
create or replace function public.apply_payment_webhook(
  p_event_id text,
  p_event_type text,
  p_order_id text,
  p_payment_id text,
  p_amount_paise integer,
  p_currency text,
  p_method text,
  p_refund_amount_paise integer,
  p_status text,
  p_failure_reason text,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
  v_outcome text := 'ignored';
  v_result jsonb;
  v_pay public.payments%rowtype;
begin
  insert into public.payment_events (event_id, event_type, razorpay_order_id, razorpay_payment_id, payload)
  values (p_event_id, p_event_type, p_order_id, p_payment_id, coalesce(p_payload, '{}'::jsonb))
  on conflict (event_id) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return jsonb_build_object('outcome', 'duplicate_event');
  end if;

  if p_event_type in ('payment.captured', 'order.paid') then
    if p_payment_id is null or p_order_id is null then
      v_outcome := 'ignored_missing_payment';
    else
      v_result := public.confirm_course_payment(
        p_order_id, p_payment_id, p_amount_paise, coalesce(p_currency, 'INR'),
        p_method, null, 'webhook'
      );
      v_outcome := coalesce(v_result ->> 'outcome', 'unknown');
    end if;

  elsif p_event_type = 'payment.authorized' then
    v_result := public.mark_course_payment_pending(p_order_id, p_payment_id, p_method);
    v_outcome := coalesce(v_result ->> 'outcome', 'ignored');

  elsif p_event_type = 'payment.failed' then
    v_result := public.mark_course_payment_failed(p_order_id, p_payment_id, p_failure_reason);
    v_outcome := coalesce(v_result ->> 'outcome', 'ignored');

  elsif p_event_type = 'refund.processed' then
    select * into v_pay from public.payments where razorpay_payment_id = p_payment_id for update;
    if not found then
      v_outcome := 'refund_for_unknown_payment';
    elsif p_refund_amount_paise is not null and p_refund_amount_paise >= v_pay.amount_paise then
      update public.payments
         set status = 'refunded', refunded_at = coalesce(refunded_at, now())
       where id = v_pay.id;
      delete from public.course_enrolments
       where payment_id = v_pay.id
         and not exists (
           select 1 from public.payments p2
           where p2.user_id = course_enrolments.user_id
             and p2.course_id = course_enrolments.course_id
             and p2.status = 'paid'
             and p2.id <> v_pay.id
         );
      v_outcome := 'refunded';
    else
      v_outcome := 'partial_refund_recorded';
    end if;

  else
    v_outcome := 'ignored_unhandled_event';
  end if;

  update public.payment_events set outcome = v_outcome where event_id = p_event_id;
  return jsonb_build_object('outcome', v_outcome, 'result', v_result);
end;
$$;

revoke all on function public.confirm_course_payment(text, text, integer, text, text, text, text) from public;
revoke all on function public.mark_course_payment_pending(text, text, text) from public;
revoke all on function public.mark_course_payment_failed(text, text, text) from public;
revoke all on function public.cancel_course_payment(text, uuid) from public;
revoke all on function public.apply_payment_webhook(text, text, text, text, integer, text, text, integer, text, text, jsonb) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.confirm_course_payment(text, text, integer, text, text, text, text) to service_role;
    grant execute on function public.mark_course_payment_pending(text, text, text) to service_role;
    grant execute on function public.mark_course_payment_failed(text, text, text) to service_role;
    grant execute on function public.cancel_course_payment(text, uuid) to service_role;
    grant execute on function public.apply_payment_webhook(text, text, text, text, integer, text, text, integer, text, text, jsonb) to service_role;
  end if;
end;
$$;

-- ============================================================================
-- Read RPCs used by the frontend (security definer, tightly scoped output)
-- ============================================================================

-- Public catalogue: published courses with content counts.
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
          where ch.course_id = c.id and ch.is_published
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

-- Public course detail page: metadata + outline (titles only, no video/resource data).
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
      where ch.course_id = c.id and ch.is_published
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

-- Student dashboard: every enrolled course with live progress stats.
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
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published
      where l.course_id = c.id and l.is_published
    ) lc on true
    left join lateral (
      select
        count(*) filter (where lp.completed)::int as completed,
        count(*) filter (where not lp.completed and lp.position_seconds > 5)::int as in_progress,
        max(lp.updated_at) as last_accessed_at,
        (array_agg(lp.lesson_id order by lp.updated_at desc))[1] as last_lesson_id
      from public.lesson_progress lp
      join public.lessons l on l.id = lp.lesson_id and l.is_published
      join public.chapters ch on ch.id = l.chapter_id and ch.is_published
      where lp.user_id = auth.uid() and lp.course_id = c.id
    ) pc on true
    left join lateral (
      select l.title from public.lessons l where l.id = pc.last_lesson_id
    ) ll on true
    where e.user_id = auth.uid()
  ) s;
$$;

-- Learning interface: full curriculum + personal progress. Enrolment is checked
-- inside the function - non-enrolled students only receive a tiny teaser.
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
      'enrolled_at', e.created_at
    ),
    'chapters', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ch.id,
        'title', ch.title,
        'description', ch.description,
        'position', ch.position,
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
