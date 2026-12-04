import { Hono } from 'hono'
import { sql } from '../../lib/db.js'
import { HttpError, uuidParam } from '../../lib/http.js'
import type { AppEnv } from '../../lib/identity.js'
import { isPdfPath, signedReadUrl, type Bucket } from '../../lib/storage.js'

// Items that are not videos: slides, documents, readings and links
// (architecture.md 7.2, 9.9, 9.12). Opening one is recorded by open_lesson;
// "Mark as done" (complete_lesson) needs it opened first and pays the item's
// points. Both are scoped to an enrollment of the signed-in user (rule 7).
//
// After the due date, or once the course is archived, items are read-only
// (9.5): an item I could reach still opens to view, but nothing is recorded
// and Mark as done is refused (decided 4 Dec 2026, P5).

const PDF_BUCKET: Record<string, Bucket> = { slides: 'slides', document: 'documents' }

type MyLesson = {
  id: string
  kind: 'video' | 'slides' | 'document' | 'reading' | 'link'
  file_path: string | null
  url: string | null
  body: string | null
  enrollment_id: string
  writable: boolean
  locked: boolean
  done: boolean
}

async function myLesson(lessonId: string, userId: string): Promise<MyLesson> {
  const [row] = await sql()<MyLesson[]>`
    select l.id, l.kind, l.file_path, l.url, l.body, e.id as enrollment_id,
      (c.status = 'published' and (c.due_at is null or now() <= c.due_at)) as writable,
      lesson_locked(e.id, l.id) as locked,
      coalesce(p.completed_at is not null, false) as done
    from lessons l
    join courses c on c.id = l.course_id
    join enrollments e on e.course_id = c.id and e.user_id = ${userId}
    left join lesson_progress p on p.enrollment_id = e.id and p.lesson_id = l.id
    where l.id = ${lessonId}`
  if (!row) throw new HttpError(404, 'not_found')
  return row
}

const OPEN_REFUSALS = new Set(['lesson_locked', 'past_due', 'course_not_open'])
const DONE_REFUSALS = new Set(['lesson_locked', 'not_opened', 'past_due', 'course_not_open', 'lesson_is_video'])

export const lessons = new Hono<AppEnv>()

// Opens an item: records "opened" (when the course is open) and returns what
// to show: a signed URL for a PDF (about 10 minutes), the web address of a
// link, or the text of a reading.
lessons.post('/lessons/:id/open', async (c) => {
  const lesson = await myLesson(uuidParam(c, 'id'), c.get('user').id)
  if (lesson.kind === 'video') throw new HttpError(409, 'lesson_is_video')
  if (lesson.locked) throw new HttpError(409, 'lesson_locked')
  if (lesson.writable) {
    try {
      await sql()`select open_lesson(${lesson.enrollment_id}, ${lesson.id})`
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      if (OPEN_REFUSALS.has(message)) throw new HttpError(409, message)
      throw err
    }
  }

  const base = { kind: lesson.kind, done: lesson.done, read_only: !lesson.writable }
  if (lesson.kind === 'reading') return c.json({ ...base, body: lesson.body })
  if (lesson.kind === 'link') return c.json({ ...base, url: lesson.url })
  if (!lesson.file_path || !isPdfPath(lesson.file_path)) throw new HttpError(404, 'not_found')
  const url = await signedReadUrl(PDF_BUCKET[lesson.kind], lesson.file_path)
  c.header('cache-control', 'no-store')
  return c.json({ ...base, url })
})

// "Mark as done" for an opened item that is not a video. Idempotent: a
// second call earns nothing.
lessons.post('/lessons/:id/done', async (c) => {
  const lesson = await myLesson(uuidParam(c, 'id'), c.get('user').id)
  try {
    const [row] = await sql()<{ points_earned: number }[]>`
      select points_earned from complete_lesson(${lesson.enrollment_id}, ${lesson.id})`
    return c.json({ done: true, points_earned: row.points_earned })
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    if (DONE_REFUSALS.has(message)) throw new HttpError(409, message)
    throw err
  }
})
