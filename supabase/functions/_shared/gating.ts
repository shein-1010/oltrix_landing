// Sequential chapter unlocking helpers shared by the Edge Functions.
// Pure functions first so they run in Deno and in `node --test`.

export interface GatingChapter {
  id: string;
  position?: number | null;
  is_intro?: boolean | null;
}

export interface GatingLesson {
  id: string;
  chapter_id: string;
}

function lessonIdsForChapter(lessons: GatingLesson[], chapterId: string): string[] {
  const ids: string[] = [];
  for (const lesson of lessons) {
    if (lesson && lesson.chapter_id === chapterId) ids.push(lesson.id);
  }
  return ids;
}

/**
 * Chapters are unlocked in order. Intro chapters are always unlocked and never
 * block anything. A chapter unlocks only when every earlier non-intro chapter
 * that has lessons has all of its lessons completed. An earlier chapter with no
 * lessons is treated as complete so it cannot block the course.
 */
export function computeUnlockedChapterIds(
  chapters: GatingChapter[],
  lessons: GatingLesson[],
  completedLessonIds: Iterable<string>,
): Set<string> {
  const completed = completedLessonIds instanceof Set
    ? (completedLessonIds as Set<string>)
    : new Set<string>(completedLessonIds);
  const unlocked = new Set<string>();
  let earlierComplete = true;

  for (const chapter of chapters) {
    if (!chapter || !chapter.id) continue;
    if (chapter.is_intro) {
      unlocked.add(chapter.id);
      continue;
    }
    const ids = lessonIdsForChapter(lessons, chapter.id);
    const complete = ids.length === 0 || ids.every((id) => completed.has(id));
    if (earlierComplete) unlocked.add(chapter.id);
    earlierComplete = earlierComplete && complete;
  }

  return unlocked;
}

/** True when at least one non-intro chapter exists and every one is complete. */
export function allChaptersCompleted(
  chapters: GatingChapter[],
  lessons: GatingLesson[],
  completedLessonIds: Iterable<string>,
): boolean {
  const completed = completedLessonIds instanceof Set
    ? (completedLessonIds as Set<string>)
    : new Set<string>(completedLessonIds);
  const real = chapters.filter((c) => c && c.id && !c.is_intro);
  if (!real.length) return false;
  return real.every((chapter) => {
    const ids = lessonIdsForChapter(lessons, chapter.id);
    return ids.length === 0 || ids.every((id) => completed.has(id));
  });
}

/**
 * Database-backed check used by stream-playback and resource-download.
 * `svc` is a Supabase service-role client (typed loosely so this module stays
 * importable from Node unit tests).
 */
export async function isChapterUnlockedForUser(
  svc: any,
  opts: { userId: string; courseId: string; chapterId: string; isIntro?: boolean },
): Promise<{ unlocked: boolean; error?: string }> {
  if (opts.isIntro) return { unlocked: true };

  const [chsRes, lessonsRes, progressRes] = await Promise.all([
    svc
      .from('chapters')
      .select('id, position, is_intro, created_at')
      .eq('course_id', opts.courseId)
      .eq('is_published', true)
      .order('position', { ascending: true })
      .order('created_at', { ascending: true }),
    svc
      .from('lessons')
      .select('id, chapter_id')
      .eq('course_id', opts.courseId)
      .eq('is_published', true),
    svc
      .from('lesson_progress')
      .select('lesson_id')
      .eq('user_id', opts.userId)
      .eq('course_id', opts.courseId)
      .eq('completed', true),
  ]);

  if (chsRes.error) return { unlocked: false, error: chsRes.error.message };
  if (lessonsRes.error) return { unlocked: false, error: lessonsRes.error.message };
  if (progressRes.error) return { unlocked: false, error: progressRes.error.message };

  const completed = new Set<string>((progressRes.data || []).map((r: any) => String(r.lesson_id)));
  const unlocked = computeUnlockedChapterIds(chsRes.data || [], lessonsRes.data || [], completed);
  return { unlocked: unlocked.has(opts.chapterId) };
}
