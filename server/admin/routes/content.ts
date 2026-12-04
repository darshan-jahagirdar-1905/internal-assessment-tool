import { Hono } from 'hono'
import { z } from 'zod'
import { sql } from '../../lib/db.js'
import { HttpError, parseBody, uuidParam } from '../../lib/http.js'
import type { AppEnv } from '../../lib/identity.js'
import { isPdfPath } from '../../lib/storage.js'
import { loadCourse, lockDraft, type Tx } from '../course.js'

// Saving a course's whole path (architecture.md 7.3, 9.8–9.10, 9.13). Two
// shapes are accepted while the V1 editor is still in use (until P8):
// - V1: { levels: [{ title, videos, questions }], final_questions }
//   (single and multiple choice only, as the V1 editor saves);
// - V2: { modules: [{ title, goal, items, questions }], final_questions }
//   (every item kind and all seven question types).
// Drafts may be incomplete (an empty module title or question text, too few
// options); the publish checks (publish.ts) say what is missing.

const title = z.string().trim().min(1).max(200)
const youtubeId = z.string().regex(/^[A-Za-z0-9_-]{11}$/)
const duration = z.number().int().min(1).max(24 * 60 * 60)

// --- V1 shape (unchanged) -----------------------------------------------------

const v1Question = z.object({
  text: z.string().trim().min(1).max(2000),
  type: z.enum(['single', 'multiple']),
  points: z.number().int().min(1).max(100).default(1),
  options: z
    .array(z.object({ text: z.string().trim().min(1).max(500), is_correct: z.boolean() }))
    .min(2)
    .max(10),
})

const v1Content = z.object({
  levels: z
    .array(z.object({
      title,
      videos: z.array(z.object({ title, youtube_video_id: youtubeId, duration_seconds: duration })).max(20),
      questions: z.array(v1Question).max(50),
    }))
    .min(1)
    .max(20),
  final_questions: z.array(v1Question).max(200),
})

// --- V2 shape -----------------------------------------------------------------

export const QUESTION_TYPES = ['single', 'multiple', 'true_false', 'scenario', 'matching', 'ordering', 'fill_blank'] as const

const v2Item = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('video'), title, youtube_video_id: youtubeId, duration_seconds: duration }),
  z.object({ kind: z.enum(['slides', 'document']), title, file_path: z.string().max(200) }),
  z.object({ kind: z.literal('reading'), title, body: z.string().max(20_000) }),
  // The database also requires http(s) (architecture.md 6.1.2).
  z.object({ kind: z.literal('link'), title, url: z.string().trim().max(2000).regex(/^https?:\/\/\S+$/, 'Must start with http:// or https://') }),
])

// One option row (9.10): a choice (is_correct), a left item with its match
// (match_text), a step (in the correct order) or an accepted blank.
const v2Option = z.object({
  text: z.string().trim().min(1).max(500),
  is_correct: z.boolean().default(false),
  match_text: z.string().trim().min(1).max(500).nullable().optional(),
})

const v2Question = z
  .object({
    type: z.enum(QUESTION_TYPES),
    text: z.string().trim().max(2000),
    points: z.number().int().min(1).max(100).default(1),
    options: z.array(v2Option).max(10),
  })
  .superRefine((q, ctx) => {
    if (q.type === 'matching') {
      q.options.forEach((o, i) => {
        if (!o.match_text) ctx.addIssue({ code: 'custom', path: ['options', i, 'match_text'], message: 'Each pair needs its right-hand side' })
      })
    }
    if (q.type === 'true_false') {
      const texts = q.options.map((o) => o.text.toLowerCase()).sort()
      if (texts.join() !== 'false,true') ctx.addIssue({ code: 'custom', path: ['options'], message: 'True/false questions have exactly the options True and False' })
    }
  })

const v2Content = z.object({
  modules: z
    .array(z.object({
      title: z.string().trim().max(200),
      goal: z.string().trim().max(300).nullable().optional(),
      items: z.array(v2Item).max(50),
      questions: z.array(v2Question).max(50),
    }))
    .max(20),
  final_questions: z.array(v2Question).max(200),
})

type V2Question = z.output<typeof v2Question>
type V2Option = z.output<typeof v2Option>

// What each question type stores in its option rows (9.10).
function optionRow(type: V2Question['type'], o: V2Option): { text: string; is_correct: boolean; match_text: string | null } {
  switch (type) {
    case 'matching':
      return { text: o.text, is_correct: false, match_text: o.match_text ?? null }
    case 'ordering':
      return { text: o.text, is_correct: false, match_text: null }
    case 'fill_blank':
      return { text: o.text, is_correct: true, match_text: null }
    case 'true_false':
      return { text: o.text.toLowerCase() === 'true' ? 'True' : 'False', is_correct: o.is_correct, match_text: null }
    default:
      return { text: o.text, is_correct: o.is_correct, match_text: null }
  }
}

// --- Saving -------------------------------------------------------------------

// Rebuilds the path from scratch (drafts have no learners yet).
class PathWriter {
  private videoPosition = 0
  private questionPosition = 0
  constructor(private readonly tx: Tx, private readonly courseId: string) {}

  static async clear(tx: Tx, courseId: string) {
    await tx`delete from questions where course_id = ${courseId}`
    await tx`delete from lessons where course_id = ${courseId}`
    await tx`delete from videos where course_id = ${courseId}`
    await tx`delete from levels where course_id = ${courseId}`
  }

