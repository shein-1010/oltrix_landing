-- ============================================================================
-- Oltrix Education LMS - 06: YouTube lesson videos
--   * lessons.video_uid now stores the 11-character YouTube video ID
--     (for example https://www.youtube.com/watch?v=dQw4w9WgXcQ -> dQw4w9WgXcQ).
--   * Legacy numeric Vimeo IDs are cleared; admins attach YouTube links from
--     Admin -> Lessons & Videos.
--   * Videos are uploaded to YouTube as Unlisted (embedding allowed) and only
--     played inside the LMS player via stream-playback.
-- ============================================================================

alter table public.lessons drop constraint if exists lessons_video_uid_check;

-- Clear any legacy Vimeo numeric ids before tightening the format.
update public.lessons
set video_uid = null
where video_uid is not null and video_uid !~ '^[A-Za-z0-9_-]{11}$';

alter table public.lessons
  add constraint lessons_video_uid_check
  check (video_uid is null or video_uid ~ '^[A-Za-z0-9_-]{11}$');
