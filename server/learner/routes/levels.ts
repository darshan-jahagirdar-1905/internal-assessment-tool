import { Hono } from 'hono'
import type postgres from 'postgres'
import { z } from 'zod'
import { sql } from '../../lib/db.js'
import { HttpError, parseBody, uuidParam } from '../../lib/http.js'
import type { AppEnv } from '../../lib/identity.js'
import { learnerQuestions } from '../questions.js'

// Module (level) quizzes (architecture.md 9.8, 9.10). Learners get the
// questions without the answer key. A V2 check says whether that answer is
// right and which parts of it are; a V1 try says how many were right and
// which questions were wrong. Never which option is correct (AGENTS.md rule 6).
// Every level is checked to belong to a course the signed-in user is enrolled
// in (rule 7).

const REFUSALS_409 = new Set(['level_locked', 'videos_not_done', 'past_due', 'course_not_open', 'no_questions'])
const REFUSALS_422 = new Set(['bad_answers', 'question_not_in_level', 'option_not_in_question'])

const submitSchema = z.object({
  answers: z
    .array(z.object({ question_id: z.uuid(), selected_option_ids: z.array(z.uuid()).max(20) }))
    .max(100),
})

type MyLevel = {
  level_id: string
  position: number
  title: string
  goal: string | null
  course_id: string
  course_title: string
  enrollment_id: string
  unlocked: boolean
  items_done: boolean
  cleared: boolean
}

// The level, if it belongs to a course I'm enrolled in. unlocked: every
// earlier module is cleared; items_done: every item in it is done (the
// database's own rules, 9.8, 9.9).
async function myLevel(levelId: string, userId: string): Promise<MyLevel> {
  const [row] = await sql()<MyLevel[]>`
    select l.id as level_id, l.position, l.title, l.goal, c.id as course_id, c.title as course_title, e.id as enrollment_id,
      not exists (select 1 from levels p where p.course_id = l.course_id and p.position < l.position
                  and not level_cleared(e.id, p.id)) as unlocked,
      not exists (select 1 from lessons i where i.level_id = l.id and not item_done(e.id, i.id)) as items_done,
      level_cleared(e.id, l.id) as cleared
    from levels l
    join courses c on c.id = l.course_id
    join enrollments e on e.course_id = c.id and e.user_id = ${userId}
    where l.id = ${levelId}`
  if (!row) throw new HttpError(404, 'not_found')
  return row
}

export const levels = new Hono<AppEnv>()

// The quiz's questions without the answer key (9.10), in my own shuffled
// order, each with whether I have solved it. Once the module is cleared the
// quiz is practice.
levels.get('/levels/:id/quiz', async (c) => {
  const level = await myLevel(uuidParam(c, 'id'), c.get('user').id)
  if (!level.unlocked) throw new HttpError(409, 'level_locked')
  // V1 code name kept: the V1 quiz page shows a message for it (P6 renames it).
  if (!level.items_done) throw new HttpError(409, 'videos_not_done')

  const questions = await learnerQuestions(sql(), { levelId: level.level_id }, level.enrollment_id)
  const solved = await sql()<{ question_id: string }[]>`
    select distinct k.question_id from quiz_checks k join questions q on q.id = k.question_id
    where k.enrollment_id = ${level.enrollment_id} and q.level_id = ${level.level_id} and k.correct`
  const solvedIds = new Set(solved.map((r) => r.question_id))
  const [record] = await sql()<{ tries: number }[]>`
    select count(*)::int as tries
    from level_quiz_attempts where enrollment_id = ${level.enrollment_id} and level_id = ${level.level_id}`
  const [next] = await sql()<{ id: string; title: string }[]>`
    select id, title from levels where course_id = ${level.course_id} and position > ${level.position}
    order by position limit 1`

  return c.json({
    level: { id: level.level_id, position: level.position, title: level.title, goal: level.goal },
    course: { id: level.course_id, title: level.course_title },
    next_level: next ?? null,
    questions: questions.map((q) => ({ ...q, solved: solvedIds.has(q.id) })),
    tries: record.tries,
    passed: level.cleared,
    cleared: level.cleared,
    practice: level.cleared,
  })
})

// Checks one question (9.8). The answer shapes are in 9.10; the database
// checks they belong to the question. Never returns the correct answer, only
// which parts of my own answer are right.
const CHECK_409 = new Set(['level_locked', 'items_not_done', 'past_due', 'course_not_open'])
const CHECK_422 = new Set(['bad_response', 'option_not_in_question', 'question_not_in_quiz'])

export const responseSchema = z.strictObject({
  selected_option_ids: z.array(z.uuid()).max(20).optional(),
  pairs: z.array(z.strictObject({ option_id: z.uuid(), match_text: z.string().max(1000) })).max(20).optional(),
  order: z.array(z.uuid()).max(20).optional(),
  text: z.string().max(500).optional(),
})

const checkSchema = z.object({ question_id: z.uuid(), response: responseSchema })

levels.post('/levels/:id/quiz/check', async (c) => {
  const body = await parseBody(c, checkSchema)
  const level = await myLevel(uuidParam(c, 'id'), c.get('user').id)
  const [question] = await sql()`select 1 from questions where id = ${body.question_id} and level_id = ${level.level_id}`
  if (!question) throw new HttpError(422, 'question_not_in_quiz')
  try {
    const [result] = await sql()<{ correct: boolean; parts: unknown; points_earned: number; module_cleared: boolean; practice: boolean }[]>`
      select * from check_quiz_question(${level.enrollment_id}, ${body.question_id}, ${sql().json(body.response as postgres.JSONValue)})`
    return c.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    if (CHECK_409.has(message)) throw new HttpError(409, message)
    if (CHECK_422.has(message)) throw new HttpError(422, message)
    throw err
  }
})

// V1 only: one try of the whole quiz. Passing needs every question right;
// tries are unlimited. No screen uses it after P6; removed in P9.
levels.post('/levels/:id/quiz', async (c) => {
  const body = await parseBody(c, submitSchema)
  const level = await myLevel(uuidParam(c, 'id'), c.get('user').id)

  const singles = await sql()<{ id: string }[]>`
    select id from questions where level_id = ${level.level_id} and type = 'single'`
  const singleIds = new Set(singles.map((q) => q.id))
  if (body.answers.some((a) => singleIds.has(a.question_id) && new Set(a.selected_option_ids).size > 1)) {
    throw new HttpError(422, 'single_choice')
  }

  try {
    const [result] = await sql()<{ correct_count: number; question_count: number; passed: boolean; wrong_question_ids: string[] }[]>`
      select * from submit_level_quiz(${level.enrollment_id}, ${level.level_id}, ${sql().json(body.answers as postgres.JSONValue)})`
    return c.json({
      ...result,
      score_pct: Math.round((result.correct_count * 100) / result.question_count),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    if (REFUSALS_409.has(message)) throw new HttpError(409, message)
    if (REFUSALS_422.has(message)) throw new HttpError(422, message)
    throw err
  }
})
