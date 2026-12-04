import { Hono } from 'hono'
import { logActivity } from '../../lib/activity.js'
import { sql } from '../../lib/db.js'
import { HttpError, uuidParam } from '../../lib/http.js'
import type { AppEnv } from '../../lib/identity.js'
import { courseAvailable, itemPoints, moduleAvailable, pointValues } from '../../lib/points.js'
import { isCoverPath, signedReadUrl } from '../../lib/storage.js'

// Learner course list, enroll and course page (architecture.md 7.2, 9.8,
// 9.9, 9.11). V2 fields are added beside the V1 ones the screens use today.
// Never returns correct answers, pass marks or pass/fail (AGENTS.md rule 6).
// Every query is scoped to the signed-in user (rule 7).

type AssessmentState = 'not_enrolled' | 'locked' | 'available' | 'in_progress' | 'completed' | 'closed'

export const courses = new Hono<AppEnv>()

// Published courses, plus any course I'm enrolled in that has since been
// archived (I keep my results), each with my enrollment state.
courses.get('/courses', async (c) => {
  const user = c.get('user')
  // Close any of my open attempts that are past their course's due date (9.5).
  await sql()`
    select auto_submit_overdue(c.id) from courses c
    where c.due_at is not null and now() > c.due_at
      and exists (select 1 from enrollments e join attempts a on a.enrollment_id = e.id
                  where e.course_id = c.id and e.user_id = ${user.id} and a.status = 'in_progress')`
  const rows = await sql()<(Record<string, unknown> & PointCounts & { enrollment: Record<string, unknown> | null })[]>`
    select c.id, c.title, c.description, c.status, c.due_at,
      c.cover_path is not null as has_cover,
      (select count(*) from videos v where v.course_id = c.id)::int as video_count,
      (select coalesce(sum(v.duration_seconds), 0) from videos v where v.course_id = c.id)::int as total_seconds,
      (select count(*) from questions q where q.course_id = c.id and q.level_id is null)::int as question_count,
      (select count(*) from lessons l where l.course_id = c.id and l.kind = 'video')::int as video_items,
      (select count(*) from lessons l where l.course_id = c.id and l.kind <> 'video')::int as other_items,
      (select count(*) from questions q where q.course_id = c.id and q.level_id is not null)::int as quiz_questions,
      (select count(*) from levels l where l.course_id = c.id)::int as levels,
      case when e.id is null then null else json_build_object(
        'status', e.status,
        'source', e.source,
        'enrolled_at', e.created_at,
        'completed_at', e.completed_at,
        'score_pct', e.best_score_pct::float8,
        'videos_completed', (select count(*) from video_progress p where p.enrollment_id = e.id and p.completed_at is not null),
        'started', exists (select 1 from video_progress p where p.enrollment_id = e.id and p.watched_segments > 0)
                   or exists (select 1 from lesson_progress p where p.enrollment_id = e.id)
                   or exists (select 1 from quiz_checks k where k.enrollment_id = e.id),
        'levels_total', (select count(*) from levels l where l.course_id = c.id),
        'levels_passed', (select count(*) from levels l where l.course_id = c.id and level_cleared(e.id, l.id)),
        'items_done', (select count(*) from lessons l where l.course_id = c.id and item_done(e.id, l.id)),
        -- Modules done: quiz cleared and every item done (a module with no
        -- quiz, as in V1 courses made before levels, isn't done on enrolling).
        'levels_done', (select count(*) from levels l where l.course_id = c.id and level_cleared(e.id, l.id)
                        and not exists (select 1 from lessons i where i.level_id = l.id and not item_done(e.id, i.id))),
        -- Modules whose every quiz question was right at its first check (the
        -- dashboard, architecture.md 8). Modules cleared by a V1 try count no.
        'levels_first_time', (select count(*) from levels l
                              where l.course_id = c.id
                                and exists (select 1 from questions q where q.level_id = l.id)
                                and not exists (select 1 from questions q where q.level_id = l.id
                                                and not exists (select 1 from quiz_checks k
                                                                where k.enrollment_id = e.id and k.question_id = q.id
                                                                  and k.check_no = 1 and k.correct))),
        'points_earned', (select coalesce(sum(pl.points), 0) from points_ledger pl where pl.enrollment_id = e.id),
        -- The first item that is open and not done, in path order.
        'next_item', (select json_build_object('id', l.id, 'kind', l.kind, 'title', l.title, 'level_id', l.level_id,
                                               'video_id', l.video_id)
                      from lessons l join levels m on m.id = l.level_id
                      where l.course_id = c.id and not item_done(e.id, l.id) and not lesson_locked(e.id, l.id)
                      order by m.position, l.position limit 1),
        -- Share of all 5-second segments watched across the course's videos.
        'progress_pct', (select coalesce(round(100.0 * sum(coalesce(p.watched_segments, 0)) / nullif(sum(ceil(v.duration_seconds / 5.0)), 0)), 0)::int
                         from videos v left join video_progress p on p.video_id = v.id and p.enrollment_id = e.id
                         where v.course_id = c.id)
      ) end as enrollment
    from courses c
    left join enrollments e on e.course_id = c.id and e.user_id = ${user.id}
    where c.status = 'published' or e.id is not null
    order by e.created_at desc nulls last, c.published_at desc nulls last`
  const values = await pointValues(sql())
  const list = rows.map(({ video_items, other_items, quiz_questions, levels, enrollment, ...course }) => ({
    ...course,
    item_count: video_items + other_items,
    level_count: levels,
    points_available: courseAvailable(values, { video_items, other_items, quiz_questions, levels }),
    enrollment: enrollment && (({ levels_done, ...rest }) => ({ ...rest, levels_cleared: levels_done }))(enrollment),
  }))
  return c.json({ courses: list })
})

