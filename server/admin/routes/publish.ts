import { Hono } from 'hono'
import { logActivity } from '../../lib/activity.js'
import { sql } from '../../lib/db.js'
import { HttpError, uuidParam } from '../../lib/http.js'
import type { AppEnv } from '../../lib/identity.js'
import { signedReadUrl } from '../../lib/storage.js'
import { checkEmbeddable } from '../../lib/youtube.js'
import { itemBucket, loadCourse, lockDraft, type AdminCourse, type CourseRow, type Tx } from '../course.js'

// Publishing a draft (architecture.md 7.3, 9.7, 9.13): every check must pass,
// then the course is locked. A course built with the V2 builder gets the V2
// checks; content the V1 editor saved keeps the V1 checks until P9.

// One thing that stops publishing, with where to fix it (the builder's step
// and the module, item or question), for the Review & publish step (P8).
export type Problem = {
  message: string
  step: 1 | 2 | 3
  level_id: string | null
  item_id: string | null
  question_id: string | null
}

const SIZES = {
  quiz: { min: 3, max: 10 },
  final: { min: 5, max: 40 },
  options: { min: 3, max: 6 },
  accepted: { min: 1, max: 5 },
}

// V2 content is anything the V1 editor can't make, or a course the V2 builder
// has moved past its first step: saving in the V2 shape, or the builder's
// step 2, sets build_step to 2 or more; the V1 editor never changes it.
function usesV2Checks(row: CourseRow, course: AdminCourse): boolean {
  return row.build_step >= 2
    || course.levels.some((l) => l.goal !== null || l.items.some((i) => i.kind !== 'video')
      || l.questions.some((q) => q.type !== 'single' && q.type !== 'multiple'))
    || course.questions.some((q) => q.type !== 'single' && q.type !== 'multiple')
}

const BLANK = /___/g
const between = (n: number, r: { min: number; max: number }) => n >= r.min && n <= r.max

// Problems with one question's own rules (9.10); empty when it is fine.
export function questionProblems(q: AdminCourse['questions'][number]): string[] {
  const out: string[] = []
  const n = q.options.length
  const correct = q.options.filter((o) => o.is_correct).length
  const distinct = (texts: string[]) => new Set(texts.map((t) => t.trim().toLowerCase())).size === texts.length
  if (!q.text.trim()) out.push('needs its question text')
  switch (q.type) {
    case 'single':
    case 'scenario':
      if (!between(n, SIZES.options)) out.push('needs 3–6 options')
      if (correct !== 1) out.push('needs exactly one correct option')
      break
    case 'multiple':
      if (!between(n, SIZES.options)) out.push('needs 3–6 options')
      if (correct < 1) out.push('needs at least one correct option')
      break
    case 'true_false':
      if (n !== 2 || correct !== 1) out.push('needs to be marked true or false')
      break
    case 'matching':
      if (!between(n, SIZES.options)) out.push('needs 3–6 pairs')
      if (q.options.some((o) => !o.match_text)) out.push('needs a match for every left item')
      else if (!distinct(q.options.map((o) => o.text)) || !distinct(q.options.map((o) => o.match_text ?? ''))) {
        out.push('needs different texts on each side of its pairs')
      }
      break
    case 'ordering':
      if (!between(n, SIZES.options)) out.push('needs 3–6 steps')
      if (!distinct(q.options.map((o) => o.text))) out.push('needs a different text for every step')
      break
    case 'fill_blank':
      if ((q.text.match(BLANK) ?? []).length !== 1) out.push('needs one blank written as ___')
      if (!between(n, SIZES.accepted)) out.push('needs 1–5 accepted answers')
      break
  }
  return out
}

function validLink(url: string | null): boolean {
  try {
    const u = new URL(url ?? '')
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.')
  } catch {
    return false
  }
}

const embedProblem = (reason: string) => reason === 'check_failed'
  ? "couldn't reach YouTube to check it. Try again."
  : "can't be embedded (it may be private, removed, or have embedding turned off)."

// The V2 publish checks (9.13).
async function v2Problems(course: AdminCourse): Promise<Problem[]> {
  const problems: Problem[] = []
  const add = (message: string, step: Problem['step'], at: Partial<Omit<Problem, 'message' | 'step'>> = {}) =>
    problems.push({ message, step, level_id: null, item_id: null, question_id: null, ...at })

  if (course.levels.length === 0) add('Add at least one module.', 2)
  for (const l of course.levels) {
    const name = `Module ${l.position}${l.title.trim() ? ` (${l.title.trim()})` : ''}`
    if (!l.title.trim()) add(`${name} needs a title.`, 2, { level_id: l.id })
    if (l.items.length === 0) add(`${name} needs at least one item.`, 2, { level_id: l.id })
    if (!between(l.questions.length, SIZES.quiz)) add(`${name} needs a quiz of 3–10 questions (it has ${l.questions.length}).`, 3, { level_id: l.id })
    for (const i of l.items) {
      const where = { level_id: l.id, item_id: i.id }
      const item = `${name}, item ${i.position} (${i.title})`
      if (i.kind === 'video' && i.video) {
        const check = await checkEmbeddable(i.video.youtube_video_id)
        if (!check.ok) add(`${item}: the video ${embedProblem(check.reason)}`, 2, where)
      }
      const bucket = itemBucket(i.kind)
      if (bucket && i.file_path) {
        try {
          await signedReadUrl(bucket, i.file_path)
        } catch (err) {
          if (err instanceof HttpError && err.status === 404) add(`${item}: the PDF hasn't been uploaded. Upload it again.`, 2, where)
          else add(`${item}: couldn't reach file storage to check the PDF. Try again.`, 2, where)
        }
      }
      if (i.kind === 'reading' && !i.body?.trim()) add(`${item}: the reading is empty.`, 2, where)
      if (i.kind === 'link' && !validLink(i.url)) add(`${item}: the link isn't a valid web address.`, 2, where)
    }
    l.questions.forEach((q, n) => {
      for (const p of questionProblems(q)) add(`${name} quiz, question ${n + 1} ${p}.`, 3, { level_id: l.id, question_id: q.id })
    })
  }
  if (!between(course.questions.length, SIZES.final)) add(`The final test needs 5–40 questions (it has ${course.questions.length}).`, 3)
  course.questions.forEach((q, n) => {
    for (const p of questionProblems(q)) add(`Final test, question ${n + 1} ${p}.`, 3, { question_id: q.id })
  })
  return problems
}

