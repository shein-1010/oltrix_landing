// Unit tests for sequential chapter unlocking (node --test tests/).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeUnlockedChapterIds,
  allChaptersCompleted,
  isChapterUnlockedForUser,
} from '../supabase/functions/_shared/gating.ts';

const chapters = [
  { id: 'intro', position: 0, is_intro: true },
  { id: 'ch1', position: 1, is_intro: false },
  { id: 'ch2', position: 2, is_intro: false },
  { id: 'ch3', position: 3, is_intro: false },
];
const lessons = [
  { id: 'l0', chapter_id: 'intro' },
  { id: 'l1', chapter_id: 'ch1' },
  { id: 'l2', chapter_id: 'ch2' },
  { id: 'l3', chapter_id: 'ch3' },
];

test('intro is always unlocked and the first chapter opens immediately', () => {
  const unlocked = computeUnlockedChapterIds(chapters, lessons, []);
  assert.equal(unlocked.has('intro'), true);
  assert.equal(unlocked.has('ch1'), true);
  assert.equal(unlocked.has('ch2'), false);
  assert.equal(unlocked.has('ch3'), false);
});

test('completing a chapter unlocks the next one only', () => {
  const unlocked = computeUnlockedChapterIds(chapters, lessons, ['l1']);
  assert.equal(unlocked.has('ch1'), true);
  assert.equal(unlocked.has('ch2'), true);
  assert.equal(unlocked.has('ch3'), false);
});

test('intro lesson completion does not affect real chapters', () => {
  const unlocked = computeUnlockedChapterIds(chapters, lessons, ['l0']);
  assert.equal(unlocked.has('ch2'), false);
});

test('every chapter unlocks when all are completed', () => {
  const unlocked = computeUnlockedChapterIds(chapters, lessons, ['l1', 'l2', 'l3']);
  assert.equal(unlocked.size, 4);
});

test('a chapter with several lessons unlocks only after all lessons are completed', () => {
  const chs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const ls = [
    { id: 'a1', chapter_id: 'a' }, { id: 'a2', chapter_id: 'a' },
    { id: 'b1', chapter_id: 'b' }, { id: 'c1', chapter_id: 'c' },
  ];
  let unlocked = computeUnlockedChapterIds(chs, ls, ['a1']);
  assert.equal(unlocked.has('b'), false);
  unlocked = computeUnlockedChapterIds(chs, ls, ['a1', 'a2']);
  assert.equal(unlocked.has('b'), true);
  assert.equal(unlocked.has('c'), false);
});

test('earlier empty chapter does not block later chapters', () => {
  const chs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const ls = [{ id: 'b1', chapter_id: 'b' }, { id: 'c1', chapter_id: 'c' }];
  const unlocked = computeUnlockedChapterIds(chs, ls, []);
  // a has no lessons (treated complete) so b opens; c waits for b1.
  assert.equal(unlocked.has('b'), true);
  assert.equal(unlocked.has('c'), false);
});

test('allChaptersCompleted ignores intro chapters and requires at least one real chapter', () => {
  assert.equal(allChaptersCompleted(chapters, lessons, ['l1', 'l2']), false);
  assert.equal(allChaptersCompleted(chapters, lessons, ['l1', 'l2', 'l3']), true);
  assert.equal(allChaptersCompleted(chapters, lessons, ['l0', 'l1', 'l2', 'l3']), true);
  assert.equal(allChaptersCompleted([{ id: 'intro', is_intro: true }], [{ id: 'l0', chapter_id: 'intro' }], ['l0']), false);
});

function fakeSupabase(data) {
  function builder(table) {
    const filters = {};
    const b = {
      select() { return b; },
      eq(col, val) { filters[col] = val; return b; },
      order() { return b; },
      then(resolve) {
        const rows = (data[table] || []).filter((r) => Object.keys(filters).every((k) => String(r[k]) === String(filters[k])));
        return Promise.resolve(resolve({ data: rows, error: null }));
      },
    };
    return b;
  }
  return { from: builder };
}

test('isChapterUnlockedForUser checks database progress and intro bypass', async () => {
  const svc = fakeSupabase({
    chapters: chapters.map((c) => ({ ...c, course_id: 'c1', is_published: true })),
    lessons: lessons.map((l) => ({ ...l, course_id: 'c1', is_published: true })),
    lesson_progress: [{ user_id: 'u1', course_id: 'c1', lesson_id: 'l1', completed: true }],
  });
  const intro = await isChapterUnlockedForUser(svc, { userId: 'u1', courseId: 'c1', chapterId: 'intro', isIntro: true });
  assert.equal(intro.unlocked, true);
  const ch2 = await isChapterUnlockedForUser(svc, { userId: 'u1', courseId: 'c1', chapterId: 'ch2' });
  assert.equal(ch2.unlocked, true);
  const ch3 = await isChapterUnlockedForUser(svc, { userId: 'u1', courseId: 'c1', chapterId: 'ch3' });
  assert.equal(ch3.unlocked, false);
});

test('isChapterUnlockedForUser surfaces lookup errors', async () => {
  const svc = {
    from() {
      const b = {
        select() { return b; }, eq() { return b; }, order() { return b; },
        then(resolve) { return Promise.resolve(resolve({ data: null, error: { message: 'boom' } })); },
      };
      return b;
    },
  };
  const res = await isChapterUnlockedForUser(svc, { userId: 'u1', courseId: 'c1', chapterId: 'ch2' });
  assert.equal(res.unlocked, false);
  assert.equal(res.error, 'boom');
});