courses.post('/courses/:id/enroll', async (c) => {
  const id = uuidParam(c, 'id')
  const user = c.get('user')
  await sql().begin(async (tx) => {
    const [course] = await tx<{ status: string; past_due: boolean }[]>`
      select status, (due_at is not null and now() > due_at) as past_due from courses where id = ${id}`
    if (!course) throw new HttpError(404, 'not_found')
    const [existing] = await tx`select 1 from enrollments where course_id = ${id} and user_id = ${user.id}`
    if (existing) return // idempotent
    // Unpublished and not mine: behave as if it doesn't exist (like the course page).
    if (course.status !== 'published') throw new HttpError(404, 'not_found')
    if (course.past_due) throw new HttpError(409, 'past_due')
    const [row] = await tx<{ id: string }[]>`
      insert into enrollments (course_id, user_id, source) values (${id}, ${user.id}, 'self')
      on conflict (course_id, user_id) do nothing returning id`
    if (row) await logActivity(tx, { actorUserId: user.id, action: 'enrollment.created', courseId: id, enrollmentId: row.id, details: { source: 'self' } })
  })
  return c.json(await coursePage(id, user.id))
})

courses.get('/courses/:id', async (c) => {
  const id = uuidParam(c, 'id')
  const user = c.get('user')
  await sql()`select auto_submit_overdue(${id})`
  return c.json(await coursePage(id, user.id))
})

// The course's cover image (9.12): a redirect to a short-lived signed URL.
// Only for courses I can see (published, or ones I'm enrolled in); 404 when
// there is no cover. The signed URL is all the browser gets.
courses.get('/courses/:id/cover', async (c) => {
  const id = uuidParam(c, 'id')
  const user = c.get('user')
  const [course] = await sql()<{ cover_path: string | null }[]>`
    select c.cover_path from courses c
    where c.id = ${id}
      and (c.status = 'published'
           or exists (select 1 from enrollments e where e.course_id = c.id and e.user_id = ${user.id}))`
  if (!course?.cover_path || !isCoverPath(course.cover_path)) throw new HttpError(404, 'not_found')
  const url = await signedReadUrl('covers', course.cover_path)
  // The signed URL works for 10 minutes; let the browser reuse the redirect for 5.
  c.header('cache-control', 'private, max-age=300')
  return c.redirect(url, 302)
})

type PointCounts = { video_items: number; other_items: number; quiz_questions: number; levels: number }

