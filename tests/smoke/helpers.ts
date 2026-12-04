// Shared set-up for the smoke tests (v2_execution_plan.md P1).
//
// Each test file starts the real API (server/app.ts) on a spare local port and
// talks to it over HTTP, signed in with test sign-in (architecture.md 4.2).
// Nothing in the server is changed for the tests. Two things are arranged
// from here:
// - YouTube's oEmbed check is answered in this process, so publishing doesn't
//   depend on YouTube or the network (ids starting "ok" are embeddable,
//   "gone" don't exist, anything else has embedding turned off).
// - Supabase Storage is answered in this process too (storage-stub.ts), so
//   file uploads and signed URLs work without the network.
// - A little set-up goes straight to the database: making the test admin an
//   admin, and giving a learner a name.
//
// The tests only run against a database on this machine: they create users,
// courses and enrollments and never clean up. Every run uses its own emails.

import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import postgres from 'postgres'
import { app } from '../../server/app.js'
import { sql as appSql } from '../../server/lib/db.js'
import { answerStorage, STORAGE_KEY, STORAGE_URL } from './storage-stub.js'

const url = process.env.DATABASE_URL
if (!url) throw new Error('Set DATABASE_URL to a local database (see AGENTS.md section 8).')
const dbHost = new URL(url).hostname
if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(dbHost)) {
  throw new Error(`The smoke tests only run against a local database, not ${dbHost}.`)
}
process.env.TEST_SIGNIN = 'on'
process.env.ALLOWED_EMAIL_DOMAINS = 'transfunnel.com'
delete process.env.VERCEL_ENV
process.env.SUPABASE_URL = STORAGE_URL
process.env.SUPABASE_SECRET_KEY = STORAGE_KEY

// --- YouTube oEmbed and Storage, answered here ------------------------------

const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (href.startsWith('https://www.youtube.com/oembed')) {
    const watch = new URL(href).searchParams.get('url') ?? ''
    const id = new URL(watch).searchParams.get('v') ?? ''
    if (id.startsWith('ok')) return Response.json({ title: `Video ${id}` })
    if (id.startsWith('gone')) return new Response('Not Found', { status: 404 })
    return new Response('Unauthorized', { status: 401 })
  }
  if (href.startsWith(`${STORAGE_URL}/`)) return answerStorage(href, init)
  return realFetch(input, init)
}

// --- Running the API --------------------------------------------------------

let base = ''
let stop: (() => Promise<void>) | undefined
const db = postgres(url, { max: 1, onnotice: () => {} })

export async function startApi(): Promise<void> {
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(s))
  })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  stop = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await appSql().end()
    await db.end()
  }
}

export async function stopApi(): Promise<void> {
  await stop?.()
}

// --- Test data --------------------------------------------------------------

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export function email(name: string): string {
  return `smoke-${RUN}-${name}@transfunnel.com`
}

let idCounter = 0
// An 11-character YouTube id. Prefix "ok" = embeddable (see the stub above).
export function videoId(prefix = 'ok'): string {
  idCounter += 1
  return `${prefix}${RUN}${idCounter}`.padEnd(11, 'x').slice(0, 11)
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// --- HTTP clients -----------------------------------------------------------

// Response bodies are whatever JSON the API returned; the tests check their
// shape with assertions, so a loose type is used on purpose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any

export type Res = { status: number; body: Json; text: string; headers: Headers }

type RequestOptions = { origin?: string | null }

// Fields a learner response must never contain (AGENTS.md hard rule 6).
// match_text is the correct right-hand side of a match pair (9.10); it may
// only appear inside the learner's own saved answer ("response").
const NEVER_FOR_LEARNERS = new Set([
  'is_correct', 'points_awarded', 'pass_percentage', 'score_points', 'max_points', 'correct_option_ids',
  'match_text', 'accepted', 'accepted_answers', 'correct_order',
])

// Every field in a learner response that would leak the answer key or the
// final test's pass/fail. "passed" is allowed only for levels and their
// quizzes (a learner may see whether a level is passed).
export function learnerLeaks(value: unknown, path: string[] = []): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => learnerLeaks(v, [...path, String(i)]))
  if (value === null || typeof value !== 'object') return []
  const leaks: string[] = []
  for (const [key, child] of Object.entries(value)) {
    const here = [...path, key]
    if (NEVER_FOR_LEARNERS.has(key) && !(key === 'match_text' && path.includes('response'))) leaks.push(here.join('.'))
    if (key === 'passed' && !path.some((p) => p === 'levels' || p === 'quiz' || p === 'level-quiz')) leaks.push(here.join('.'))
    leaks.push(...learnerLeaks(child, here))
  }
  return leaks
}