// The V1 checks, as before (until P9).
async function v1Problems(tx: Tx, id: string): Promise<string[]> {
  const problems: string[] = []
  const videos = await tx<{ position: number; youtube_video_id: string }[]>`
    select position, youtube_video_id from videos where course_id = ${id} order by position`
  const questions = await tx<{ position: number; type: string; options: number; correct: number }[]>`
    select q.position, q.type, count(o.id)::int as options, count(o.id) filter (where o.is_correct)::int as correct
    from questions q left join options o on o.question_id = q.id
    where q.course_id = ${id} group by q.id order by q.position`
  const levels = await tx<{ position: number; title: string; videos: number; questions: number }[]>`
    select l.position, l.title,
      (select count(*) from videos v where v.level_id = l.id)::int as videos,
      (select count(*) from questions q where q.level_id = l.id)::int as questions
    from levels l where l.course_id = ${id} order by l.position`
  const finalCount = (await tx<{ n: number }[]>`
    select count(*)::int as n from questions where course_id = ${id} and level_id is null`)[0].n
  if (videos.length === 0) problems.push('Add at least one video.')
  if (finalCount === 0) problems.push('Add at least one final-test question.')
  for (const l of levels) {
    if (l.videos === 0) problems.push(`Level ${l.position} (${l.title}) needs at least one video.`)
    // A course with several levels needs a quiz on each, or levels would unlock with nothing to pass.
    if (levels.length > 1 && l.questions === 0) problems.push(`Level ${l.position} (${l.title}) needs at least one quiz question.`)
  }
  for (const q of questions) {
    if (q.options < 2) problems.push(`Question ${q.position} needs at least two options.`)
    if (q.type === 'single' && q.correct !== 1) problems.push(`Question ${q.position} must have exactly one correct option.`)
    if (q.type === 'multiple' && q.correct < 1) problems.push(`Question ${q.position} needs at least one correct option.`)
  }
  for (const v of videos) {
    const check = await checkEmbeddable(v.youtube_video_id)
    if (!check.ok) {
      problems.push(
        check.reason === 'check_failed'
          ? `Video ${v.position}: couldn't reach YouTube to check it. Try again.`
          : `Video ${v.position} can't be embedded (it may be private, removed, or have embedding turned off).`,
      )
    }
  }
  return problems
}

// Every problem that would stop publishing, in the shape the publish route
// answers with: V2 problems with where to fix them, or V1 messages.
async function publishProblems(tx: Tx, row: CourseRow, id: string): Promise<{ checks: 'v1' | 'v2'; problems: Problem[] | string[] }> {
  const course = await loadCourse(tx, id)
  return usesV2Checks(row, course)
    ? { checks: 'v2', problems: await v2Problems(course) }
    : { checks: 'v1', problems: await v1Problems(tx, id) }
}

export const publish = new Hono<AppEnv>()

// The same checks without publishing, for the builder's Review & publish step
// (architecture.md 7.3, 9.13). Read-only: nothing is changed or logged.
publish.get('/courses/:id/publish-check', async (c) => {
  const id = uuidParam(c, 'id')
  const result = await sql().begin(async (tx) => {
    await tx`set transaction read only`
    const [row] = await tx<CourseRow[]>`
      select id, title, description, pass_percentage, max_attempts, due_at, status, published_at, created_at,
             category, cover_path, build_step
      from courses where id = ${id}`
    if (!row) throw new HttpError(404, 'not_found')
    if (row.status !== 'draft') throw new HttpError(409, 'not_draft')
    return publishProblems(tx, row, id)
  })
  return c.json(result)
})

publish.post('/courses/:id/publish', async (c) => {
  const id = uuidParam(c, 'id')
  const user = c.get('user')
  await sql().begin(async (tx) => {
    const row = await lockDraft(tx, id)
    // V1: a list of messages (until P9). V2: messages with where to fix them.
    const { problems } = await publishProblems(tx, row, id)
    if (problems.length > 0) throw new HttpError(422, 'cannot_publish', problems)
    await tx`update courses set status = 'published', published_at = now() where id = ${id}`
    await logActivity(tx, { actorUserId: user.id, action: 'course.published', courseId: id })
  })
  return c.json(await loadCourse(sql(), id))
})