async function coursePage(courseId: string, userId: string) {
  const [course] = await sql()<{
    id: string; title: string; description: string | null; status: string; due_at: Date | null; past_due: boolean
    max_attempts: number; has_cover: boolean
  }[]>`
    select id, title, description, status, due_at, max_attempts, cover_path is not null as has_cover,
      (due_at is not null and now() > due_at) as past_due
    from courses where id = ${courseId}`
  const [enrollment] = await sql()<{ id: string; status: string; best_score_pct: number | null; attempts_used: number; completed_at: Date | null }[]>`
    select id, status, best_score_pct::float8 as best_score_pct, attempts_used, completed_at
    from enrollments where course_id = ${courseId} and user_id = ${userId}`
  // Not published and not mine: behave as if it doesn't exist.
  if (!course || (course.status !== 'published' && !enrollment)) throw new HttpError(404, 'not_found')
  const enrollmentId = enrollment?.id ?? null

  // Modules (levels) in order with my quiz record (9.8). The lock and
  // cleared rules are the database's own (level_cleared, lesson_locked,
  // level_quiz_locked), so the page always agrees with what the server allows.
  const levelRows = await sql()<{
    id: string; position: number; title: string; goal: string | null; question_count: number; solved_count: number
    tries: number; cleared: boolean; quiz_open: boolean
  }[]>`
    select l.id, l.position, l.title, l.goal,
      (select count(*) from questions q where q.level_id = l.id)::int as question_count,
      (select count(*) from questions q
       where q.level_id = l.id
         and exists (select 1 from quiz_checks k
                     where k.question_id = q.id and k.enrollment_id = ${enrollmentId}::uuid and k.correct))::int as solved_count,
      (select count(*) from level_quiz_attempts a where a.level_id = l.id and a.enrollment_id = ${enrollmentId}::uuid)::int as tries,
      coalesce(level_cleared(${enrollmentId}::uuid, l.id), false) as cleared,
      coalesce(not level_quiz_locked(${enrollmentId}::uuid, l.id), false) as quiz_open
    from levels l where l.course_id = ${courseId} order by l.position`

  // Items in path order. For videos, the video and my watch progress.
  const lessonRows = await sql()<{
    id: string; level_id: string; position: number; kind: string; title: string; video_id: string | null
    youtube_video_id: string | null; duration_seconds: number | null; watched_segments: number | null
    last_position_seconds: number | null; done: boolean; locked: boolean
  }[]>`
    select l.id, l.level_id, l.position, l.kind, l.title, l.video_id,
      v.youtube_video_id, v.duration_seconds, p.watched_segments, p.last_position_seconds,
      coalesce(item_done(${enrollmentId}::uuid, l.id), false) as done,
      coalesce(lesson_locked(${enrollmentId}::uuid, l.id), true) as locked
    from lessons l
    join levels m on m.id = l.level_id
    left join videos v on v.id = l.video_id
    left join video_progress p on p.video_id = l.video_id and p.enrollment_id = ${enrollmentId}::uuid
    where l.course_id = ${courseId}
    order by m.position, l.position`

  const videoRows = await sql()<{
    id: string; level_id: string; position: number; title: string; youtube_video_id: string; duration_seconds: number
    watched_segments: number | null; completed: boolean; last_position_seconds: number | null
  }[]>`
    select v.id, v.level_id, v.position, v.title, v.youtube_video_id, v.duration_seconds,
           p.watched_segments, p.completed_at is not null as completed, p.last_position_seconds
    from videos v
    left join video_progress p on p.video_id = v.id and p.enrollment_id = ${enrollmentId}::uuid
    where v.course_id = ${courseId} order by v.position`

  const quizQuestions = await sql()<{ id: string; level_id: string }[]>`
    select id, level_id from questions where course_id = ${courseId} and level_id is not null`
  const ledger = enrollmentId
    ? await sql()<{ source_id: string; points: number }[]>`
        select source_id, points from points_ledger where enrollment_id = ${enrollmentId}`
    : []
  const earnedFrom = new Map(ledger.map((r) => [r.source_id, r.points]))
  const values = await pointValues(sql())

  const watchedPct = (segments: number | null, seconds: number) =>
    Math.min(100, Math.round(((segments ?? 0) * 100) / Math.ceil(seconds / 5)))

  const lessonLocked = new Map(lessonRows.map((l) => [l.video_id ?? l.id, l.locked]))
  const videos = videoRows.map((v) => ({
    id: v.id,
    level_id: v.level_id,
    position: v.position,
    title: v.title,
    youtube_video_id: v.youtube_video_id,
    duration_seconds: v.duration_seconds,
    watched_pct: watchedPct(v.watched_segments, v.duration_seconds),
    completed: v.completed,
    locked: !enrollment || (lessonLocked.get(v.id) ?? true),
    resume_position_seconds: v.last_position_seconds ?? 0,
  }))

  const items = lessonRows.map((l) => ({
    id: l.id,
    level_id: l.level_id,
    position: l.position,
    kind: l.kind,
    title: l.title,
    done: Boolean(enrollment) && l.done,
    unlocked: Boolean(enrollment) && !l.locked,
    points: itemPoints(values, l.kind),
    duration_seconds: l.duration_seconds,
    video: l.video_id
      ? {
          id: l.video_id,
          youtube_video_id: l.youtube_video_id,
          watched_pct: watchedPct(l.watched_segments, l.duration_seconds ?? 0),
          resume_position_seconds: l.last_position_seconds ?? 0,
        }
      : null,
  }))

  let earlierCleared = true
  const levels = levelRows.map((l) => {
    const open = Boolean(enrollment) && earlierCleared
    const cleared = Boolean(enrollment) && l.cleared
    earlierCleared = earlierCleared && l.cleared
    const levelItems = items.filter((i) => i.level_id === l.id)
    const questionIds = quizQuestions.filter((q) => q.level_id === l.id).map((q) => q.id)
    const earned = [l.id, ...levelItems.map((i) => i.id), ...questionIds]
      .reduce((sum, id) => sum + (earnedFrom.get(id) ?? 0), 0)
    return {
      id: l.id,
      position: l.position,
      title: l.title,
      goal: l.goal,
      video_ids: videos.filter((v) => v.level_id === l.id).map((v) => v.id),
      unlocked: open,
      passed: cleared,
      cleared,
      points: { earned, available: moduleAvailable(values, levelItems, l.question_count) },
      items: levelItems,
      quiz: {
        question_count: l.question_count,
        solved_count: l.solved_count,
        unlocked: open && l.question_count > 0 && l.quiz_open,
        passed: cleared && l.question_count > 0,
        cleared,
        tries: l.tries,
      },
    }
  })
  const allItemsDone = items.every((i) => i.done)
  const allLevelsCleared = levelRows.every((l) => l.cleared)

  const [{ question_count }] = await sql()<{ question_count: number }[]>`
    select count(*)::int as question_count from questions where course_id = ${courseId} and level_id is null`
  const [openAttempt] = enrollment
    ? await sql()<{ id: string }[]>`select id from attempts where enrollment_id = ${enrollment.id} and status = 'in_progress'`
    : []

  let state: AssessmentState
  if (!enrollment) state = 'not_enrolled'
  else if (openAttempt) state = 'in_progress'
  else if (enrollment.status === 'completed') state = 'completed'
  else if (course.past_due || course.status !== 'published' || enrollment.attempts_used >= course.max_attempts) state = 'closed'
  else if (!allItemsDone || !allLevelsCleared) state = 'locked'
  else state = 'available'

  return {
    id: course.id,
    title: course.title,
    description: course.description,
    status: course.status,
    due_at: course.due_at,
    past_due: course.past_due,
    has_cover: course.has_cover,
    enrollment: enrollment
      ? { status: enrollment.status, score_pct: enrollment.best_score_pct, completed_at: enrollment.completed_at }
      : null,
    points: {
      earned: ledger.reduce((sum, r) => sum + r.points, 0),
      available: courseAvailable(values, {
        video_items: lessonRows.filter((l) => l.kind === 'video').length,
        other_items: lessonRows.filter((l) => l.kind !== 'video').length,
        quiz_questions: quizQuestions.length,
        levels: levelRows.length,
      }),
    },
    videos,
    levels,
    assessment: {
      state,
      question_count,
      attempt_id: openAttempt?.id ?? null,
      score_pct: enrollment?.best_score_pct ?? null,
    },
  }
}