  async level(position: number, title: string, goal: string | null): Promise<string> {
    const [row] = await this.tx<{ id: string }[]>`
      insert into levels (course_id, position, title, goal)
      values (${this.courseId}, ${position}, ${title}, ${goal}) returning id`
    return row.id
  }

  async video(levelId: string, position: number, v: { title: string; youtube_video_id: string; duration_seconds: number }) {
    this.videoPosition += 1
    const [video] = await this.tx<{ id: string }[]>`
      insert into videos (course_id, level_id, position, title, youtube_video_id, duration_seconds)
      values (${this.courseId}, ${levelId}, ${this.videoPosition}, ${v.title}, ${v.youtube_video_id}, ${v.duration_seconds})
      returning id`
    // A module's items are ordered by lessons (architecture.md 6.1.2).
    await this.tx`
      insert into lessons (course_id, level_id, position, kind, title, video_id)
      values (${this.courseId}, ${levelId}, ${position}, 'video', ${v.title}, ${video.id})`
  }

  async lesson(levelId: string, position: number, kind: string, title: string, f: { file_path?: string; url?: string; body?: string }) {
    await this.tx`
      insert into lessons (course_id, level_id, position, kind, title, file_path, url, body)
      values (${this.courseId}, ${levelId}, ${position}, ${kind}, ${title},
              ${f.file_path ?? null}, ${f.url ?? null}, ${f.body ?? null})`
  }

  async question(levelId: string | null, q: { text: string; type: string; points: number }, options: { text: string; is_correct: boolean; match_text: string | null }[]) {
    this.questionPosition += 1
    const [question] = await this.tx<{ id: string }[]>`
      insert into questions (course_id, level_id, position, text, type, points)
      values (${this.courseId}, ${levelId}, ${this.questionPosition}, ${q.text}, ${q.type}, ${q.points}) returning id`
    for (const [i, o] of options.entries()) {
      await this.tx`
        insert into options (question_id, position, text, is_correct, match_text)
        values (${question.id}, ${i + 1}, ${o.text}, ${o.is_correct}, ${o.match_text})`
    }
  }
}

async function saveV1(tx: Tx, courseId: string, body: z.output<typeof v1Content>) {
  await PathWriter.clear(tx, courseId)
  const w = new PathWriter(tx, courseId)
  const v1Options = (q: z.output<typeof v1Question>) => q.options.map((o) => ({ ...o, match_text: null }))
  for (const [li, level] of body.levels.entries()) {
    const levelId = await w.level(li + 1, level.title, null)
    for (const [vi, v] of level.videos.entries()) await w.video(levelId, vi + 1, v)
    for (const q of level.questions) await w.question(levelId, q, v1Options(q))
  }
  for (const q of body.final_questions) await w.question(null, q, v1Options(q))
}

async function saveV2(tx: Tx, courseId: string, body: z.output<typeof v2Content>) {
  // A PDF item may point at a file uploaded for this course, or at a file the
  // course already refers to (a copied course shares the original's files, 9.12).
  const known = new Set((await tx<{ file_path: string }[]>`
    select file_path from lessons where course_id = ${courseId} and file_path is not null`).map((r) => r.file_path))
  const badPaths = body.modules.flatMap((m) => m.items).flatMap((i) =>
    'file_path' in i && !(isPdfPath(i.file_path) && (i.file_path.startsWith(`${courseId}/`) || known.has(i.file_path)))
      ? [i.file_path] : [])
  if (badPaths.length > 0) throw new HttpError(422, 'file_not_in_course', { paths: badPaths })

  // Content is step 2 of the V2 builder: a V2 save means the course is
  // built with it, so it gets the V2 publish checks (publish.ts).
  await tx`update courses set build_step = greatest(build_step, 2) where id = ${courseId}`
  await PathWriter.clear(tx, courseId)
  const w = new PathWriter(tx, courseId)
  const save = (levelId: string | null, q: V2Question) => w.question(levelId, q, q.options.map((o) => optionRow(q.type, o)))
  for (const [mi, m] of body.modules.entries()) {
    const levelId = await w.level(mi + 1, m.title, m.goal || null)
    for (const [ii, item] of m.items.entries()) {
      if (item.kind === 'video') await w.video(levelId, ii + 1, item)
      else await w.lesson(levelId, ii + 1, item.kind, item.title, item)
    }
    for (const q of m.questions) await save(levelId, q)
  }
  for (const q of body.final_questions) await save(null, q)
}

export const content = new Hono<AppEnv>()

content.put('/courses/:id/content', async (c) => {
  const id = uuidParam(c, 'id')
  const raw: unknown = await c.req.json().catch(() => {
    throw new HttpError(400, 'invalid_json')
  })
  const isV2 = typeof raw === 'object' && raw !== null && 'modules' in raw
  const body = isV2
    ? { v2: await parseBody(c, v2Content) }
    : { v1: await parseBody(c, v1Content) }
  await sql().begin(async (tx) => {
    await lockDraft(tx, id)
    if (body.v2) await saveV2(tx, id, body.v2)
    else if (body.v1) await saveV1(tx, id, body.v1)
  })
  return c.json(await loadCourse(sql(), id))
})