export class Client {
  readonly user: string | null
  private readonly checkLeaks: boolean

  // user: the email sent as x-test-user (null = not signed in).
  constructor(user: string | null, { learner = true } = {}) {
    this.user = user
    this.checkLeaks = learner
  }

  async request(method: string, path: string, body?: unknown, opts: RequestOptions = {}): Promise<Res> {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (this.user) headers['x-test-user'] = this.user
    const origin = opts.origin === undefined ? base : opts.origin
    if (origin !== null) headers.origin = origin
    if (body !== undefined) headers['content-type'] = 'application/json'
    const res = await realFetch(`${base}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual', // file routes answer 302 to a signed URL; tests look at it
    })
    // Keep a byte-order mark if there is one (the CSV export starts with it).
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer())
    const isJson = (res.headers.get('content-type') ?? '').includes('application/json')
    const parsed: Json = isJson && text ? JSON.parse(text) : null
    if (this.checkLeaks && !path.startsWith('/admin')) {
      // Level quiz responses may say whether that level is passed.
      const root = path.startsWith('/levels/') ? ['level-quiz'] : []
      assert.deepEqual(learnerLeaks(parsed, root), [], `${method} ${path} leaked fields to a learner`)
    }
    return { status: res.status, body: parsed, text, headers: res.headers }
  }

  get = (path: string, opts?: RequestOptions) => this.request('GET', path, undefined, opts)
  post = (path: string, body: unknown = {}, opts?: RequestOptions) => this.request('POST', path, body, opts)
  put = (path: string, body: unknown, opts?: RequestOptions) => this.request('PUT', path, body, opts)

  // Like request, but fails the test unless the status matches.
  async expect(status: number, method: string, path: string, body?: unknown): Promise<Json> {
    const res = await this.request(method, path, body)
    assert.equal(res.status, status, `${method} ${path}: expected ${status}, got ${res.status} ${res.text.slice(0, 300)}`)
    return res.body
  }
}

export function learner(name: string): Client {
  return new Client(email(name))
}

// A signed-in admin. Test sign-in creates the user as a learner; the role is
// set here, in the database.
export async function admin(name = 'admin'): Promise<Client> {
  const client = new Client(email(name), { learner: false })
  await client.expect(200, 'GET', '/me')
  await db`update users set role = 'admin' where email = ${client.user}`
  return client
}

// Sets a cover straight in the database (the files tests use any stored path;
// the admin API only accepts the course's own uploads, v2-admin.test.ts).
export async function setCoverPath(courseId: string, coverPath: string | null): Promise<void> {
  await db`update courses set cover_path = ${coverPath} where id = ${courseId}`
}

export async function activity(courseId: string, action: string): Promise<{ actor_user_id: string; details: Json }[]> {
  return db<{ actor_user_id: string; details: Json }[]>`
    select actor_user_id, details from activity_log where course_id = ${courseId} and action = ${action} order by created_at`
}

export async function setFullName(user: string, fullName: string): Promise<void> {
  await db`update users set full_name = ${fullName} where email = ${user}`
}

// V2 lessons (architecture.md 6.1.2): while the V1 builder is in use, a
// course's lessons must be exactly its videos, numbered 1..n inside each level
// in video order. Returns the problems found (none when in step).
export async function lessonProblems(courseId: string): Promise<string[]> {
  const rows = await db<{ video_id: string | null; title: string | null; problem: string }[]>`
    with expected as (
      select v.id as video_id, v.level_id, v.title,
             row_number() over (partition by v.level_id order by v.position)::int as position
      from videos v where v.course_id = ${courseId}
    )
    select coalesce(e.video_id, l.video_id) as video_id, coalesce(e.title, l.title) as title,
      case when l.id is null then 'video has no lesson'
           when e.video_id is null then 'lesson has no video of this course'
           else 'lesson differs from its video' end as problem
    from expected e
    full join (select * from lessons where course_id = ${courseId}) l on l.video_id = e.video_id
    where l.id is null or e.video_id is null
       or l.kind <> 'video' or l.level_id <> e.level_id or l.position <> e.position or l.title <> e.title`
  return rows.map((r) => `${r.title ?? r.video_id}: ${r.problem}`)
}

export async function lessonCount(courseId: string): Promise<number> {
  const [row] = await db<{ n: number }[]>`select count(*)::int as n from lessons where course_id = ${courseId}`
  return row.n
}

// Partial credit (P3, architecture.md 9.3) gives decimal scores. Matching and
// ordering questions can't be built through the V1 admin API yet, so this sets
// a decimal score straight in the database to check how the report reads it.
export async function setScore(attemptId: string, questionId: string, pointsAwarded: number, scorePoints: number): Promise<void> {
  await db`update answers set points_awarded = ${pointsAwarded} where attempt_id = ${attemptId} and question_id = ${questionId}`
  await db`update attempts set score_points = ${scorePoints} where id = ${attemptId}`
}

// --- V2 content, written straight to the database -------------------------
//
// The learner tests (v2-learner.test.ts, written before P7) add slides,
// documents, readings, links and the new question types to a course the way the builder
// will store them (architecture.md 6.1.2, 9.10). Used on published courses:
// the read-only rule (9.7) is the admin API's, not the database's.

export type V2Option = { id: string; text: string; position: number; is_correct: boolean; match_text: string | null }
export type V2Question = { id: string; type: string; options: V2Option[] }

export async function addLesson(
  courseId: string, levelId: string,
  lesson: { kind: 'slides' | 'document' | 'reading' | 'link'; title: string; file_path?: string; url?: string; body?: string },
): Promise<string> {
  const [row] = await db<{ id: string }[]>`
    insert into lessons (course_id, level_id, position, kind, title, file_path, url, body)
    values (${courseId}, ${levelId},
            (select coalesce(max(position), 0) + 1 from lessons where level_id = ${levelId}),
            ${lesson.kind}, ${lesson.title}, ${lesson.file_path ?? null}, ${lesson.url ?? null}, ${lesson.body ?? null})
    returning id`
  return row.id
}

// options: in the correct order for 'ordering'; is_correct marks the right
// choices and the accepted blanks; match_text the right-hand side of a pair.
export async function addQuestion(
  courseId: string, levelId: string | null, type: string, text: string,
  options: { text: string; is_correct?: boolean; match_text?: string }[],
): Promise<V2Question> {
  const [q] = await db<{ id: string }[]>`
    insert into questions (course_id, level_id, position, text, type, points)
    values (${courseId}, ${levelId}, (select coalesce(max(position), 0) + 1 from questions where course_id = ${courseId}),
            ${text}, ${type}, 1)
    returning id`
  const rows: V2Option[] = []
  for (const [i, o] of options.entries()) {
    const [row] = await db<V2Option[]>`
      insert into options (question_id, position, text, is_correct, match_text)
      values (${q.id}, ${i + 1}, ${o.text}, ${o.is_correct ?? false}, ${o.match_text ?? null})
      returning id, text, position, is_correct, match_text`
    rows.push(row)
  }
  return { id: q.id, type, options: rows }
}

export async function lessonsOf(courseId: string): Promise<{ id: string; level_id: string; kind: string; video_id: string | null }[]> {
  return db<{ id: string; level_id: string; kind: string; video_id: string | null }[]>`
    select l.id, l.level_id, l.kind, l.video_id from lessons l join levels m on m.id = l.level_id
    where l.course_id = ${courseId} order by m.position, l.position`
}

export async function setDueAt(courseId: string, dueAt: Date | null): Promise<void> {
  await db`update courses set due_at = ${dueAt} where id = ${courseId}`
}

export async function ledgerTotal(user: string): Promise<number> {
  const [row] = await db<{ n: number }[]>`
    select coalesce(sum(pl.points), 0)::int as n from points_ledger pl join users u on u.id = pl.user_id
    where u.email = ${user}`
  return row.n
}

// --- Courses ----------------------------------------------------------------

type OptionIn = { text: string; is_correct: boolean }
type QuestionIn = { text: string; type: 'single' | 'multiple'; points: number; options: OptionIn[] }

function single(text: string): QuestionIn {
  return {
    text, type: 'single', points: 1,
    options: [{ text: 'Right', is_correct: true }, { text: 'Wrong', is_correct: false }, { text: 'Also wrong', is_correct: false }],
  }
}

function multiple(text: string): QuestionIn {
  return {
    text, type: 'multiple', points: 1,
    options: [{ text: 'Right A', is_correct: true }, { text: 'Right B', is_correct: true }, { text: 'Wrong', is_correct: false }],
  }
}

function video(title: string) {
  return { title, youtube_video_id: videoId(), duration_seconds: 20 }
}

// Two levels of 20-second videos (4 segments each) with quizzes, and a
// three-question final test, as the admin builder saves it.
export function sampleContent() {
  return {
    levels: [
      { title: 'Basics', videos: [video('Intro'), video('Second')], questions: [single('L1 single'), multiple('L1 multiple')] },
      { title: 'Next steps', videos: [video('Third')], questions: [single('L2 single')] },
    ],
    final_questions: [single('Final 1'), multiple('Final 2'), single('Final 3')],
  }
}

// Creates, fills and publishes a course through the admin API. Returns the
// admin view of it (with the answer key, which the tests use to answer).
export async function publishedCourse(by: Client, title = 'Smoke course', extra: Record<string, unknown> = {}): Promise<Json> {
  const created = await by.expect(201, 'POST', '/admin/courses', { title: `${title} ${RUN}`, pass_percentage: 60, ...extra })
  await by.expect(200, 'PUT', `/admin/courses/${created.id}/content`, sampleContent())
  return by.expect(200, 'POST', `/admin/courses/${created.id}/publish`)
}

type Question = { id: string; type: string; options: { id: string; is_correct: boolean }[] }

export function rightAnswer(q: Question) {
  return { question_id: q.id, selected_option_ids: q.options.filter((o) => o.is_correct).map((o) => o.id) }
}

export function wrongAnswer(q: Question) {
  return { question_id: q.id, selected_option_ids: [q.options.find((o) => !o.is_correct)!.id] }
}

// Watches a 20-second video to the end the way the player reports it. The
// server credits at most one new segment per report when reports come
// quickly (architecture.md 9.1), so this takes one report per segment.
export async function watchVideo(as: Client, id: string): Promise<Json> {
  for (let i = 0; i < 10; i += 1) {
    const p = await as.expect(200, 'POST', `/videos/${id}/progress`, { segments: [0, 1, 2, 3], position: 20 })
    if (p.completed) return p
  }
  assert.fail(`video ${id} did not complete`)
}

// Watches every video and passes every level quiz.
export async function finishLevels(as: Client, course: Json): Promise<void> {
  for (const level of course.levels) {
    for (const v of level.videos) await watchVideo(as, v.id)
    const result = await as.expect(200, 'POST', `/levels/${level.id}/quiz`, { answers: level.questions.map(rightAnswer) })
    assert.equal(result.passed, true)
  }
}
